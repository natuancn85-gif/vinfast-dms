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
  login(@Body() body: unknown) {
    const b = parse(loginDto, body);
    return this.auth.login(b.username, b.password);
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
