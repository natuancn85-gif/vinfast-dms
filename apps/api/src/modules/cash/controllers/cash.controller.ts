import { Body, Controller, Get, Inject, Param, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common';
import { z } from 'zod';
import type { Db } from '@vin/db';
import { closeShiftDto, createCustomerDto, hasPermission, openShiftDto, vnDay, voucherDto } from '@vin/shared';
import { Can } from '../../../common/can.decorator.js';
import { DomainError } from '../../../common/domain-error.js';
import { idempotencyKey } from '../../../common/idempotency.js';
import { parseBody } from '../../../common/parse-body.js';
import { DB } from '../../../db.provider.js';
import { POSTING_ENGINE, type PostingEngine } from '../../ledger/index.js';
import { AuthService, type CurrentUser } from '../../platform/index.js';
import { approveShift, cashBook, closeShift, customerDebts, createCustomer, customerCard, findCustomers, openShift, openShiftOf, postVoucher, scanCccd, shiftsOfDay } from '../services/cash.service.js';

type Req = { user: CurrentUser; branchId: string; headers: Record<string, string | string[] | undefined> };
const cccdDto = z.object({ qr: z.string().trim().min(10).max(500) });
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const day = (s: string | undefined) => {
  if (!s) return vnDay(new Date());
  if (!DAY.test(s)) throw new DomainError('VALIDATION_FAILED', 'Ngày dạng năm-tháng-ngày.');
  return s;
};

/** Quỹ (T09): khách hàng, ca thu ngân, phiếu thu/chi, sổ quỹ, kết ca cả cửa hàng. */
@Controller()
export class CashController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(POSTING_ENGINE) private readonly engine: PostingEngine,
    @Inject(AuthService) private readonly auth: AuthService,
  ) {}

  @Get('customers')
  @Can('sales.manage')
  customers(@Req() req: Req, @Query('q') q = '') {
    return findCustomers(this.db, req.branchId, q);
  }

  @Post('customers')
  @Can('sales.manage')
  createCustomer(@Req() req: Req, @Body() body: unknown) {
    return createCustomer(this.db, req.branchId, parseBody(createCustomerDto, body), req.user.username);
  }

  /** POST /api/v1/customers/cccd — đọc QR CCCD gắn chip (T08): tên, số, ngày sinh, địa chỉ 2 cấp; khách cũ nếu có. */
  @Post('customers/cccd')
  @Can('sales.manage')
  cccd(@Req() req: Req, @Body() body: unknown) {
    return scanCccd(this.db, req.branchId, parseBody(cccdDto, body).qr);
  }

  /** GET /api/v1/customers/:id — thông tin + khách còn nợ, tiền cọc đang gửi. */
  @Get('customers/:id')
  @Can('sales.manage')
  customer(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string) {
    return customerCard(this.db, req.branchId, id);
  }

  @Get('cash/shifts/mine')
  @Can('cash.collect')
  mine(@Req() req: Req) {
    return openShiftOf(this.db, req.branchId, req.user.id);
  }

  /** POST /api/v1/cash/shifts (Idempotency-Key) — mở ca, nhập tiền đầu ca. */
  @Post('cash/shifts')
  @Can('cash.collect')
  open(@Req() req: Req, @Body() body: unknown) {
    return openShift(this.db, { id: idempotencyKey(req.headers), branchId: req.branchId, userId: req.user.id, openingCash: parseBody(openShiftDto, body).openingCash, now: new Date() });
  }

  /** POST /api/v1/cash/shifts/close — kết ca của mình: nhập tiền đếm. */
  @Post('cash/shifts/close')
  @Can('cash.collect')
  close(@Req() req: Req, @Body() body: unknown) {
    const b = parseBody(closeShiftDto, body);
    return closeShift(this.db, this.engine, { branchId: req.branchId, userId: req.user.id, counted: b.countedCash, note: b.note, actor: req.user.username, now: new Date() });
  }

  @Post('cash/shifts/:id/approve')
  @Can('approve.manager')
  approve(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string) {
    return approveShift(this.db, this.engine, { branchId: req.branchId, shiftId: id, userId: req.user.id, actor: req.user.username, now: new Date() });
  }

  /** GET /api/v1/cash/shifts?day=YYYY-MM-DD — kết ca cả cửa hàng (một màn hình). */
  @Get('cash/shifts')
  @Can('money.view')
  shifts(@Req() req: Req, @Query('day') d?: string) {
    return shiftsOfDay(this.db, req.branchId, day(d));
  }

  /** POST /api/v1/cash/vouchers (Idempotency-Key) — thu nợ khách, chi phí, nộp tiền vào ngân hàng. */
  @Post('cash/vouchers')
  @Can('cash.collect')
  async voucher(@Req() req: Req, @Body() body: unknown) {
    const b = parseBody(voucherDto, body);
    const mine = (await this.auth.branchesOf(req.user.id)).find((x) => x.branchId === req.branchId);
    const canApprove = !!mine && hasPermission(mine.permissions, 'approve.manager');
    return postVoucher(this.db, this.engine, { id: idempotencyKey(req.headers), branchId: req.branchId, userId: req.user.id, actor: req.user.username, canApprove, now: new Date(), ...b });
  }

  /** GET /api/v1/cash/customer-debts — khách còn nợ chi nhánh. */
  @Get('cash/customer-debts')
  @Can('money.view')
  debts(@Req() req: Req) {
    return customerDebts(this.db, req.branchId);
  }

  /** GET /api/v1/cash/book?account=cash|bank&from=&to= — sổ quỹ / sổ ngân hàng. */
  @Get('cash/book')
  @Can('money.view')
  book(@Req() req: Req, @Query('account') account = 'cash', @Query('from') from?: string, @Query('to') to?: string) {
    if (account !== 'cash' && account !== 'bank') throw new DomainError('VALIDATION_FAILED', 'Sổ là cash hoặc bank.');
    return cashBook(this.db, req.branchId, account, day(from), day(to));
  }
}
