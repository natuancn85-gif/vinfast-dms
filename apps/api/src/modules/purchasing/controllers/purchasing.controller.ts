import { Body, Controller, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, Req, Res, StreamableFile } from '@nestjs/common';
import { z } from 'zod';
import type { Db } from '@vin/db';
import { createPurchaseDto } from '@vin/shared';
import { Can } from '../../../common/can.decorator.js';
import { idempotencyKey } from '../../../common/idempotency.js';
import { parseBody } from '../../../common/parse-body.js';
import { DB } from '../../../db.provider.js';
import type { CurrentUser } from '../../platform/index.js';
import { cancelOrder, createOrder, exportOrderFile, linkOrder, listOrders, poCandidates, suggestions, vehicleSuggestions } from '../services/purchasing.service.js';

type Req = { user: CurrentUser; branchId: string; headers: Record<string, string | string[] | undefined> };
const cancelDto = z.object({ reason: z.string().trim().min(1).max(300) });

/** Đặt hàng (T06). */
@Controller('purchasing')
export class PurchasingController {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** GET /api/v1/purchasing/suggestions — Gợi ý đặt phụ tùng (số DMS + số PM tính từ tồn thật). */
  @Get('suggestions')
  @Can('purchase_order.view')
  suggestions(@Req() req: Req) {
    return suggestions(this.db, req.branchId);
  }

  /** GET /api/v1/purchasing/vehicle-suggestions — báo cáo Gợi ý đặt xe. */
  @Get('vehicle-suggestions')
  @Can('purchase_order.view')
  vehicles(@Req() req: Req) {
    return vehicleSuggestions(this.db, req.branchId, new Date());
  }

  @Get('orders')
  @Can('purchase_order.view')
  list(@Req() req: Req) {
    return listOrders(this.db, req.branchId, new Date());
  }

  /** POST /api/v1/purchasing/orders (Idempotency-Key) — lập phiếu đặt phụ tùng. */
  @Post('orders')
  @Can('purchase_order.create')
  create(@Req() req: Req, @Body() body: unknown) {
    return createOrder(this.db, { id: idempotencyKey(req.headers), branchId: req.branchId, dto: parseBody(createPurchaseDto, body), userId: req.user.id, actor: req.user.username });
  }

  /** POST /api/v1/purchasing/orders/:id/file — Tạo file đặt (Excel nhập vào DMS). W17: POST vì lần đầu đổi phiếu sang "chờ ghép PO". */
  @Post('orders/:id/file')
  @HttpCode(200)
  @Can('purchase_order.export')
  async file(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Res({ passthrough: true }) res: { setHeader: (k: string, v: string) => void }) {
    const f = await exportOrderFile(this.db, { id, branchId: req.branchId, actor: req.user.username, now: new Date() });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${f.fileName}"`);
    return new StreamableFile(f.buffer);
  }

  /** GET /purchasing/orders/:id/po-candidates — W22: PO chưa ghép trong file POSO (chọn để ghép tay). */
  @Get('orders/:id/po-candidates')
  @Can('purchase_order.update')
  candidates(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string) {
    return poCandidates(this.db, req.branchId, id);
  }

  /** POST /purchasing/orders/:id/link {dmsPoNo} — W22: ghép tay với PO chọn từ file POSO (không gõ mã). */
  @Post('orders/:id/link')
  @Can('purchase_order.update')
  link(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const { dmsPoNo } = parseBody(z.object({ dmsPoNo: z.string().trim().min(3).max(40) }), body);
    return linkOrder(this.db, { id, branchId: req.branchId, dmsPoNo, actor: req.user.username, now: new Date() });
  }

  @Post('orders/:id/cancel')
  @Can('purchase_order.cancel')
  cancel(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return cancelOrder(this.db, { id, branchId: req.branchId, reason: parseBody(cancelDto, body).reason, actor: req.user.username, now: new Date() });
  }
}
