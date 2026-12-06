import { Controller, Get, Inject, Query, Req } from '@nestjs/common';
import type { Db } from '@vin/db';
import { vnDay } from '@vin/shared';
import { Can } from '../../../common/can.decorator.js';
import { DomainError } from '../../../common/domain-error.js';
import { DB } from '../../../db.provider.js';
import { dailyReport } from '../services/daily.service.js';
import { morningBrief } from '../services/morning.service.js';

@Controller('reports')
export class ReportsController {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** GET /api/v1/reports/daily?day=YYYY-MM-DD — báo cuối ngày để so với KiotViet khi chạy song song. */
  @Get('daily')
  @Can('money.view')
  daily(@Req() req: { branchId: string }, @Query('day') day?: string) {
    if (day && !/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new DomainError('VALIDATION_FAILED', 'Ngày dạng năm-tháng-ngày.');
    return dailyReport(this.db, req.branchId, day ?? vnDay(new Date()));
  }

  /** GET /api/v1/reports/morning — báo sáng (T14): hôm qua, cảnh báo, việc chờ duyệt, công nợ VinFast; `text` để chép gửi. */
  @Get('morning')
  @Can('money.view')
  morning(@Req() req: { branchId: string }) {
    return morningBrief(this.db, req.branchId, new Date());
  }
}
