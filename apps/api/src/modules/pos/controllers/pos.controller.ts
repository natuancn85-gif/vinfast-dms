import { Body, Controller, Get, Inject, Param, ParseUUIDPipe, Patch, Post, Query, Req } from '@nestjs/common';
import { z } from 'zod';
import type { Db } from '@vin/db';
import { createSaleDto, hasPermission, saleReturnDto, vnDay } from '@vin/shared';
import { Can } from '../../../common/can.decorator.js';
import { DomainError } from '../../../common/domain-error.js';
import { idempotencyKey } from '../../../common/idempotency.js';
import { parseBody } from '../../../common/parse-body.js';
import { DB } from '../../../db.provider.js';
import { POSTING_ENGINE, type PostingEngine } from '../../ledger/index.js';
import { assertSaleFields, AuthService, type CurrentUser } from '../../platform/index.js';
import { cancelSale, createSale, returnSale, saleDetail, salesOfDay, setInvoice } from '../services/pos.service.js';

type Req = { user: CurrentUser; branchId: string; headers: Record<string, string | string[] | undefined> };
const cancelDto = z.object({ reason: z.string().trim().min(1).max(300), refundBankRef: z.string().trim().max(60).optional() });
const invoiceDto = z.object({ invoiceNo: z.string().trim().min(1).max(40).nullable() });

/** Bán quầy (T09). */
@Controller('pos/sales')
export class PosController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(POSTING_ENGINE) private readonly engine: PostingEngine,
    @Inject(AuthService) private readonly auth: AuthService,
  ) {}

  /** POST /api/v1/pos/sales (Idempotency-Key) — bán, thu tiền vào ca. */
  @Post()
  @Can('invoice.create')
  async create(@Req() req: Req, @Body() body: unknown) {
    const dto = parseBody(createSaleDto, body);
    assertSaleFields(await this.auth.permsAt(req.user.id, req.branchId), { userId: req.user.id, priceBookId: dto.priceBookId, discounts: dto.lines.map((l) => l.discount), sellerId: dto.sellerId });
    return createSale(this.db, this.engine, { id: idempotencyKey(req.headers), branchId: req.branchId, userId: req.user.id, actor: req.user.username, canApprove: await this.can(req, 'approve.manager'), dto, now: new Date() });
  }

  /** W41 + kiểm tra 13/12 (vòng 1, lỗi 5): tắt cờ "xem giao dịch nhân viên khác" → chỉ hóa đơn của mình. */
  private async mineOnly(req: Req) {
    return (await this.auth.dataScope(req.user.id, req.branchId)).othersTrans ? undefined : req.user.id;
  }

  private async can(req: Req, perm: string) {
    const b = (await this.auth.branchesOf(req.user.id)).find((x) => x.branchId === req.branchId);
    return !!b && hasPermission(b.permissions, perm);
  }

  /** POST /api/v1/pos/sales/:id/return (Idempotency-Key) — khách trả lại một phần; nhân viên cần quản lý duyệt. */
  @Post(':id/return')
  @Can('return.create')
  async returnLines(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const dto = parseBody(saleReturnDto, body);
    return returnSale(this.db, this.engine, { key: idempotencyKey(req.headers), saleId: id, branchId: req.branchId, userId: req.user.id, actor: req.user.username, canApprove: await this.can(req, 'approve.manager'), dto, now: new Date() });
  }

  @Get()
  @Can('invoice.view')
  async list(@Req() req: Req, @Query('day') day?: string) {
    if (day && !/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new DomainError('VALIDATION_FAILED', 'Ngày dạng năm-tháng-ngày.');
    return salesOfDay(this.db, req.branchId, day ?? vnDay(new Date()), await this.mineOnly(req));
  }

  /** GET /api/v1/pos/sales/:id — W27: chi tiết hóa đơn bán đồ. */
  @Get(':id')
  @Can('invoice.view')
  async detail(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string) {
    return saleDetail(this.db, req.branchId, id, await this.mineOnly(req));
  }

  /** POST /api/v1/pos/sales/:id/cancel (Idempotency-Key) — hủy = chứng từ đảo, trả tiền ra ca người hủy. */
  @Post(':id/cancel')
  @Can('invoice.cancel')
  cancel(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return cancelSale(this.db, this.engine, { saleId: id, key: idempotencyKey(req.headers), branchId: req.branchId, ...(({ reason, refundBankRef }) => ({ reason, refundBankRef }))(parseBody(cancelDto, body)), userId: req.user.id, actor: req.user.username });
  }

  /** PATCH /api/v1/pos/sales/:id/invoice — ghi số hóa đơn điện tử. */
  @Patch(':id/invoice')
  @Can('invoice.update_extra')
  async invoice(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const { invoiceNo } = parseBody(invoiceDto, body);
    const canManage = await this.can(req, 'invoice.cancel');
    if (invoiceNo === null && !canManage) throw new DomainError('FORBIDDEN', 'Chỉ quản lý gỡ được số hóa đơn.', 403);
    return setInvoice(this.db, { saleId: id, branchId: req.branchId, invoiceNo, canManage, actor: req.user.username });
  }
}
