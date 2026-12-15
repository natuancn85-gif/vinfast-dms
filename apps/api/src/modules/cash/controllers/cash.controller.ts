import { Body, Controller, Get, Inject, Param, ParseUUIDPipe, Patch, Post, Put, Query, Req } from '@nestjs/common';
import { z } from 'zod';
import type { Db } from '@vin/db';
import { BRANCH_MEMBER, bankAccountDto, cashCategoryDto, bankReconcileDto, closeShiftDto, createCustomerDto, updateCustomerDto, hasPermission, openShiftDto, paymentFixDto, vnDay, voucherDto } from '@vin/shared';
import { Can } from '../../../common/can.decorator.js';
import { DomainError } from '../../../common/domain-error.js';
import { idempotencyKey } from '../../../common/idempotency.js';
import { parseBody } from '../../../common/parse-body.js';
import { DB } from '../../../db.provider.js';
import { POSTING_ENGINE, type PostingEngine } from '../../ledger/index.js';
import { AuthService, maskPhones, type CurrentUser } from '../../platform/index.js';
import { assertCustomerVisible, handoverShift, handoverShifts, listHandovers, setHandoverMethod, shiftPayments, listCashCategories, createCashCategory, approveShift, bankUnreconciled, cancelVoucher, cashBook, closeShift, fixPaymentMethod, reconcileBank, customerDebts, createCustomer, updateCustomer, customerCard, usableBankAccounts, findCustomers, myOpenShift, openShift, postVoucher, reopenShift, scanCccd, shiftsOfDay } from '../services/cash.service.js';
import { listBankAccounts, saveBankAccount } from '../services/bank-accounts.service.js';
import { anonymizeCustomer, customerGroups, customerHistory, listCustomers } from '../services/customer-list.service.js';

type Req = { user: CurrentUser; branchId: string; headers: Record<string, string | string[] | undefined> };
const cccdDto = z.object({ qr: z.string().trim().min(10).max(500) });
const reasonDto = z.object({ reason: z.string().trim().min(3).max(300) });
// W19: cho đếm lại ca lệch: lý do tối thiểu 5 ký tự (ghi lệch ở khoản nào).
// W40: nộp tiền ca cho kế toán.
const handoverDto = z.object({ bankRef: z.string().trim().max(60).optional(), note: z.string().trim().max(300).optional() });
const handoverManyDto = handoverDto.extend({ shiftIds: z.array(z.string().uuid()).min(1).max(50) });
const handoverMethodDto = z.object({ method: z.enum(['cash', 'bank']) });
const recountDto = z.object({ reason: z.string().trim().min(5).max(300) });
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const day = (s: string | undefined) => {
  if (!s) return vnDay(new Date());
  if (!DAY.test(s)) throw new DomainError('VALIDATION_FAILED', 'Ngày dạng năm-tháng-ngày.');
  // W17: ngày phải có trên lịch (2026-02-30 → lỗi nhập, không để CSDL báo lỗi hệ thống).
  const d = new Date(`${s}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) throw new DomainError('VALIDATION_FAILED', `Ngày ${s} không có trên lịch.`);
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

  /** W41: tắt cờ "xem khách nhân viên khác" → id của mình (chỉ thấy khách mình phụ trách / chưa ai phụ trách). */
  private async mineOnly(req: Req) {
    return (await this.auth.dataScope(req.user.id, req.branchId)).othersCustomers ? undefined : req.user.id;
  }

  @Get('customers')
  @Can('customer.view', 'invoice.create', 'vehicle_sale.create', 'ro.create')
  async customers(@Req() req: Req, @Query('q') q = '') {
    const canPhone = await this.auth.can(req.user.id, req.branchId, 'customer.phone');
    return maskPhones(await findCustomers(this.db, req.branchId, q, await this.mineOnly(req), canPhone), canPhone, ['phone', 'subPhone']);
  }

  @Post('customers')
  @Can('customer.create')
  async createCustomer(@Req() req: Req, @Body() body: unknown) {
    const dto = parseBody(createCustomerDto, body);
    if (dto.ownerUserId && dto.ownerUserId !== req.user.id && !(await this.auth.can(req.user.id, req.branchId, 'customer.owner')))
      throw new DomainError('FORBIDDEN', 'Vai trò của bạn không được giao khách cho người phụ trách khác.', 403);
    // QA 14/12 vòng 7 (lỗi 5): màn gửi kèm Idempotency-Key thì dùng làm mã khách: mất mạng bấm lại không tạo khách thứ hai (khách không SĐT).
    const k = req.headers['idempotency-key'];
    const key = typeof k === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(k) ? k : undefined;
    return createCustomer(this.db, req.branchId, dto, req.user.username, req.user.id, { mineOnly: await this.mineOnly(req), phoneOk: await this.auth.can(req.user.id, req.branchId, 'customer.phone') }, key);
  }

  /** GET /api/v1/customers/list?q=&group= — W26: màn Khách hàng (kèm số xe, tổng mua, nợ). */
  @Get('customers/list')
  @Can('customer.view')
  async customerList(@Req() req: Req, @Query() p: Record<string, string | undefined>) {
    const mineOnly = await this.mineOnly(req);
    const ymd = (s?: string) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : undefined);
    const canPhone = await this.auth.can(req.user.id, req.branchId, 'customer.phone');
    return maskPhones(await listCustomers(this.db, req.branchId, {
      text: p.q?.slice(0, 100),
      group: p.group || undefined,
      gender: p.gender === 'Nam' || p.gender === 'Nữ' ? p.gender : undefined,
      area: p.area?.slice(0, 100) || undefined,
      from: ymd(p.from),
      to: ymd(p.to),
      owner: p.owner === '-' || /^[0-9a-f-]{36}$/.test(p.owner ?? '') ? p.owner : undefined,
      mineOnly,
      phoneOk: canPhone,
    }), canPhone);
  }

  @Get('customers/groups')
  @Can('customer.view')
  groups(@Req() req: Req) {
    return customerGroups(this.db, req.branchId);
  }

  /** GET /api/v1/customers/:id/history — W26: lịch sử mua xe, hàng, sửa chữa. */
  @Get('customers/:id/history')
  @Can('customer.view')
  async history(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string) {
    await assertCustomerVisible(this.db, id, await this.mineOnly(req));
    const mine = (await this.auth.dataScope(req.user.id, req.branchId)).othersTrans ? undefined : req.user.id;
    return customerHistory(this.db, req.branchId, id, { branchIds: (await this.auth.branchesOf(req.user.id)).map((b) => b.branchId), mineOnly: mine });
  }

  /** POST /api/v1/customers/cccd — đọc QR CCCD gắn chip (T08): tên, số, ngày sinh, địa chỉ 2 cấp; khách cũ nếu có. */
  @Post('customers/cccd')
  @Can('customer.create')
  async cccd(@Req() req: Req, @Body() body: unknown) {
    const r = await scanCccd(this.db, req.branchId, parseBody(cccdDto, body).qr);
    // W43 (Gemini G2): khách cũ trả về cũng theo phạm vi xem khách (tắt "xem khách nhân viên khác" thì không trả). SĐT: bộ che chung W42.
    if (r.existing) await assertCustomerVisible(this.db, r.existing.id, await this.mineOnly(req));
    return r;
  }

  /** PATCH /api/v1/customers/:id — W25: bổ sung thông tin khách (ô tùy chọn). */
  @Patch('customers/:id')
  @Can('customer.update')
  async updateCustomer(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    await assertCustomerVisible(this.db, id, await this.mineOnly(req));
    const dto = parseBody(updateCustomerDto, body);
    // W42: không tick "SĐT" thì không sửa được số (ô đang che *** gửi lại thì bỏ qua); không tick "Người phụ trách" thì không đổi người phụ trách.
    if (!(await this.auth.can(req.user.id, req.branchId, 'customer.phone')))
      for (const k of ['phone', 'subPhone'] as const) {
        if (dto[k] === undefined) continue;
        if (dto[k]!.includes('*')) delete dto[k];
        else throw new DomainError('FORBIDDEN', 'Vai trò của bạn không được sửa số điện thoại khách.', 403);
      }
    if (dto.ownerUserId !== undefined && !(await this.auth.can(req.user.id, req.branchId, 'customer.owner'))) {
      const cur = (await customerCard(this.db, req.branchId, id)).ownerUserId ?? '';
      if ((dto.ownerUserId || '') !== cur) throw new DomainError('FORBIDDEN', 'Vai trò của bạn không được đổi người phụ trách khách.', 403);
      delete dto.ownerUserId;
    }
    return updateCustomer(this.db, req.branchId, id, dto, req.user.username, { mineOnly: await this.mineOnly(req), phoneOk: await this.auth.can(req.user.id, req.branchId, 'customer.phone') });
  }

  /** POST /api/v1/customers/:id/anonymize { reason } — W51 vòng 4 (NĐ 13/2023): xóa thông tin cá nhân khi khách yêu cầu; giữ mã khách và chứng từ. */
  @Post('customers/:id/anonymize')
  @Can('customer.anonymize')
  async anonymizeCustomer(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    await assertCustomerVisible(this.db, id, await this.mineOnly(req));
    const { reason } = parseBody(z.object({ reason: z.string().max(500) }), body);
    return anonymizeCustomer(this.db, req.branchId, id, reason, req.user.username);
  }

  /** GET /api/v1/customers/:id — thông tin + khách còn nợ, tiền cọc đang gửi. */
  @Get('customers/:id')
  @Can('customer.view')
  async customer(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string) {
    await assertCustomerVisible(this.db, id, await this.mineOnly(req));
    return maskPhones(await customerCard(this.db, req.branchId, id), await this.auth.can(req.user.id, req.branchId, 'customer.phone'), ['phone', 'subPhone']);
  }

  /** GET /api/v1/bank-accounts — W26: tài khoản ngân hàng nhận tiền dùng được ở chi nhánh (ô chọn khi thu chuyển khoản). */
  @Get('bank-accounts')
  @Can(BRANCH_MEMBER)
  bankAccounts(@Req() req: Req) {
    return usableBankAccounts(this.db, req.branchId);
  }

  /** GET /api/v1/bank-accounts/summary — W26: mọi tài khoản kèm tiền vào / ra (Kế toán). */
  @Get('bank-accounts/summary')
  @Can('report.bank', 'bank_account.update')
  bankSummary(@Req() req: Req) {
    return listBankAccounts(this.db, req.branchId);
  }

  /** POST /api/v1/bank-accounts, PUT /api/v1/bank-accounts/:id — W26: thêm / sửa tài khoản (quản lý công ty). */
  @Post('bank-accounts')
  @Can('bank_account.create')
  addBankAccount(@Req() req: Req, @Body() body: unknown) {
    return saveBankAccount(this.db, { branchId: req.branchId, actor: req.user.username, dto: parseBody(bankAccountDto, body) });
  }

  @Put('bank-accounts/:id')
  @Can('bank_account.update')
  editBankAccount(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return saveBankAccount(this.db, { branchId: req.branchId, id, actor: req.user.username, dto: parseBody(bankAccountDto, body) });
  }

  @Get('cash/shifts/mine')
  @Can('shift.open')
  async mine(@Req() req: Req) {
    return myOpenShift(this.db, req.branchId, req.user.id, await this.auth.can(req.user.id, req.branchId, 'shift.view'));
  }

  /** POST /api/v1/cash/shifts (Idempotency-Key) — mở ca, nhập tiền đầu ca. */
  @Post('cash/shifts')
  @Can('shift.open')
  async open(@Req() req: Req, @Body() body: unknown) {
    const dto = parseBody(openShiftDto, body);
    const mine = (await this.auth.branchesOf(req.user.id)).find((x) => x.branchId === req.branchId);
    const canApprove = !!mine && hasPermission(mine.permissions, 'approve.manager');
    return openShift(this.db, { id: idempotencyKey(req.headers), branchId: req.branchId, userId: req.user.id, openingCash: dto.openingCash, note: dto.note, canApprove, approvalId: dto.approvalId, now: new Date() });
  }

  /** POST /api/v1/cash/shifts/close — kết ca của mình: nhập tiền đếm. */
  @Post('cash/shifts/close')
  @Can('shift.open')
  close(@Req() req: Req, @Body() body: unknown) {
    const b = parseBody(closeShiftDto, body);
    return closeShift(this.db, this.engine, { branchId: req.branchId, userId: req.user.id, counted: b.countedCash, note: b.note, actor: req.user.username, now: new Date() });
  }

  @Post('cash/shifts/:id/approve')
  @Can('approve.manager')
  approve(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string) {
    return approveShift(this.db, this.engine, { branchId: req.branchId, shiftId: id, userId: req.user.id, actor: req.user.username, now: new Date() });
  }

  /** GET /api/v1/cash/handovers — W40: ca đã kết còn tiền mặt chờ nộp kế toán + cách nộp của chi nhánh. */
  @Get('cash/handovers')
  @Can('shift.view')
  handovers(@Req() req: Req) {
    return listHandovers(this.db, req.branchId);
  }

  /** POST /api/v1/cash/shifts/:id/handover (Idempotency-Key) — W40: kế toán duyệt nộp tiền ca (quỹ tiền mặt / ngân hàng theo chi nhánh). */
  @Post('cash/shifts/:id/handover')
  @Can('shift.handover')
  handover(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parseBody(handoverDto, body);
    return handoverShift(this.db, this.engine, { key: idempotencyKey(req.headers), branchId: req.branchId, shiftId: id, userId: req.user.id, actor: req.user.username, bankRef: b.bankRef, note: b.note, now: new Date() });
  }

  /** POST /api/v1/cash/handovers { shiftIds, bankRef?, note? } (Idempotency-Key) — W40 (Gemini vòng 6): nộp gộp nhiều ca một lần. */
  @Post('cash/handovers')
  @Can('shift.handover')
  handoverMany(@Req() req: Req, @Body() body: unknown) {
    const b = parseBody(handoverManyDto, body);
    return handoverShifts(this.db, this.engine, { key: idempotencyKey(req.headers), branchId: req.branchId, shiftIds: b.shiftIds, userId: req.user.id, actor: req.user.username, bankRef: b.bankRef, note: b.note, now: new Date() });
  }

  /** PUT /api/v1/cash/handover-method — W40: chi nhánh nộp tiền ca vào quỹ tiền mặt hay ngân hàng. */
  @Put('cash/handover-method')
  @Can('approve.manager')
  handoverMethod(@Req() req: Req, @Body() body: unknown) {
    return setHandoverMethod(this.db, { branchId: req.branchId, method: parseBody(handoverMethodDto, body).method, actor: req.user.username });
  }

  /** POST /api/v1/cash/shifts/:id/recount — ca kết lệch chờ duyệt: cho thu ngân đếm lại (mở lại ca, W14). */
  @Post('cash/shifts/:id/recount')
  @Can('approve.manager')
  recount(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return reopenShift(this.db, { branchId: req.branchId, shiftId: id, userId: req.user.id, reason: parseBody(recountDto, body).reason, actor: req.user.username, now: new Date() });
  }

  /** GET /api/v1/cash/shifts?day=YYYY-MM-DD — kết ca cả cửa hàng (một màn hình). */
  @Get('cash/shifts')
  @Can('shift.view')
  shifts(@Req() req: Req, @Query('day') d?: string) {
    return shiftsOfDay(this.db, req.branchId, day(d));
  }

  /** W39: GET /api/v1/cash/categories — loại thu / loại chi (có cờ hạch toán KQKD). */
  @Get('cash/categories')
  @Can(BRANCH_MEMBER)
  categories(@Req() req: Req) {
    return listCashCategories(this.db, req.branchId);
  }

  /** W39: POST /api/v1/cash/categories { direction, name, affectPnl } — tạo nhanh loại thu / chi. */
  @Post('cash/categories')
  @Can('cashbook.create')
  addCategory(@Req() req: Req, @Body() body: unknown) {
    const b = parseBody(cashCategoryDto, body);
    return createCashCategory(this.db, { branchId: req.branchId, actor: req.user.username, ...b });
  }

  /** POST /api/v1/cash/vouchers (Idempotency-Key) — thu nợ khách, chi phí, nộp tiền vào ngân hàng. */
  @Post('cash/vouchers')
  @Can('cashbook.create')
  async voucher(@Req() req: Req, @Body() body: unknown) {
    const b = parseBody(voucherDto, body);
    const mine = (await this.auth.branchesOf(req.user.id)).find((x) => x.branchId === req.branchId);
    const canApprove = !!mine && hasPermission(mine.permissions, 'approve.manager');
    return postVoucher(this.db, this.engine, { id: idempotencyKey(req.headers), branchId: req.branchId, userId: req.user.id, actor: req.user.username, canApprove, now: new Date(), ...b });
  }

  /** POST /api/v1/cash/vouchers/:docId/cancel (Idempotency-Key) — hủy phiếu thu/chi lập tay (chứng từ đảo, tiền đảo vào ca người hủy). */
  @Post('cash/vouchers/:docId/cancel')
  @Can('cashbook.cancel')
  cancelVoucher(@Req() req: Req, @Param('docId', ParseUUIDPipe) docId: string, @Body() body: unknown) {
    return cancelVoucher(this.db, this.engine, { key: idempotencyKey(req.headers), docId, branchId: req.branchId, userId: req.user.id, actor: req.user.username, reason: parseBody(reasonDto, body).reason });
  }

  /** POST /api/v1/cash/payments/:id/fix (Idempotency-Key) — quản lý sửa nhầm tiền mặt ↔ chuyển khoản khi ca còn mở. */
  @Post('cash/payments/:id/fix')
  @Can('cashbook.update')
  fixPayment(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const dto = parseBody(paymentFixDto, body);
    return fixPaymentMethod(this.db, this.engine, { key: idempotencyKey(req.headers), paymentId: id, branchId: req.branchId, userId: req.user.id, actor: req.user.username, ...dto });
  }

  /** GET /api/v1/cash/shift-payments/:shiftId — các dòng thu/chi của một ca (để sửa hình thức). */
  @Get('cash/shift-payments/:shiftId')
  @Can('shift.view')
  shiftPayments(@Req() req: Req, @Param('shiftId', ParseUUIDPipe) shiftId: string) {
    return shiftPayments(this.db, req.branchId, shiftId);
  }

  /** GET /api/v1/cash/bank/unreconciled — chuyển khoản / nộp ngân hàng chưa thấy trên sao kê. */
  @Get('cash/bank/unreconciled')
  @Can('cashbook.reconcile')
  unreconciled(@Req() req: Req) {
    return bankUnreconciled(this.db, req.branchId, new Date());
  }

  /** POST /api/v1/cash/bank/reconcile — dán sao kê ngân hàng, PM tự khớp theo số tiền + mã giao dịch. */
  @Post('cash/bank/reconcile')
  @Can('cashbook.reconcile')
  reconcile(@Req() req: Req, @Body() body: unknown) {
    const dto = parseBody(bankReconcileDto, body);
    return reconcileBank(this.db, { branchId: req.branchId, userId: req.user.id, actor: req.user.username, bankAccountId: dto.bankAccountId, lines: dto.lines, now: new Date() });
  }

  /** GET /api/v1/cash/customer-debts — khách còn nợ chi nhánh. */
  @Get('cash/customer-debts')
  @Can('customer_debt.view')
  debts(@Req() req: Req) {
    return customerDebts(this.db, req.branchId);
  }

  /** GET /api/v1/cash/book?account=cash|bank&from=&to= — sổ quỹ / sổ ngân hàng. */
  @Get('cash/book')
  @Can('cashbook.view')
  book(@Req() req: Req, @Query('account') account = 'cash', @Query('from') from?: string, @Query('to') to?: string) {
    if (account !== 'cash' && account !== 'bank') throw new DomainError('VALIDATION_FAILED', 'Sổ là cash hoặc bank.');
    return cashBook(this.db, req.branchId, account, day(from), day(to));
  }
}
