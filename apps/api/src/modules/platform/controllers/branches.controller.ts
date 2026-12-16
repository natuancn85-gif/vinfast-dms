import { Body, Controller, Get, Inject, Param, ParseUUIDPipe, Post, Put, Req } from '@nestjs/common';
import type { Db } from '@vin/db';
import { branchActiveDto, branchDto } from '@vin/shared';
import { Can } from '../../../common/can.decorator.js';
import { parseBody } from '../../../common/parse-body.js';
import { DB } from '../../../db.provider.js';
import type { CurrentUser } from '../services/auth.service.js';
import { createBranch, listBranches, setBranchActive, updateBranch } from '../services/branch.service.js';

type Req = { user: CurrentUser; branchId: string };

/** W51: Cài đặt → Chi nhánh (thêm, sửa, ngừng hoạt động). Chỉ quyền `branch.update` (chủ đại lý cấp). */
@Controller('settings/branches')
export class BranchesController {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** GET /api/v1/settings/branches — mọi chi nhánh của công ty, kể cả đã ngừng. */
  @Get()
  @Can('branch.update')
  list(@Req() req: Req) {
    return listBranches(this.db, req.branchId);
  }

  /** POST /api/v1/settings/branches { dealerCode, name, hasWorkshop, cashHandoverMethod? } */
  @Post()
  @Can('branch.update')
  create(@Req() req: Req, @Body() body: unknown) {
    return createBranch(this.db, req.user, req.branchId, parseBody(branchDto, body));
  }

  /** PUT /api/v1/settings/branches/:id { dealerCode, name, hasWorkshop, cashHandoverMethod? } */
  @Put(':id')
  @Can('branch.update')
  update(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return updateBranch(this.db, req.user, req.branchId, id, parseBody(branchDto, body));
  }

  /** PUT /api/v1/settings/branches/:id/active { active } — ngừng hoạt động / mở lại. */
  @Put(':id/active')
  @Can('branch.update')
  setActive(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return setBranchActive(this.db, req.user, req.branchId, id, parseBody(branchActiveDto, body).active);
  }
}
