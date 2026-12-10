import { Body, Controller, Get, Inject, Param, ParseUUIDPipe, Post, Put, Query, Req } from '@nestjs/common';
import { z } from 'zod';
import type { Db } from '@vin/db';
import { isRealYmd, vnDay } from '@vin/shared';
import { Can } from '../../../common/can.decorator.js';
import { DomainError } from '../../../common/domain-error.js';
import { parseBody } from '../../../common/parse-body.js';
import { DB } from '../../../db.provider.js';
import type { CurrentUser } from '../../platform/index.js';
import { commissionReport, listTables, saveRules, saveTable, setStaffTable, staffTables, tableRules } from '../services/commission.service.js';

type Req = { user: CurrentUser; branchId: string };
const actor = (r: Req) => ({ id: r.user.id, username: r.user.username, branchId: r.branchId });
const tableDto = z.object({ name: z.string().trim().min(2).max(80), active: z.boolean().optional(), note: z.string().trim().max(300).optional() });
const rulesDto = z.object({
  rules: z
    .array(
      z.object({
        groupName: z.string().trim().max(120).nullish(),
        productCode: z.string().trim().max(60).nullish(),
        kind: z.enum(['pct', 'amount']),
        value: z
          .string()
          .regex(/^\d{1,12}(\.\d{1,2})?$/, 'Mức hoa hồng là số (phần trăm hoặc số tiền).')
          .nullable(),
      }),
    )
    .min(1)
    .max(2000),
});
const staffDto = z.object({ tableId: z.string().uuid().nullable() });
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** W34: nhân viên như KiotViet: bảng hoa hồng (chủ / người quản lý nhân viên sửa), doanh số và hoa hồng (người xem sổ tiền). */
@Controller('commissions')
export class CommissionsController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Get('tables')
  @Can('commission.view')
  tables(@Req() req: Req) {
    return listTables(this.db, req.branchId);
  }

  @Post('tables')
  @Can('commission.update')
  create(@Req() req: Req, @Body() body: unknown) {
    return saveTable(this.db, actor(req), null, parseBody(tableDto, body));
  }

  @Put('tables/:id')
  @Can('commission.update')
  update(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return saveTable(this.db, actor(req), id, parseBody(tableDto, body));
  }

  /** GET /commissions/rules?tables=id1,id2 */
  @Get('rules')
  @Can('commission.view')
  rules(@Req() req: Req, @Query('tables') tables = '') {
    const ids = tables.split(',').filter((x) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x));
    return tableRules(this.db, req.branchId, ids);
  }

  @Put('tables/:id/rules')
  @Can('commission.update')
  saveRules(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return saveRules(this.db, actor(req), id, parseBody(rulesDto, body).rules);
  }

  @Get('staff')
  @Can('commission.view')
  staff(@Req() req: Req) {
    return staffTables(this.db, req.branchId);
  }

  @Put('staff/:userId')
  @Can('commission.update')
  setStaff(@Req() req: Req, @Param('userId', ParseUUIDPipe) userId: string, @Body() body: unknown) {
    return setStaffTable(this.db, actor(req), userId, parseBody(staffDto, body).tableId);
  }

  /** GET /commissions/report?from=YYYY-MM-DD&to=YYYY-MM-DD */
  @Get('report')
  @Can('report.commission')
  report(@Req() req: Req, @Query('from') from?: string, @Query('to') to?: string) {
    const today = vnDay(new Date());
    const f = from ?? `${today.slice(0, 8)}01`;
    const t = to ?? today;
    if (!DAY.test(f) || !DAY.test(t)) throw new DomainError('VALIDATION_FAILED', 'Ngày dạng năm-tháng-ngày.');
    // W44 vòng 2 (Gemini): 2026-02-30 khớp mẫu nhưng không có trên lịch → báo lỗi nhập, không để CSDL lỗi 500.
    if (!isRealYmd(f) || !isRealYmd(t)) throw new DomainError('VALIDATION_FAILED', 'Ngày không có trên lịch.');
    return commissionReport(this.db, req.branchId, f, t);
  }
}
