import { Body, Controller, Get, Inject, Post, Req } from '@nestjs/common';
import type { z } from 'zod';
import { changePasswordDto as changeDto, loginDto } from '@vin/shared';
import { Public } from '../../../common/can.decorator.js';
import { DomainError } from '../../../common/domain-error.js';
import { AuthService, type CurrentUser } from '../services/auth.service.js';


function parse<S extends z.ZodTypeAny>(schema: S, body: unknown): z.infer<S> {
  const r = schema.safeParse(body);
  if (!r.success) throw new DomainError('VALIDATION_FAILED', 'Thiếu hoặc sai thông tin');
  return r.data;
}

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
    return { user: req.user, branches: await this.auth.branchesOf(req.user.id) };
  }

  /** POST /api/v1/auth/change-password */
  @Post('change-password')
  async change(@Req() req: { user: CurrentUser }, @Body() body: unknown) {
    const b = parse(changeDto, body);
    await this.auth.changePassword(req.user.id, b.oldPassword, b.newPassword);
    return { ok: true };
  }
}
