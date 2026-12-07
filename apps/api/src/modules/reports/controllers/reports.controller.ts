import { Controller, Get, Inject, Query, Req } from '@nestjs/common';
import type { Db } from '@vin/db';
import { hasPermission, vnDay } from '@vin/shared';
import { AuthService, type CurrentUser } from '../../platform/index.js';
import { dashboard } from '../services/dashboard.service.js';
import { Can } from '../../../common/can.decorator.js';
import { DomainError } from '../../../common/domain-error.js';
import { DB } from '../../../db.provider.js';
import { dailyReport } from '../services/daily.service.js';
import { morningBrief } from '../services/morning.service.js';

@Controller('reports')
export class ReportsController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(AuthService) private readonly auth: AuthService,
  ) {}

  /** GET /api/v1/reports/daily?day=YYYY-MM-DD — báo cuối ngày để so với KiotViet khi chạy song song. */
  @Get('daily')
  @Can('money.view')
  daily(@Req() req: { branchId: string }, @Query('day') day?: string) {
    if (day && !/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new DomainError('VALIDATION_FAILED', 'Ngày dạng năm-tháng-ngày.');
    return dailyReport(this.db, req.branchId, day ?? vnDay(new Date()));
  }

  /** GET /api/v1/reports/morning — báo sáng (T14): hôm qua, cảnh báo, việc chờ duyệt, công nợ VinFast; `text` để chép gửi. */
  /** GET /api/v1/reports/dashboard?from=&to=&all=1 — W26: Tổng quan (all=1: mọi chi nhánh người dùng được xem tiền). */
  @Get('dashboard')
  @Can('money.view')
  async dash(@Req() req: { branchId: string; user: CurrentUser }, @Query('from') from?: string, @Query('to') to?: string, @Query('all') all?: string) {
    const day = vnDay(new Date());
    const f = from && /^\d{4}-\d{2}-\d{2}$/.test(from) ? from : `${day.slice(0, 8)}01`;
    const t = to && /^\d{4}-\d{2}-\d{2}$/.test(to) ? to : day;
    if (f > t) throw new DomainError('VALIDATION_FAILED', 'Từ ngày phải trước đến ngày.');
    const ids = all === '1' ? (await this.auth.branchesOf(req.user.id)).filter((b) => hasPermission(b.permissions, 'money.view')).map((b) => b.branchId) : [req.branchId];
    return dashboard(this.db, { branchIds: ids, from: f, to: t });
  }

  @Get('morning')
  @Can('money.view')
  morning(@Req() req: { branchId: string }) {
    return morningBrief(this.db, req.branchId, new Date());
  }
}
