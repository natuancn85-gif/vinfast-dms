import { Body, Controller, Get, Inject, Param, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common';
import { z } from 'zod';
import type { Db } from '@vin/db';
import { createVehicleSaleDto, handoverDto, hasPermission, vehicleAttachmentDto, vehiclePayDto, vnDay } from '@vin/shared';
import { Can } from '../../../common/can.decorator.js';
import { idempotencyKey } from '../../../common/idempotency.js';
import { parseBody } from '../../../common/parse-body.js';
import { DB } from '../../../db.provider.js';
import { POSTING_ENGINE, type PostingEngine } from '../../ledger/index.js';
import { AuthService, type CurrentUser } from '../../platform/index.js';
import { attachToSale, sellableVehicles, vfProgramsFor, vinCandidates, approveVehicleSale, cancelVehicleSale, createVehicleSale, deliverVehicleSale, dmsCopy, getVehicleSale, listVehicleSales, matchVin, payVehicleSale, returnDelivery } from '../services/vehicle-sale.service.js';

type Req = { user: CurrentUser; branchId: string; headers: Record<string, string | string[] | undefined> };
const payDto = z.object({ payments: z.array(vehiclePayDto).min(1).max(5) });
const vinDto = z.object({ vin: z.string().trim().min(5).max(30) });
const cancelDto = z.object({ reason: z.string().trim().min(1).max(300), refund: z.boolean(), refundBankRef: z.string().trim().max(60).optional() });
const STATUSES = new Set(['ordered', 'vin_matched', 'delivered', 'cancelled']);

/** Bán xe (T08 / QT-04). */
@Controller('vehicle-sales')
export class VehicleSalesController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(POSTING_ENGINE) private readonly engine: PostingEngine,
    @Inject(AuthService) private readonly auth: AuthService,
  ) {}

  private async canApprove(req: Req) {
    const b = (await this.auth.branchesOf(req.user.id)).find((x) => x.branchId === req.branchId);
    return !!b && hasPermission(b.permissions, 'approve.manager');
  }

  /** POST /api/v1/vehicle-sales (Idempotency-Key) — chốt đơn khi khách ngồi tại bàn; thu cọc vào ca nếu có. */
  @Post()
  @Can('sales.manage')
  async create(@Req() req: Req, @Body() body: unknown) {
    const dto = parseBody(createVehicleSaleDto, body);
    return createVehicleSale(this.db, this.engine, { id: idempotencyKey(req.headers), branchId: req.branchId, userId: req.user.id, actor: req.user.username, canApprove: await this.canApprove(req), dto, now: new Date() });
  }

  @Get()
  @Can('sales.manage')
  list(@Req() req: Req, @Query('status') status?: string) {
    return listVehicleSales(this.db, req.branchId, { status: status && STATUSES.has(status) ? status : undefined, now: new Date() });
  }

  /** GET /api/v1/vehicle-sales/stock?productCode= — W25: xe còn trong kho chi nhánh, chưa ghép đơn (lọc theo dòng xe + màu ở màn bán). */
  @Get('stock')
  @Can('sales.manage')
  stock(@Req() req: Req, @Query('productCode') productCode?: string) {
    return sellableVehicles(this.db, req.branchId, productCode?.trim() || undefined);
  }

  /** GET /api/v1/vehicle-sales/vf-programs?productCode=&date= — W25: chương trình giảm giá VinFast áp được cho mã xe vào ngày lấy giá. */
  @Get('vf-programs')
  @Can('sales.manage')
  vfPrograms(@Req() req: Req, @Query('productCode') productCode = '', @Query('date') date?: string) {
    const day = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : vnDay(new Date());
    return vfProgramsFor(this.db, req.branchId, productCode.trim(), day);
  }

  @Get(':id')
  @Can('sales.manage')
  one(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string) {
    return getVehicleSale(this.db, req.branchId, id);
  }

  /** GET /api/v1/vehicle-sales/:id/dms-copy — bảng chép sang form Tạo mới Đơn hàng XMĐ & Pin. */
  @Get(':id/dms-copy')
  @Can('sales.manage')
  copy(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string) {
    return dmsCopy(this.db, req.branchId, id);
  }

  /** POST /api/v1/vehicle-sales/:id/payments (Idempotency-Key) — thu thêm cọc / tiền xe. */
  @Post(':id/payments')
  @Can('cash.collect')
  pay(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return payVehicleSale(this.db, this.engine, { key: idempotencyKey(req.headers), saleId: id, branchId: req.branchId, userId: req.user.id, rows: parseBody(payDto, body).payments, now: new Date() });
  }

  /** GET /api/v1/vehicle-sales/:id/vin-candidates — W24: xe đúng mã trong kho để chọn (số khung, số máy, kho). */
  @Get(':id/vin-candidates')
  @Can('sales.manage')
  candidates(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string) {
    return vinCandidates(this.db, req.branchId, id);
  }

  /** POST /api/v1/vehicle-sales/:id/attachments {ref, name} — W24: gắn tài liệu chương trình VinFast. */
  @Post(':id/attachments')
  @Can('sales.manage')
  attach(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return attachToSale(this.db, { saleId: id, branchId: req.branchId, actor: req.user.username, file: parseBody(vehicleAttachmentDto, body) });
  }

  /** POST /api/v1/vehicle-sales/:id/vin — ghép số khung (quét). */
  @Post(':id/vin')
  @Can('sales.manage')
  vin(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return matchVin(this.db, { saleId: id, branchId: req.branchId, vin: parseBody(vinDto, body).vin, actor: req.user.username, now: new Date() });
  }

  /** POST /api/v1/vehicle-sales/:id/approve — quản lý duyệt ưu đãi vượt ngưỡng (trên điện thoại). */
  @Post(':id/approve')
  @Can('approve.manager')
  approve(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string) {
    return approveVehicleSale(this.db, { saleId: id, branchId: req.branchId, userId: req.user.id, actor: req.user.username });
  }

  /** POST /api/v1/vehicle-sales/:id/deliver (Idempotency-Key) — bàn giao: checklist, ảnh, chữ ký → xuất kho xe. */
  @Post(':id/deliver')
  @Can('sales.manage')
  async deliver(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const { approvalId, ...handover } = parseBody(handoverDto, body);
    return deliverVehicleSale(this.db, this.engine, { key: idempotencyKey(req.headers), saleId: id, branchId: req.branchId, userId: req.user.id, actor: req.user.username, canApprove: await this.canApprove(req), approvalId, handover, now: new Date() });
  }

  /** POST /api/v1/vehicle-sales/:id/return-delivery (Idempotency-Key) — nhận lại xe đã giao (W10): đảo chứng từ BX, đơn về "đã ghép số khung". */
  @Post(':id/return-delivery')
  @Can('docs.cancel')
  returnDelivery(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const dto = parseBody(z.object({ reason: z.string().trim().min(3).max(300) }), body);
    return returnDelivery(this.db, this.engine, { key: idempotencyKey(req.headers), saleId: id, branchId: req.branchId, userId: req.user.id, actor: req.user.username, reason: dto.reason, now: new Date() });
  }

  /** POST /api/v1/vehicle-sales/:id/cancel (Idempotency-Key) — hủy đơn chưa giao, hoàn tiền hoặc giữ cọc. */
  @Post(':id/cancel')
  @Can('docs.cancel')
  cancel(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const dto = parseBody(cancelDto, body);
    return cancelVehicleSale(this.db, this.engine, { key: idempotencyKey(req.headers), saleId: id, branchId: req.branchId, userId: req.user.id, actor: req.user.username, reason: dto.reason, refund: dto.refund, refundBankRef: dto.refundBankRef, now: new Date() });
  }
}
