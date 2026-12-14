import { Body, Controller, Get, Inject, Param, ParseUUIDPipe, Post, Put, Query, Req } from '@nestjs/common';
import { z } from 'zod';
import type { Db } from '@vin/db';
import { financeCompanyDto, financeReceiptDto } from '@vin/shared';
import { Can } from '../../../common/can.decorator.js';
import { idempotencyKey } from '../../../common/idempotency.js';
import { parseBody } from '../../../common/parse-body.js';
import { DB } from '../../../db.provider.js';
import { POSTING_ENGINE, type PostingEngine } from '../../ledger/index.js';
import type { CurrentUser } from '../../platform/index.js';
import { cancelFinanceReceipt, financeSales, financeSummary, listFinanceCompanies, listFinanceReceipts, recordFinanceReceipt, saveFinanceCompany } from '../services/finance.service.js';

type Req = { user: CurrentUser; branchId: string; headers: Record<string, string | string[] | undefined> };
const uuidOpt = (v?: string) => (v && /^[0-9a-f-]{36}$/i.test(v) ? v : undefined);

/** W47 — trả góp: đơn vị trả góp, công nợ từng đơn vị, phiếu tiền về chia vào từng xe. */
@Controller('finance')
export class FinanceController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(POSTING_ENGINE) private readonly engine: PostingEngine,
  ) {}

  /** GET /finance/companies?active=1 — ô chọn đơn vị trả góp trên màn bán xe (người tạo / sửa đơn xe cũng cần). */
  @Get('companies')
  @Can('finance.view', 'finance.manage', 'vehicle_sale.create', 'vehicle_sale.update')
  companies(@Req() req: Req, @Query('active') active?: string) {
    return listFinanceCompanies(this.db, req.branchId, active === '1');
  }

  @Post('companies')
  @Can('finance.manage')
  create(@Req() req: Req, @Body() body: unknown) {
    return saveFinanceCompany(this.db, { branchId: req.branchId, actor: req.user.username, dto: parseBody(financeCompanyDto, body) });
  }

  @Put('companies/:id')
  @Can('finance.manage')
  update(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return saveFinanceCompany(this.db, { branchId: req.branchId, id, actor: req.user.username, dto: parseBody(financeCompanyDto, body) });
  }

  /** GET /finance/summary — công nợ từng đơn vị trả góp ở chi nhánh. */
  @Get('summary')
  @Can('finance.view')
  summary(@Req() req: Req) {
    return financeSummary(this.db, req.branchId, new Date());
  }

  /** GET /finance/sales?financeCompanyId=&open=1 — từng xe trả góp: số tiền, đã về, còn nợ. */
  @Get('sales')
  @Can('finance.view')
  sales(@Req() req: Req, @Query('financeCompanyId') fc?: string, @Query('open') open?: string) {
    return financeSales(this.db, req.branchId, { financeCompanyId: uuidOpt(fc), openOnly: open === '1', now: new Date() });
  }

  @Get('receipts')
  @Can('finance.view')
  receipts(@Req() req: Req, @Query('financeCompanyId') fc?: string) {
    return listFinanceReceipts(this.db, req.branchId, { financeCompanyId: uuidOpt(fc) });
  }

  /** POST /finance/receipts (Idempotency-Key) — tiền đơn vị trả góp chuyển về, chia vào từng xe. */
  @Post('receipts')
  @Can('finance.collect')
  record(@Req() req: Req, @Body() body: unknown) {
    return recordFinanceReceipt(this.db, this.engine, { key: idempotencyKey(req.headers), branchId: req.branchId, userId: req.user.id, actor: req.user.username, dto: parseBody(financeReceiptDto, body), now: new Date() });
  }

  /** POST /finance/receipts/:id/cancel (Idempotency-Key) — hủy phiếu ghi nhầm (chứng từ đảo). */
  @Post('receipts/:id/cancel')
  @Can('finance.cancel')
  cancel(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const dto = parseBody(z.object({ reason: z.string().trim().min(3).max(300) }), body);
    return cancelFinanceReceipt(this.db, this.engine, { key: idempotencyKey(req.headers), id, branchId: req.branchId, userId: req.user.id, actor: req.user.username, reason: dto.reason });
  }
}
