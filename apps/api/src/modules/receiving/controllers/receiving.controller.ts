import { Body, Controller, Get, Inject, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common';
import type { Db } from '@vin/db';
import { cancelStockDocDto, receiveDoDto, receiveManualDto, receiveVehiclesDto, setStubCostDto } from '@vin/shared';
import { Can } from '../../../common/can.decorator.js';
import { idempotencyKey } from '../../../common/idempotency.js';
import { parseBody } from '../../../common/parse-body.js';
import { DB } from '../../../db.provider.js';
import { POSTING_ENGINE, type PostingEngine } from '../../ledger/index.js';
import type { CurrentUser } from '../../platform/index.js';
import { cancelReceipt, listReceipts, pendingDos, receiveDo, receiveManual, receiveVehicles, scanVehicle, setStubCost } from '../services/receiving.service.js';

type Req = { user: CurrentUser; branchId: string; headers: Record<string, string | string[] | undefined> };

/** Nhận hàng (T05): quét xe, nhận DO phụ tùng một chạm, nhập hàng ngoài. */
@Controller('receiving')
export class ReceivingController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(POSTING_ENGINE) private readonly engine: PostingEngine,
  ) {}

  /** GET /api/v1/receiving/vehicles/:vin — quét số khung: xe thuộc DO nào, số máy, pin. */
  @Get('vehicles/:vin')
  @Can('receipt.create')
  scan(@Req() req: Req, @Param('vin') vin: string) {
    return scanVehicle(this.db, req.branchId, vin);
  }

  /** POST /api/v1/receiving/vehicles (Idempotency-Key) — Nhận các xe vừa quét. */
  @Post('vehicles')
  @Can('receipt.create')
  vehicles(@Req() req: Req, @Body() body: unknown) {
    const b = parseBody(receiveVehiclesDto, body);
    return receiveVehicles(this.db, this.engine, { id: idempotencyKey(req.headers), branchId: req.branchId, warehouseId: b.warehouseId, vehicles: b.vehicles, userId: req.user.id, actor: req.user.username, now: new Date() });
  }

  /** GET /api/v1/receiving/receipts — W31: danh sách phiếu nhập hàng (mới trước). */
  @Get('receipts')
  @Can('receipt.view')
  receipts(@Req() req: Req) {
    return listReceipts(this.db, req.branchId);
  }

  /** POST /api/v1/receiving/receipts/:id/cancel (Idempotency-Key) — W45: hủy phiếu nhập (đảo chứng từ GRN). */
  @Post('receipts/:id/cancel')
  @Can('receipt.cancel')
  cancel(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parseBody(cancelStockDocDto, body);
    return cancelReceipt(this.db, this.engine, { key: idempotencyKey(req.headers), receiptId: id, branchId: req.branchId, reason: b.reason, userId: req.user.id, actor: req.user.username, now: new Date() });
  }

  /** POST /api/v1/receiving/lines/:id/cost (Idempotency-Key) — W52: gõ giá nhập cho xe đang "nhận tạm" (không chờ file DO). */
  @Post('lines/:id/cost')
  @Can('receipt.create')
  setCost(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parseBody(setStubCostDto, body);
    return setStubCost(this.db, this.engine, { key: idempotencyKey(req.headers), lineId: id, branchId: req.branchId, unitCost: b.unitCost, userId: req.user.id, actor: req.user.username, now: new Date() });
  }

  /** GET /api/v1/receiving/dos — đơn giao hàng phụ tùng, pin, phụ kiện đang về. */
  @Get('dos')
  @Can('receipt.view')
  dos(@Req() req: Req) {
    return pendingDos(this.db, req.branchId);
  }

  /** POST /api/v1/receiving/dos/:doNo (Idempotency-Key) — Nhận đủ, hoặc chỉ gửi dòng lệch. */
  @Post('dos/:doNo')
  @Can('receipt.create')
  receiveDo(@Req() req: Req, @Param('doNo') doNo: string, @Body() body: unknown) {
    const b = parseBody(receiveDoDto, body ?? {});
    return receiveDo(this.db, this.engine, { id: idempotencyKey(req.headers), branchId: req.branchId, dmsDoNo: doNo.trim(), warehouseId: b.warehouseId, edits: b.edits, userId: req.user.id, actor: req.user.username, now: new Date() });
  }

  /** POST /api/v1/receiving/manual (Idempotency-Key) — nhập hàng ngoài VinFast. */
  @Post('manual')
  @Can('receipt.create')
  manual(@Req() req: Req, @Body() body: unknown) {
    const b = parseBody(receiveManualDto, body);
    return receiveManual(this.db, this.engine, { id: idempotencyKey(req.headers), branchId: req.branchId, warehouseId: b.warehouseId, supplier: b.supplier, supplierId: b.supplierId, lines: b.lines, note: b.note, userId: req.user.id, actor: req.user.username, now: new Date() });
  }
}
