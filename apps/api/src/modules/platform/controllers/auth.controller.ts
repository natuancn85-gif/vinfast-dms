import { Body, Controller, Get, Inject, Post, Req } from '@nestjs/common';
import { changePasswordDto as changeDto, loginDto } from '@vin/shared';
import { Public } from '../../../common/can.decorator.js';
import { parseBody as parse } from '../../../common/parse-body.js';
import { clientIp } from '../../../common/request-context.js';
import { AuthService, type CurrentUser } from '../services/auth.service.js';


@Controller('auth')
export class AuthController {
  constructor(@Inject(AuthService) private readonly auth: AuthService) {}

  /** POST /api/v1/auth/login */
  @Public()
  @Post('login')
  login(@Body() body: unknown, @Req() req: { ip?: string; socket?: { remoteAddress?: string }; headers: Record<string, string | string[] | undefined> }) {
    const b = parse(loginDto, body);
    // W34: qua Cloudflare Tunnel, địa chỉ thật nằm ở cf-connecting-ip; qua máy chủ web (vite preview) ở x-forwarded-for.
    return this.auth.login(b.username, b.password, clientIp(req));
  }

  /** POST /api/v1/auth/logout — W41: phiên này hết hiệu lực, ghi Lịch sử thao tác. */
  @Post('logout')
  logout(@Req() req: { user: CurrentUser }) {
    return this.auth.logout(req.user);
  }

  /** GET /api/v1/auth/me — người dùng và chi nhánh, quyền. */
  @Get('me')
  async me(@Req() req: { user: CurrentUser }) {
    return { user: req.user, branches: await this.auth.branchesOf(req.user.id), mustChangePassword: await this.auth.mustChange(req.user.id) };
  }

  /** POST /api/v1/auth/change-password */
  @Post('change-password')
  async change(@Req() req: { user: CurrentUser }, @Body() body: unknown) {
    const b = parse(changeDto, body);
    const r = await this.auth.changePassword(req.user.id, b.oldPassword, b.newPassword);
    return { ok: true, token: r.token };
  }
}
