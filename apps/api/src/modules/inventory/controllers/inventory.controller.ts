import { Body, Controller, Get, Inject, Param, ParseUUIDPipe, Post, Put, Query, Req } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '@vin/db';
import { createWarehouseDto, countEntryDto, createCountDto, createTransferDto, decideCountDto, hasPermission, stockIssueDto } from '@vin/shared';
import { Can } from '../../../common/can.decorator.js';
import { DomainError } from '../../../common/domain-error.js';
import { idempotencyKey } from '../../../common/idempotency.js';
import { parseBody } from '../../../common/parse-body.js';
import { DB } from '../../../db.provider.js';
import { companyOf } from '../../catalog/index.js';
import { POSTING_ENGINE, type PostingEngine } from '../../ledger/index.js';
import { audit, AuthService, type CurrentUser } from '../../platform/index.js';
import { countDetail, countsDue, decideCount, listCounts, openCount, recordCount, submitCount } from '../services/count.service.js';
import { companyWarehouses, createWarehouseAll, itemCard, itemStockAll, warehouseTypes, serialCard, stockCard, warehouseOf, warehouseStock } from '../services/stock.service.js';
import { branchStock, branchUsers, cancelDraft, completeDraft, createTransfer, listTransfers, receiveTransfer, searchTransfers, tidyWarehouses, transferDetail, updateDraft } from '../services/transfer.service.js';
import { createStockIssue, listStockIssues } from '../services/stock-issue.service.js';

type Req = { user: CurrentUser; branchId: string; headers: Record<string, string | string[] | undefined> };
const receiveDto = z.object({ serials: z.array(z.string().trim().min(3).max(40)).max(500).default([]), partial: z.object({ reason: z.string().trim().max(300) }).optional(),
  /** W23: số phụ tùng thực nhận theo mã (thiếu so với phiếu thì phải có lý do nhận thiếu). Không gửi = nhận đủ. */
  parts: z.record(z.string().trim().min(1).max(60), z.string().trim().regex(/^\d+(\.\d{1,3})?$/)).optional(),
});

/** Kho (T04): tồn, thẻ xe/pin, chuyển kho, kiểm kê. Ghi sổ qua bộ ghi sổ. */
@Controller('inventory')
export class InventoryController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(POSTING_ENGINE) private readonly engine: PostingEngine,
    @Inject(AuthService) private readonly auth: AuthService,
  ) {}

  private async canSeeCost(req: Req) {
    const bs = await this.auth.branchesOf(req.user.id);
    const b = bs.find((x) => x.branchId === req.branchId);
    return !!b && hasPermission(b.permissions, 'cost.view');
  }

  /** GET /api/v1/inventory/warehouses — kho cả công ty (kho chi nhánh đang chọn trước), kèm kệ. */
  @Get('warehouses')
  @Can('stock.view')
  async warehouses(@Req() req: Req) {
    return companyWarehouses(this.db, await companyOf(this.db, req.branchId), req.branchId);
  }

  /** GET /api/v1/inventory/warehouse-types — W35: danh sách kho chung mọi chi nhánh (Kho phụ tùng, Kho xe, Kho quà tặng…). */
  @Get('warehouse-types')
  @Can('stock.view')
  async warehouseTypes(@Req() req: Req) {
    return warehouseTypes(this.db, await companyOf(this.db, req.branchId));
  }

  /** POST /api/v1/inventory/warehouses { name, kind } — W35: thêm kho ở mọi chi nhánh cùng lúc (chủ). */
  @Post('warehouses')
  @Can('org.manage')
  async addWarehouse(@Req() req: Req, @Body() body: unknown) {
    const dto = parseBody(createWarehouseDto, body);
    const companyId = await companyOf(this.db, req.branchId);
    return this.db.transaction(async (tx) => {
      const r = await createWarehouseAll(tx, companyId, dto);
      await audit(tx, { actor: req.user.username, action: 'create', entity: 'warehouses', entityId: dto.name, after: dto });
      return r;
    });
  }

  /** GET /api/v1/inventory/counts?status= — phiên kiểm kê của chi nhánh. */
  @Get('counts')
  @Can('stock.count')
  counts(@Req() req: Req, @Query('status') status?: string) {
    return listCounts(this.db, req.branchId, status);
  }

  /** GET /api/v1/inventory/stock?warehouseId=&q= — tồn theo mã, kèm số khung/serial; giá trị chỉ khi có quyền xem giá vốn. */
  @Get('stock')
  @Can('stock.view')
  async stock(@Req() req: Req, @Query('warehouseId', ParseUUIDPipe) warehouseId: string, @Query('q') q?: string) {
    const wh = await warehouseOf(this.db, warehouseId);
    if (wh.companyId !== (await companyOf(this.db, req.branchId))) throw new DomainError('WAREHOUSE_UNKNOWN', 'Không tìm thấy kho.', 404);
    return warehouseStock(this.db, warehouseId, { text: q, withValue: await this.canSeeCost(req) });
  }

  /** GET /api/v1/inventory/stock-card?warehouseId=&productCode= — W26: thẻ kho một mã hàng. */
  @Get('stock-card')
  @Can('stock.view')
  async stockCard(@Req() req: Req, @Query('warehouseId', ParseUUIDPipe) warehouseId: string, @Query('productCode') productCode: string) {
    const wh = await warehouseOf(this.db, warehouseId);
    if (wh.companyId !== (await companyOf(this.db, req.branchId))) throw new DomainError('WAREHOUSE_UNKNOWN', 'Không tìm thấy kho.', 404);
    return stockCard(this.db, warehouseId, String(productCode ?? '').trim());
  }

  /** GET /api/v1/inventory/item-card?productCode=&warehouse= — W36: thẻ kho một mã ở chi nhánh đang chọn (mọi kho), mới nhất trước. */
  @Get('item-card')
  @Can('stock.view')
  async itemCard(@Req() req: Req, @Query('productCode') productCode: string, @Query('warehouse') warehouse?: string, @Query('limit') limit?: string) {
    const code = String(productCode ?? '').trim();
    if (!code) throw new DomainError('VALIDATION_FAILED', 'Thiếu mã hàng.');
    return itemCard(this.db, req.branchId, code, { warehouse: warehouse?.trim() || undefined, withValue: await this.canSeeCost(req), limit: Number(limit) || undefined });
  }

  /** GET /api/v1/inventory/item-stock?productCode= — W36: tồn một mã ở mọi chi nhánh, từng kho. */
  @Get('item-stock')
  @Can('stock.view')
  async itemStock(@Req() req: Req, @Query('productCode') productCode: string) {
    const code = String(productCode ?? '').trim();
    if (!code) throw new DomainError('VALIDATION_FAILED', 'Thiếu mã hàng.');
    return itemStockAll(this.db, await companyOf(this.db, req.branchId), code);
  }

  /** GET /api/v1/inventory/serials/:serial — thẻ xe/pin: thông tin DMS, đang ở kho nào, lịch sử. */
  @Get('serials/:serial')
  @Can('stock.view')
  async serial(@Req() req: Req, @Param('serial') serial: string) {
    return serialCard(this.db, await companyOf(this.db, req.branchId), serial.trim().toUpperCase());
  }

  /** GET /api/v1/inventory/transfers?status= */
  @Get('transfers')
  @Can('stock.view')
  transfers(@Req() req: Req, @Query('status') status?: string) {
    return listTransfers(this.db, req.branchId, status === 'in_transit' || status === 'received' ? status : undefined);
  }

  /** Chi nhánh tài khoản được xem kho (lọc Chuyển đi / Nhận về). */
  private async stockBranches(req: Req) {
    return (await this.auth.branchesOf(req.user.id)).filter((b) => hasPermission(b.permissions, 'stock.view')).map((b) => b.branchId);
  }

  /** GET /api/v1/inventory/transfers/search — W30: trang Chuyển hàng (lọc như KiotViet). */
  @Get('transfers/search')
  @Can('stock.view')
  async searchTransfers(@Req() req: Req, @Query() q: Record<string, string | undefined>) {
    const mine = await this.stockBranches(req);
    const list = (s?: string) => (s ?? '').split(',').filter((x) => mine.includes(x));
    const day = (s?: string) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : undefined);
    const st = ['draft', 'in_transit', 'received', 'cancelled'] as const;
    return searchTransfers(this.db, {
      branchIds: mine,
      fromBranches: list(q.fromBranches),
      toBranches: list(q.toBranches),
      statuses: (q.statuses ?? '').split(',').filter((x): x is (typeof st)[number] => (st as readonly string[]).includes(x)),
      dateField: q.dateField === 'receive' ? 'receive' : 'ship',
      from: day(q.from),
      to: day(q.to),
      match: q.match === 'ok' || q.match === 'mismatch' ? q.match : undefined,
      q: q.q?.slice(0, 100),
      product: q.product?.slice(0, 100),
      limit: q.limit ? Number(q.limit) || 500 : 500,
    });
  }

  /** GET /api/v1/inventory/transfers/stock?branchId=&kind=&codes= — W30: tồn ở kho cùng loại của chi nhánh nhận. */
  @Get('transfers/stock')
  @Can('stock.transfer')
  async transferStock(@Req() req: Req, @Query('branchId') branchId?: string, @Query('kind') kind?: string, @Query('codes') codes?: string) {
    const id = branchId && /^[0-9a-f-]{36}$/i.test(branchId) ? branchId : req.branchId;
    const ok = await this.db.execute(sql`select 1 from branches a join branches b on b.company_id = a.company_id where a.id = ${req.branchId}::uuid and b.id = ${id}::uuid`);
    if (!ok.rows.length) throw new DomainError('BRANCH_UNKNOWN', 'Không thấy chi nhánh.', 404);
    const k = kind === 'showroom' || kind === 'gift' ? kind : 'main';
    return branchStock(this.db, id, k, (codes ?? '').split(',').map((c) => c.trim()).filter(Boolean).slice(0, 300));
  }

  /** GET /api/v1/inventory/transfers/:id — W30: chi tiết phiếu chuyển. */
  @Get('transfers/:id')
  @Can('stock.view')
  async transfer(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string) {
    return transferDetail(this.db, id, await this.stockBranches(req));
  }

  /** PUT /api/v1/inventory/transfers/:id — W30: sửa phiếu tạm. */
  @Put('transfers/:id')
  @Can('stock.transfer')
  async editDraft(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return updateDraft(this.db, { id, branchId: req.branchId, dto: await this.crossBranch(req, parseBody(createTransferDto, body)), actor: req.user.username });
  }

  /** POST /api/v1/inventory/transfers/:id/complete (Idempotency-Key) — W30: phiếu tạm → Hoàn thành (xuất kho). */
  @Post('transfers/:id/complete')
  @Can('stock.transfer')
  async complete(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    // W40 (Gemini vòng 8): hoàn thành phiếu tạm cũng chặn chuyển trong cùng chi nhánh (như lập / sửa phiếu).
    const dto = await this.crossBranch(req, parseBody(createTransferDto, body));
    return completeDraft(this.db, this.engine, { id, key: idempotencyKey(req.headers), branchId: req.branchId, dto, userId: req.user.id, actor: req.user.username, now: new Date() });
  }

  /** POST /api/v1/inventory/transfers/:id/cancel — W30: hủy phiếu tạm. */
  @Post('transfers/:id/cancel')
  @Can('stock.transfer')
  cancel(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string) {
    return cancelDraft(this.db, { id, branchId: req.branchId, actor: req.user.username });
  }

  /** POST /api/v1/inventory/transfers (Idempotency-Key) — tạo phiếu chuyển và xuất kho. */
  @Post('transfers')
  @Can('stock.transfer')
  async createTransfer(@Req() req: Req, @Body() body: unknown) {
    const dto = await this.crossBranch(req, parseBody(createTransferDto, body));
    return createTransfer(this.db, this.engine, { id: idempotencyKey(req.headers), branchId: req.branchId, dto, userId: req.user.id, actor: req.user.username, now: new Date() });
  }

  /**
   * W31 (anh dặn): chỉ chuyển giữa các chi nhánh. Hàng ở kho nào thì nằm ở kho đó: không chuyển kho trong cùng chi nhánh.
   * (Xếp kho tự động khi nhập nhầm kho vẫn dùng nút "Xếp lại kho" ở Thẻ kho.)
   */
  private async crossBranch<T extends { toBranchId?: string; toWarehouseId?: string; fromWarehouseId: string }>(req: Req, dto: T): Promise<T> {
    const from = await warehouseOf(this.db, dto.fromWarehouseId);
    const toBranch = dto.toBranchId ?? (dto.toWarehouseId ? (await warehouseOf(this.db, dto.toWarehouseId)).branchId : undefined);
    if (toBranch && toBranch === from.branchId) throw new DomainError('TRANSFER_SAME_BRANCH', 'Chỉ chuyển hàng sang chi nhánh khác. Hàng ở kho nào trong chi nhánh thì giữ ở kho đó.');
    return dto;
  }

  /** GET /api/v1/inventory/branch-users?branchId= — W28: tài khoản ở chi nhánh nhận (chọn người nhận). */
  @Get('branch-users')
  @Can('stock.transfer')
  async branchUsers(@Req() req: Req, @Query('branchId') branchId?: string) {
    const id = branchId && /^[0-9a-f-]{36}$/i.test(branchId) ? branchId : req.branchId;
    const ok = await this.db.execute(sql`select 1 from branches a join branches b on b.company_id = a.company_id where a.id = ${req.branchId}::uuid and b.id = ${id}::uuid`);
    if (!ok.rows.length) throw new DomainError('BRANCH_UNKNOWN', 'Không thấy chi nhánh.', 404);
    return branchUsers(this.db, id);
  }

  /** GET /api/v1/inventory/issues?kind=internal|scrap&q= — W28: phiếu xuất dùng nội bộ / xuất hủy. */
  @Get('issues')
  @Can('stock.view')
  issues(@Req() req: Req, @Query('kind') kind?: string, @Query('q') q?: string) {
    return listStockIssues(this.db, req.branchId, kind === 'scrap' ? 'scrap' : 'internal', q);
  }

  /** POST /api/v1/inventory/issues (Idempotency-Key) — W28: tạo phiếu xuất dùng nội bộ / xuất hủy, trừ kho ngay. */
  @Post('issues')
  @Can('stock.transfer')
  async createIssue(@Req() req: Req, @Body() body: unknown) {
    const bs = await this.auth.branchesOf(req.user.id);
    const b = bs.find((x) => x.branchId === req.branchId);
    const canScrap = !!b && hasPermission(b.permissions, 'approve.manager');
    return createStockIssue(this.db, this.engine, { id: idempotencyKey(req.headers), branchId: req.branchId, dto: parseBody(stockIssueDto, body), canScrap, userId: req.user.id, actor: req.user.username, now: new Date() });
  }

  /** POST /api/v1/inventory/tidy (Idempotency-Key) — W26: xếp xe về Kho xe, quà về Kho quà tặng (phiếu chuyển). */
  @Post('tidy')
  @Can('stock.transfer')
  tidy(@Req() req: Req) {
    return tidyWarehouses(this.db, this.engine, { key: idempotencyKey(req.headers), branchId: req.branchId, userId: req.user.id, actor: req.user.username, now: new Date() });
  }

  /** POST /api/v1/inventory/transfers/:id/receive (Idempotency-Key) — bên nhận quét nhận. */
  @Post('transfers/:id/receive')
  @Can('stock.transfer')
  receive(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parseBody(receiveDto, body ?? {});
    return receiveTransfer(this.db, this.engine, { transferId: id, key: idempotencyKey(req.headers), branchId: req.branchId, scanned: b.serials, partial: b.partial, parts: b.parts, userId: req.user.id, actor: req.user.username, now: new Date() });
  }

  /** GET /api/v1/inventory/counts/due?warehouseId= — hôm nay đếm kệ nào, mã nào. */
  @Get('counts/due')
  @Can('stock.count')
  due(@Req() req: Req, @Query('warehouseId', ParseUUIDPipe) warehouseId: string) {
    return countsDue(this.db, req.branchId, warehouseId, new Date());
  }

  /** POST /api/v1/inventory/counts (Idempotency-Key) — mở phiên kiểm kê. */
  @Post('counts')
  @Can('stock.count')
  open(@Req() req: Req, @Body() body: unknown) {
    return openCount(this.db, { id: idempotencyKey(req.headers), branchId: req.branchId, dto: parseBody(createCountDto, body), userId: req.user.id, now: new Date() });
  }

  @Get('counts/:id')
  @Can('stock.count')
  detail(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string) {
    return countDetail(this.db, id, req.branchId);
  }

  /** PUT /api/v1/inventory/counts/:id/entries — ghi số đếm / danh sách xe đã quét. */
  @Put('counts/:id/entries')
  @Can('stock.count')
  record(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return recordCount(this.db, { id, branchId: req.branchId, entry: parseBody(countEntryDto, body) });
  }

  /** POST /api/v1/inventory/counts/:id/submit — gửi; lệch thì chờ quản lý duyệt. */
  @Post('counts/:id/submit')
  @Can('stock.count')
  submit(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: { blank?: unknown }) {
    const blank = body?.blank === 'zero' || body?.blank === 'skip' ? body.blank : undefined;
    return submitCount(this.db, { id, branchId: req.branchId, now: new Date(), actor: req.user.username, blank });
  }

  /** POST /api/v1/inventory/counts/:id/decision — quản lý duyệt (ghi Điều chỉnh kho) hoặc không duyệt. */
  @Post('counts/:id/decision')
  @Can('approve.manager')
  decide(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parseBody(decideCountDto, body);
    return decideCount(this.db, this.engine, { id, branchId: req.branchId, approve: b.approve, note: b.note, userId: req.user.id, actor: req.user.username, now: new Date() });
  }
}
