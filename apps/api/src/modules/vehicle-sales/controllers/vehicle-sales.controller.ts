import { Body, Controller, Get, Inject, Param, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common';
import { z } from 'zod';
import type { Db } from '@vin/db';
import { createVehicleSaleDto, handoverDto, setInstallmentDto, hasPermission, money, vehicleAttachmentDto, vehiclePayDto, vnDay } from '@vin/shared';
import { DomainError } from '../../../common/domain-error.js';
import { Can } from '../../../common/can.decorator.js';
import { idempotencyKey } from '../../../common/idempotency.js';
import { parseBody } from '../../../common/parse-body.js';
import { DB } from '../../../db.provider.js';
import { POSTING_ENGINE, type PostingEngine } from '../../ledger/index.js';
import { assertSaleFields, AuthService, type CurrentUser } from '../../platform/index.js';
import { attachToSale, sellableVehicles, sellableVehiclesAcross, vfProgramsFor, vinCandidates, approveVehicleSale, cancelVehicleSale, createVehicleSale, deliverVehicleSale, dmsCopy, getVehicleSale, listVehicleSales, matchVin, payVehicleSale, returnDelivery, setInstallment } from '../services/vehicle-sale.service.js';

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
  @Can('vehicle_sale.create')
  async create(@Req() req: Req, @Body() body: unknown) {
    const dto = parseBody(createVehicleSaleDto, body);
    const perms = await this.auth.permsAt(req.user.id, req.branchId);
    assertSaleFields(perms, { userId: req.user.id, priceBookId: dto.priceBookId, discounts: [dto.discount, ...dto.extras.map((x) => x.discount)], sellerId: dto.sellerId });
    // W42: tạo đơn kèm tiền cọc = thu tiền → cần ô "Bán xe: thu cọc, thu tiền".
    if (dto.payments.some((x) => money(x.amount).gt(0)) && !hasPermission(perms, 'vehicle_sale.collect'))
      throw new DomainError('FORBIDDEN', 'Vai trò của bạn không được thu cọc / thu tiền đơn xe (ô «Bán xe: thu cọc, thu tiền»).', 403);
    return createVehicleSale(this.db, this.engine, { id: idempotencyKey(req.headers), branchId: req.branchId, userId: req.user.id, actor: req.user.username, canApprove: await this.canApprove(req), dto, now: new Date() });
  }

  /** W41 + kiểm tra 13/12 (vòng 1, lỗi 5): tắt cờ "xem giao dịch nhân viên khác" → chỉ đơn của mình. */
  private async mineOnly(req: Req) {
    return (await this.auth.dataScope(req.user.id, req.branchId)).othersTrans ? undefined : req.user.id;
  }

  @Get()
  @Can('vehicle_sale.view')
  async list(@Req() req: Req, @Query('status') status?: string) {
    return listVehicleSales(this.db, req.branchId, { status: status && STATUSES.has(status) ? status : undefined, now: new Date(), mineOnly: await this.mineOnly(req) });
  }

  /** GET /api/v1/vehicle-sales/stock?productCode= — W25: xe còn trong kho chi nhánh, chưa ghép đơn (lọc theo dòng xe + màu ở màn bán). */
  @Get('stock')
  @Can('vehicle_sale.view')
  stock(@Req() req: Req, @Query('productCode') productCode?: string) {
    return sellableVehicles(this.db, req.branchId, productCode?.trim() || undefined);
  }

  /** GET /api/v1/vehicle-sales/stock-branches?branch=all|<id chi nhánh> — W46: màn Tìm xe xem xe ở các chi nhánh cùng cửa hàng. */
  @Get('stock-branches')
  @Can('vehicle_sale.view')
  stockBranches(@Req() req: Req, @Query('branch') branch = 'all') {
    const which = branch === 'all' ? 'all' : z.string().uuid().safeParse(branch).success ? branch : null;
    if (!which) throw new DomainError('BAD_BRANCH', 'Chi nhánh không hợp lệ.');
    return sellableVehiclesAcross(this.db, req.branchId, which);
  }

  /** GET /api/v1/vehicle-sales/vf-programs?productCode=&date= — W25: chương trình giảm giá VinFast áp được cho mã xe vào ngày lấy giá. */
  @Get('vf-programs')
  @Can('vehicle_sale.view')
  vfPrograms(@Req() req: Req, @Query('productCode') productCode = '', @Query('date') date?: string) {
    const day = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : vnDay(new Date());
    return vfProgramsFor(this.db, req.branchId, productCode.trim(), day);
  }

  @Get(':id')
  @Can('vehicle_sale.view')
  async one(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string) {
    return getVehicleSale(this.db, req.branchId, id, await this.mineOnly(req));
  }

  /** GET /api/v1/vehicle-sales/:id/dms-copy — bảng chép sang form Tạo mới Đơn hàng XMĐ & Pin. */
  @Get(':id/dms-copy')
  @Can('vehicle_sale.view')
  async copy(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string) {
    // QA 14/12 vòng 2 (lỗi 1): bảng chép DMS có SĐT, CCCD, ngày sinh, địa chỉ khách: theo cờ "xem giao dịch người khác" như xem đơn
    // (như lệnh sửa chữa `assertRoVisible`). Trước: tắt cờ vẫn đọc được khách của mọi đơn nếu biết mã đơn.
    const mineOnly = await this.mineOnly(req);
    if (mineOnly) await getVehicleSale(this.db, req.branchId, id, mineOnly);
    return dmsCopy(this.db, req.branchId, id);
  }

  /** POST /api/v1/vehicle-sales/:id/payments (Idempotency-Key) — thu thêm cọc / tiền xe. */
  @Post(':id/payments')
  @Can('vehicle_sale.collect')
  pay(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return payVehicleSale(this.db, this.engine, { key: idempotencyKey(req.headers), saleId: id, branchId: req.branchId, userId: req.user.id, rows: parseBody(payDto, body).payments, now: new Date() });
  }

  /** GET /api/v1/vehicle-sales/:id/vin-candidates — W24: xe đúng mã trong kho để chọn (số khung, số máy, kho). */
  @Get(':id/vin-candidates')
  @Can('vehicle_sale.update')
  candidates(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string) {
    return vinCandidates(this.db, req.branchId, id);
  }

  /** POST /api/v1/vehicle-sales/:id/attachments {ref, name} — W24: gắn tài liệu chương trình VinFast. */
  @Post(':id/attachments')
  @Can('vehicle_sale.update')
  attach(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return attachToSale(this.db, { saleId: id, branchId: req.branchId, actor: req.user.username, file: parseBody(vehicleAttachmentDto, body) });
  }

  /** POST /api/v1/vehicle-sales/:id/vin — ghép số khung (quét). */
  @Post(':id/vin')
  @Can('vehicle_sale.update')
  vin(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return matchVin(this.db, { saleId: id, branchId: req.branchId, vin: parseBody(vinDto, body).vin, actor: req.user.username, now: new Date() });
  }

  /** POST /api/v1/vehicle-sales/:id/installment {installment: {...} | null} — W47: đổi trả thẳng / trả góp trên đơn chưa giao. */
  @Post(':id/installment')
  @Can('vehicle_sale.update')
  installment(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return setInstallment(this.db, { saleId: id, branchId: req.branchId, actor: req.user.username, installment: parseBody(setInstallmentDto, body).installment, now: new Date() });
  }

  /** POST /api/v1/vehicle-sales/:id/approve — quản lý duyệt ưu đãi vượt ngưỡng (trên điện thoại). */
  @Post(':id/approve')
  @Can('approve.manager')
  approve(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string) {
    return approveVehicleSale(this.db, { saleId: id, branchId: req.branchId, userId: req.user.id, actor: req.user.username });
  }

  /** POST /api/v1/vehicle-sales/:id/deliver (Idempotency-Key) — bàn giao: checklist, ảnh, chữ ký → xuất kho xe. */
  @Post(':id/deliver')
  @Can('vehicle_sale.deliver')
  async deliver(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const { approvalId, ...handover } = parseBody(handoverDto, body);
    return deliverVehicleSale(this.db, this.engine, { key: idempotencyKey(req.headers), saleId: id, branchId: req.branchId, userId: req.user.id, actor: req.user.username, canApprove: await this.canApprove(req), approvalId, handover, now: new Date() });
  }

  /** POST /api/v1/vehicle-sales/:id/return-delivery (Idempotency-Key) — nhận lại xe đã giao (W10): đảo chứng từ BX, đơn về "đã ghép số khung". */
  @Post(':id/return-delivery')
  @Can('vehicle_sale.cancel')
  returnDelivery(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const dto = parseBody(z.object({ reason: z.string().trim().min(3).max(300) }), body);
    return returnDelivery(this.db, this.engine, { key: idempotencyKey(req.headers), saleId: id, branchId: req.branchId, userId: req.user.id, actor: req.user.username, reason: dto.reason, now: new Date() });
  }

  /** POST /api/v1/vehicle-sales/:id/cancel (Idempotency-Key) — hủy đơn chưa giao, hoàn tiền hoặc giữ cọc. */
  @Post(':id/cancel')
  @Can('vehicle_sale.cancel')
  cancel(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const dto = parseBody(cancelDto, body);
    return cancelVehicleSale(this.db, this.engine, { key: idempotencyKey(req.headers), saleId: id, branchId: req.branchId, userId: req.user.id, actor: req.user.username, reason: dto.reason, refund: dto.refund, refundBankRef: dto.refundBankRef, now: new Date() });
  }
}
