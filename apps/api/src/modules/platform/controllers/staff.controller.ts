import { Body, Controller, Get, Inject, Param, ParseUUIDPipe, Post, Put, Req } from '@nestjs/common';
import type { Db } from '@vin/db';
import { BRANCH_MEMBER, roleSaveDto, sessionRevokeDto, staffActiveDto, staffCreateDto, staffPasswordDto, staffProfileDto, staffRolesDto, staffScopeDto } from '@vin/shared';
import { Can } from '../../../common/can.decorator.js';
import { parseBody } from '../../../common/parse-body.js';
import { DB } from '../../../db.provider.js';
import type { CurrentUser } from '../services/auth.service.js';
import { branchStaff, createRole, createStaff, listRoles, listStaff, resetStaffPassword, revokeStaffSessions, setStaffActive, setStaffRoles, setStaffScope, staffLog, staffMeta, staffSessions, updateRole, updateStaffProfile } from '../services/staff.service.js';

type Req = { user: CurrentUser; branchId: string };
const actor = (r: Req) => ({ id: r.user.id, username: r.user.username, branchId: r.branchId });

/** W33: phân quyền nhân viên (vai trò, tick quyền). Mọi luật kiểm ở staff.service. */
@Controller('staff')
export class StaffController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Get('meta')
  @Can('user.view')
  meta(@Req() req: Req) {
    return staffMeta(this.db, actor(req));
  }

  /** W34: nhân viên đang làm ở chi nhánh, để chọn người bán trên đơn. */
  @Get('sellers')
  @Can(BRANCH_MEMBER)
  sellers(@Req() req: Req) {
    return branchStaff(this.db, req.branchId);
  }

  @Get('users')
  @Can('user.view')
  users(@Req() req: Req) {
    return listStaff(this.db, actor(req));
  }

  @Post('users')
  @Can('user.create')
  create(@Req() req: Req, @Body() body: unknown) {
    return createStaff(this.db, actor(req), parseBody(staffCreateDto, body));
  }

  @Put('users/:id/roles')
  @Can('user.update')
  roles(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return setStaffRoles(this.db, actor(req), id, parseBody(staffRolesDto, body));
  }

  /** PUT /api/v1/staff/users/:id/profile — W38: hồ sơ (SĐT, email, ngày sinh, chức danh…). */
  @Put('users/:id/profile')
  @Can('user.update')
  profile(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return updateStaffProfile(this.db, actor(req), id, parseBody(staffProfileDto, body));
  }

  @Post('users/:id/active')
  @Can('user.update')
  active(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return setStaffActive(this.db, actor(req), id, parseBody(staffActiveDto, body).active);
  }

  @Post('users/:id/password')
  @Can('user.update')
  password(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return resetStaffPassword(this.db, actor(req), id, parseBody(staffPasswordDto, body).tempPassword);
  }

  /** PUT /api/v1/staff/users/:id/scope — W41: cờ dữ liệu (giao dịch, khách của nhân viên khác) và khung giờ đăng nhập. */
  @Put('users/:id/scope')
  @Can('user.update')
  scope(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return setStaffScope(this.db, actor(req), id, parseBody(staffScopeDto, body));
  }

  /** GET /api/v1/staff/users/:id/sessions — W41: thiết bị đăng nhập. */
  @Get('users/:id/sessions')
  @Can('user.view')
  sessions(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string) {
    return staffSessions(this.db, actor(req), id);
  }

  /** POST /api/v1/staff/users/:id/sessions/revoke — W41: đăng xuất một thiết bị (sessionId) hoặc mọi thiết bị. */
  @Post('users/:id/sessions/revoke')
  @Can('user.update')
  revoke(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return revokeStaffSessions(this.db, actor(req), id, parseBody(sessionRevokeDto, body).sessionId);
  }

  @Get('roles')
  @Can('user.view')
  listRoles(@Req() req: Req) {
    return listRoles(this.db, actor(req));
  }

  @Post('roles')
  @Can('user.create')
  createRole(@Req() req: Req, @Body() body: unknown) {
    return createRole(this.db, actor(req), parseBody(roleSaveDto, body));
  }

  @Put('roles/:id')
  @Can('user.update')
  updateRole(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return updateRole(this.db, actor(req), id, parseBody(roleSaveDto, body));
  }

  @Get('log')
  @Can('audit.view')
  log(@Req() req: Req) {
    return staffLog(this.db, actor(req));
  }
}
