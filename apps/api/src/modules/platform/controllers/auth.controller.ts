import { Body, Controller, Get, Inject, Param, ParseUUIDPipe, Post, Req, Res } from '@nestjs/common';
import { changePasswordDto as changeDto, loginDto, loginTotpDto, pinDto, pinLoginDto, totpCodeDto } from '@vin/shared';
import { DomainError } from '../../../common/domain-error.js';
import { Public } from '../../../common/can.decorator.js';
import { parseBody as parse } from '../../../common/parse-body.js';
import { clientIp } from '../../../common/request-context.js';
import { AuthService, type CurrentUser, type LoginResult } from '../services/auth.service.js';
import { SESSION_MAX_MS } from '../services/token.js';

type HttpReq = { ip?: string; socket?: { remoteAddress?: string }; headers: Record<string, string | string[] | undefined> };
interface CookieRes {
  cookie: (name: string, value: string, opts: Record<string, unknown>) => void;
  clearCookie: (name: string, opts: Record<string, unknown>) => void;
}

/** W51 (tiêu chí 1.4): mã làm mới nằm trong cookie HttpOnly (mã trên trang không đọc được), chỉ gửi tới /api/v1/auth. */
export const REFRESH_COOKIE = 'vin_rt';
const cookieOpts = (req: HttpReq) => ({
  httpOnly: true,
  sameSite: 'strict',
  path: '/api/v1/auth',
  // Secure khi trang chạy HTTPS (Caddy báo qua X-Forwarded-Proto); mạng trong cửa hàng chạy http thì trình duyệt không nhận cookie Secure.
  secure: req.headers['x-forwarded-proto'] === 'https',
  maxAge: SESSION_MAX_MS,
});
export function readCookie(req: HttpReq, name: string): string | null {
  const raw = req.headers.cookie;
  const s = Array.isArray(raw) ? raw.join('; ') : (raw ?? '');
  for (const part of s.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}


@Controller('auth')
export class AuthController {
  constructor(@Inject(AuthService) private readonly auth: AuthService) {}

  /** POST /api/v1/auth/login */
  @Public()
  @Post('login')
  async login(@Body() body: unknown, @Req() req: HttpReq, @Res({ passthrough: true }) res: CookieRes) {
    const b = parse(loginDto, body);
    // W34: qua Cloudflare Tunnel, địa chỉ thật nằm ở cf-connecting-ip; qua máy chủ web (vite preview) ở x-forwarded-for.
    return this.session(await this.auth.login(b.username, b.password, clientIp(req)), req, res);
  }

  /** Đặt cookie làm mới; không trả mã làm mới trong nội dung (mã trên trang không đọc được). */
  private session(r: LoginResult, req: HttpReq, res: CookieRes) {
    if ('mfaRequired' in r) return r;
    const { refresh, ...rest } = r;
    res.cookie(REFRESH_COOKIE, refresh, cookieOpts(req));
    return rest;
  }

  /** POST /api/v1/auth/login/totp — W51: bước 2 (mã 6 số). */
  @Public()
  @Post('login/totp')
  async loginTotp(@Body() body: unknown, @Req() req: HttpReq, @Res({ passthrough: true }) res: CookieRes) {
    const b = parse(loginTotpDto, body);
    return this.session(await this.auth.loginTotp(b.ticket, b.code, clientIp(req)), req, res);
  }

  /** POST /api/v1/auth/pin-login — W51: đăng nhập nhanh bằng PIN trên máy đã ghi nhớ. */
  @Public()
  @Post('pin-login')
  async pinLogin(@Body() body: unknown, @Req() req: HttpReq, @Res({ passthrough: true }) res: CookieRes) {
    const b = parse(pinLoginDto, body);
    return this.session(await this.auth.pinLogin(b.deviceId, b.deviceSecret, b.pin, clientIp(req)), req, res);
  }

  /** POST /api/v1/auth/refresh — W51: lấy token mới bằng mã làm mới trong cookie. */
  @Public()
  @Post('refresh')
  async refresh(@Req() req: HttpReq, @Res({ passthrough: true }) res: CookieRes) {
    const rt = readCookie(req, REFRESH_COOKIE);
    if (!rt) throw new DomainError('SESSION_EXPIRED', 'Phiên đăng nhập đã kết thúc: đăng nhập lại.', 401);
    try {
      const r = await this.auth.refresh(rt);
      res.cookie(REFRESH_COOKIE, r.refresh, cookieOpts(req));
      return { token: r.token };
    } catch (e) {
      res.clearCookie(REFRESH_COOKIE, { path: '/api/v1/auth' });
      throw e;
    }
  }

  /** POST /api/v1/auth/totp/setup — W51: tạo khóa 2 bước, trả địa chỉ để quét mã QR. */
  @Post('totp/setup')
  totpSetup(@Req() req: { user: CurrentUser }) {
    return this.auth.totpSetup(req.user.id);
  }

  /** POST /api/v1/auth/totp/enable { code } — W51: bật 2 bước. */
  @Post('totp/enable')
  totpEnable(@Req() req: { user: CurrentUser }, @Body() body: unknown) {
    return this.auth.totpEnable(req.user.id, parse(totpCodeDto, body).code);
  }

  /** POST /api/v1/auth/devices { pin } — W51: ghi nhớ máy này, đặt PIN. */
  @Post('devices')
  remember(@Req() req: { user: CurrentUser }, @Body() body: unknown) {
    return this.auth.rememberDevice(req.user.id, parse(pinDto, body).pin);
  }

  /** POST /api/v1/auth/devices/:id/forget — W51: bỏ ghi nhớ máy (của chính mình). */
  @Post('devices/:id/forget')
  forget(@Req() req: { user: CurrentUser }, @Param('id', ParseUUIDPipe) id: string) {
    return this.auth.forget(id, req.user.username, 'tự bỏ ghi nhớ', req.user.id);
  }

  /** POST /api/v1/auth/logout — W41: phiên này hết hiệu lực, ghi Lịch sử thao tác. */
  @Post('logout')
  logout(@Req() req: { user: CurrentUser }, @Res({ passthrough: true }) res: CookieRes) {
    res.clearCookie(REFRESH_COOKIE, { path: '/api/v1/auth' });
    return this.auth.logout(req.user);
  }

  /** GET /api/v1/auth/me — người dùng và chi nhánh, quyền. */
  @Get('me')
  async me(@Req() req: { user: CurrentUser }) {
    const st = await this.auth.totpState(req.user.id);
    return { user: req.user, branches: await this.auth.branchesOf(req.user.id), mustChangePassword: await this.auth.mustChange(req.user.id), ...st };
  }

  /** POST /api/v1/auth/change-password */
  @Post('change-password')
  async change(@Req() req: { user: CurrentUser }, @Body() body: unknown) {
    const b = parse(changeDto, body);
    const r = await this.auth.changePassword(req.user.id, b.oldPassword, b.newPassword);
    return { ok: true, token: r.token };
  }
}
