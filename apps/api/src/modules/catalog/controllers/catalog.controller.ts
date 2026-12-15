import { Body, Controller, Get, Inject, Param, ParseUUIDPipe, Patch, Post, Query, Req } from '@nestjs/common';
import type { Db } from '@vin/db';
import { BRANCH_MEMBER, bulkPriceDto, createItemDto, ITEM_KINDS, itemUnitsDto, setPriceDto, updateItemDto, type ItemKind } from '@vin/shared';
import { Can } from '../../../common/can.decorator.js';
import { idempotencyKey } from '../../../common/idempotency.js';
import { parseBody } from '../../../common/parse-body.js';
import { DB } from '../../../db.provider.js';
import { AuthService, type CurrentUser } from '../../platform/index.js';
import { setItemUnits } from '../services/units.service.js';
import { bulkSetPrices, createItem, lookupItem, priceHistory, searchItems, setPrice, updateItem } from '../services/catalog.service.js';

type Req = { user: CurrentUser; branchId: string };

/** Danh mục hàng hóa, bảng giá (T03). Danh mục chung cả công ty; giá có thể riêng chi nhánh. */
@Controller('catalog/items')
export class CatalogController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(AuthService) private readonly auth: AuthService,
  ) {}

  /** GET /api/v1/catalog/items?q=&kind=&all=1&limit= — tìm theo mã, tên, mã vạch; kèm giá bán lẻ hiện tại. */
  // eslint-disable-next-line max-params -- nợ kỹ thuật W51 (docs/no-ky-thuat.md)
  @Get()
  @Can(BRANCH_MEMBER)
  async list(@Req() req: Req, @Query('q') q?: string, @Query('kind') kind?: string, @Query('all') all?: string, @Query('limit') limit?: string, @Query('gift') gift?: string, @Query('kinds') kinds?: string, @Query('onHand') onHand?: string, @Query('priceBookId') priceBookId?: string) {
    const k = ITEM_KINDS.includes(kind as ItemKind) ? (kind as ItemKind) : undefined;
    const ks = (kinds ?? '').split(',').filter((x): x is ItemKind => ITEM_KINDS.includes(x as ItemKind));
    const out = await searchItems(this.db, req.branchId, {
      text: q,
      kind: k,
      kinds: ks,
      gift: gift === '1',
      includeInactive: all === '1',
      limit: limit ? Number(limit) || 50 : 50,
      now: new Date(),
      onHandIn: onHand === 'main' || onHand === 'gift' || onHand === 'sale' ? onHand : undefined,
      bookId: priceBookId && /^[0-9a-f-]{36}$/i.test(priceBookId) ? priceBookId : undefined,
    });
    // W42: không tick "Màn bán hàng: xem tồn kho" (hay tồn kho, lệnh sửa chữa) thì chỉ biết còn / hết hàng, không thấy số tồn.
    if (!onHand || (await this.auth.canAny(req.user.id, req.branchId, ['pos.view_stock', 'stock.view', 'ro.create', 'ro.update', 'ro.parts']))) return out;
    return out.map((it) => {
      const { onHand: n, ...x } = it as typeof it & { onHand?: string };
      return { ...x, inStock: Number(n ?? '0') > 0 };
    });
  }

  /** GET /api/v1/catalog/items/lookup/:code — quét mã hàng hoặc mã vạch. */
  @Get('lookup/:code')
  @Can(BRANCH_MEMBER)
  lookup(@Req() req: Req, @Param('code') code: string) {
    return lookupItem(this.db, req.branchId, code, new Date());
  }

  /** POST /api/v1/catalog/items/prices/bulk (Idempotency-Key) — dán bảng giá nhiều mã một lần; dòng nào lỗi thì không lưu dòng nào. */
  @Post('prices/bulk')
  @Can('pricebook.update')
  bulkPrices(@Req() req: Req & { headers: Record<string, string | string[] | undefined> }, @Body() body: unknown) {
    return bulkSetPrices(this.db, req.branchId, idempotencyKey(req.headers), parseBody(bulkPriceDto, body), { userId: req.user.id, actor: req.user.username }, new Date());
  }

  /** POST /api/v1/catalog/items — thêm mã tay (hàng ngoài, công việc xưởng...). */
  @Post()
  @Can('product.create')
  create(@Req() req: Req, @Body() body: unknown) {
    return createItem(this.db, req.branchId, parseBody(createItemDto, body), req.user.username, req.user.id);
  }

  /** PATCH /api/v1/catalog/items/:id — sửa tên, đơn vị, mã vạch, thuế, ngừng bán. */
  @Patch(':id')
  @Can('product.update')
  update(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return updateItem(this.db, req.branchId, id, parseBody(updateItemDto, body), req.user.username, new Date(), req.user.id);
  }

  /** POST /api/v1/catalog/items/:id/units — W51: đặt đơn vị quy đổi (hộp, thùng…) của mã hàng. */
  @Post(':id/units')
  @Can('product.update')
  units(@Req() req: { branchId: string; user: CurrentUser }, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return setItemUnits(this.db, { branchId: req.branchId, itemId: id, units: parseBody(itemUnitsDto, body).units, actor: req.user.username });
  }

  /** GET /api/v1/catalog/items/:id/prices — lịch sử giá. */
  @Get(':id/prices')
  @Can(BRANCH_MEMBER)
  async prices(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string) {
    const rows = await priceHistory(this.db, req.branchId, id);
    // Kiểm tra 13/12 (vòng 4, lỗi 1): giá nhập (giá bán buôn VinFast) chỉ cho người được tick "giá nhập" hoặc được đặt giá.
    if (await this.auth.canAny(req.user.id, req.branchId, ['product.purchase_price', 'pricebook.update'])) return rows;
    return rows.filter((r) => r.kind !== 'wholesale');
  }

  /** POST /api/v1/catalog/items/:id/prices — đặt giá mới (thêm dòng, không sửa giá cũ). */
  @Post(':id/prices')
  @Can('pricebook.update')
  async setPrice(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const r = await setPrice(this.db, req.branchId, id, parseBody(setPriceDto, body), { userId: req.user.id, actor: req.user.username }, new Date());
    return { id: r.id, price: r.price, effectiveFrom: r.effectiveFrom, branchOnly: r.branchId !== null };
  }
}
