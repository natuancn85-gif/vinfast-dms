import { Body, Controller, Get, Inject, Post, Req } from '@nestjs/common';
import { changePasswordDto as changeDto, loginDto } from '@vin/shared';
import { Public } from '../../../common/can.decorator.js';
import { parseBody as parse } from '../../../common/parse-body.js';
import { AuthService, type CurrentUser } from '../services/auth.service.js';


@Controller('auth')
export class AuthController {
  constructor(@Inject(AuthService) private readonly auth: AuthService) {}

  /** POST /api/v1/auth/login */
  @Public()
  @Post('login')
  login(@Body() body: unknown, @Req() req: { ip?: string; headers: Record<string, string | string[] | undefined> }) {
    const b = parse(loginDto, body);
    // W34: qua Cloudflare Tunnel, địa chỉ thật nằm ở cf-connecting-ip.
    // Qua máy chủ web (vite preview) thì lấy x-forwarded-for.
    const h = (k: string) => {
      const v = req.headers[k];
      return (Array.isArray(v) ? v[0] : v)?.split(',')[0]?.trim() || undefined;
    };
    return this.auth.login(b.username, b.password, h('cf-connecting-ip') ?? h('x-forwarded-for') ?? req.ip ?? '?');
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
