import { Body, Controller, Get, Inject, Param, ParseUUIDPipe, Post, Query, Req, Res, StreamableFile } from '@nestjs/common';
import type { Db } from '@vin/db';
import { vfPaymentDto, vfReconDto, vnDay } from '@vin/shared';
import { z } from 'zod';
import { Can } from '../../../common/can.decorator.js';
import { DomainError } from '../../../common/domain-error.js';
import { idempotencyKey } from '../../../common/idempotency.js';
import { parseBody } from '../../../common/parse-body.js';
import { DB } from '../../../db.provider.js';
import { POSTING_ENGINE, type PostingEngine } from '../../ledger/index.js';
import type { CurrentUser } from '../../platform/index.js';
import {
  cancelVfPayment,
  bookWarranty,
  rebookWarranty,
  exportLedger,
  listRecons,
  markReconAnswered,
  openItems,
  pasteRecon,
  pendingBookings,
  periodRange,
  reconView,
  recordVfPayment,
  syncReconAlerts,
  vfLedger,
} from '../services/vf-ledger.service.js';

type Req = { user: CurrentUser; branchId: string; headers: Record<string, string | string[] | undefined> };

/** ?period=11/2026 (mặc định tháng này) → khoảng ngày. */
function range(period?: string): [Date, Date, string] {
  const p = period && /^(0?[1-9]|1[0-2])\/\d{4}$/.test(period) ? period.padStart(7, '0') : `${vnDay(new Date()).slice(5, 7)}/${vnDay(new Date()).slice(0, 4)}`;
  if (period && p !== period.padStart(7, '0')) throw new DomainError('VALIDATION_FAILED', 'Kỳ dạng tháng/năm, ví dụ 11/2026');
  const [a, b] = periodRange(p);
  return [a, b, p];
}

/** T13 — sổ công nợ VinFast, tiền với VinFast, đối soát hằng tháng. Xem: money.view; ghi: vf.ledger.manage. */
@Controller()
export class VfLedgerController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(POSTING_ENGINE) private readonly engine: PostingEngine,
  ) {}

  /** GET /vf-ledger?period=11/2026 — số đầu kỳ, phát sinh, cuối kỳ từng tài khoản + chi tiết. */
  @Get('vf-ledger')
  @Can('vf_ledger.view')
  ledger(@Req() req: Req, @Query('period') period?: string) {
    const [from, to, p] = range(period);
    return vfLedger(this.db, req.branchId, from, to).then((v) => ({ period: p, ...v }));
  }

  @Get('vf-ledger/open')
  @Can('vf_ledger.view')
  open(@Req() req: Req) {
    return openItems(this.db, req.branchId, new Date());
  }

  @Get('vf-ledger/pending')
  @Can('vf_ledger.view')
  pending(@Req() req: Req) {
    return pendingBookings(this.db, req.branchId);
  }

  /** GET /vf-ledger/export?period= — Excel chung để nhập sang phần mềm kế toán (Q7). */
  @Get('vf-ledger/export')
  @Can('vf_ledger.export')
  async export(@Req() req: Req, @Res({ passthrough: true }) res: { setHeader: (k: string, v: string) => void }, @Query('period') period?: string) {
    const [from, to, p] = range(period);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="so-cong-no-vinfast-${p.replace('/', '-')}.xlsx"`);
    return new StreamableFile(await exportLedger(this.db, req.branchId, from, to));
  }

  /** POST /vf-ledger/warranty/:dmsWcNo/book (Idempotency-Key) — ĐXBH VinFast đã duyệt: ghi VinFast nợ (BV). */
  @Post('vf-ledger/warranty/:no/book')
  @Can('vf_ledger.update')
  bookWty(@Req() req: Req, @Param('no') no: string) {
    return bookWarranty(this.db, this.engine, { key: idempotencyKey(req.headers), branchId: req.branchId, dmsWcNo: no, userId: req.user.id, actor: req.user.username });
  }

  /** POST /vf-ledger/warranty/:dmsWcNo/rebook (Idempotency-Key) — W21: VinFast khóa / đổi số duyệt sau khi đã ghi sổ: hủy BV cũ, ghi lại theo DMS. */
  @Post('vf-ledger/warranty/:no/rebook')
  @Can('vf_ledger.update')
  rebookWty(@Req() req: Req, @Param('no') no: string, @Body() body: unknown) {
    const { reason } = parseBody(z.object({ reason: z.string().trim().min(5).max(500) }), body);
    return rebookWarranty(this.db, this.engine, { key: idempotencyKey(req.headers), branchId: req.branchId, dmsWcNo: no, userId: req.user.id, actor: req.user.username, reason });
  }

  /** POST /vf-payments (Idempotency-Key) — VinFast trả tiền / trả VinFast / bù trừ (TV). */
  @Post('vf-payments')
  @Can('vf_ledger.update')
  pay(@Req() req: Req, @Body() body: unknown) {
    return recordVfPayment(this.db, this.engine, { key: idempotencyKey(req.headers), branchId: req.branchId, userId: req.user.id, actor: req.user.username, now: new Date(), dto: parseBody(vfPaymentDto, body) });
  }

  /** POST /vf-payments/:docId/cancel (Idempotency-Key) {reason} — hủy phiếu tiền với VinFast ghi nhầm (quản lý). */
  @Post('vf-payments/:docId/cancel')
  @Can('vf_ledger.update')
  cancelPay(@Req() req: Req, @Param('docId', ParseUUIDPipe) docId: string, @Body() body: unknown) {
    const { reason } = parseBody(z.object({ reason: z.string().trim().min(5).max(300) }), body);
    return cancelVfPayment(this.db, this.engine, { key: idempotencyKey(req.headers), docId, branchId: req.branchId, userId: req.user.id, actor: req.user.username, reason });
  }

  /** POST /vf-recons — dán bảng Đối soát công nợ phải thu (DMS) → so từng dòng, soạn câu trả lời. */
  @Post('vf-recons')
  @Can('vf_ledger.update')
  paste(@Req() req: Req, @Body() body: unknown) {
    return pasteRecon(this.db, { branchId: req.branchId, userId: req.user.id, actor: req.user.username, now: new Date(), dto: parseBody(vfReconDto, body) });
  }

  @Get('vf-recons')
  @Can('vf_ledger.view')
  async recons(@Req() req: Req) {
    await this.db.transaction((tx) => syncReconAlerts(tx, req.branchId, new Date()));
    return listRecons(this.db, req.branchId);
  }

  @Get('vf-recons/:id')
  @Can('vf_ledger.view')
  recon(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string) {
    return reconView(this.db, req.branchId, id);
  }

  /** POST /vf-recons/:id/answered {agree} — người làm đã bấm Đồng ý / Không đồng ý trên DMS. */
  @Post('vf-recons/:id/answered')
  @Can('vf_ledger.update')
  answered(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const dto = parseBody(z.object({ agree: z.boolean() }), body);
    return markReconAnswered(this.db, { branchId: req.branchId, id, agree: dto.agree, userId: req.user.id, actor: req.user.username, now: new Date() });
  }
}
