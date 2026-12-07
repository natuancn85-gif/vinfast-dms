import { Body, Controller, Get, Inject, Param, ParseUUIDPipe, Patch, Post, Query, Req } from '@nestjs/common';
import type { Db } from '@vin/db';
import { bulkPriceDto, createItemDto, ITEM_KINDS, setPriceDto, updateItemDto, type ItemKind } from '@vin/shared';
import { Can } from '../../../common/can.decorator.js';
import { idempotencyKey } from '../../../common/idempotency.js';
import { parseBody } from '../../../common/parse-body.js';
import { DB } from '../../../db.provider.js';
import type { CurrentUser } from '../../platform/index.js';
import { bulkSetPrices, createItem, lookupItem, priceHistory, searchItems, setPrice, updateItem } from '../services/catalog.service.js';

type Req = { user: CurrentUser; branchId: string };

/** Danh mục hàng hóa, bảng giá (T03). Danh mục chung cả công ty; giá có thể riêng chi nhánh. */
@Controller('catalog/items')
export class CatalogController {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** GET /api/v1/catalog/items?q=&kind=&all=1&limit= — tìm theo mã, tên, mã vạch; kèm giá bán lẻ hiện tại. */
  @Get()
  @Can('docs.view')
  list(@Req() req: Req, @Query('q') q?: string, @Query('kind') kind?: string, @Query('all') all?: string, @Query('limit') limit?: string, @Query('gift') gift?: string, @Query('kinds') kinds?: string, @Query('onHand') onHand?: string, @Query('priceBookId') priceBookId?: string) {
    const k = ITEM_KINDS.includes(kind as ItemKind) ? (kind as ItemKind) : undefined;
    const ks = (kinds ?? '').split(',').filter((x): x is ItemKind => ITEM_KINDS.includes(x as ItemKind));
    return searchItems(this.db, req.branchId, {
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
  }

  /** GET /api/v1/catalog/items/lookup/:code — quét mã hàng hoặc mã vạch. */
  @Get('lookup/:code')
  @Can('docs.view')
  lookup(@Req() req: Req, @Param('code') code: string) {
    return lookupItem(this.db, req.branchId, code, new Date());
  }

  /** POST /api/v1/catalog/items/prices/bulk (Idempotency-Key) — dán bảng giá nhiều mã một lần; dòng nào lỗi thì không lưu dòng nào. */
  @Post('prices/bulk')
  @Can('price.manage')
  bulkPrices(@Req() req: Req & { headers: Record<string, string | string[] | undefined> }, @Body() body: unknown) {
    return bulkSetPrices(this.db, req.branchId, idempotencyKey(req.headers), parseBody(bulkPriceDto, body), { userId: req.user.id, actor: req.user.username }, new Date());
  }

  /** POST /api/v1/catalog/items — thêm mã tay (hàng ngoài, công việc xưởng...). */
  @Post()
  @Can('catalog.manage')
  create(@Req() req: Req, @Body() body: unknown) {
    return createItem(this.db, req.branchId, parseBody(createItemDto, body), req.user.username, req.user.id);
  }

  /** PATCH /api/v1/catalog/items/:id — sửa tên, đơn vị, mã vạch, thuế, ngừng bán. */
  @Patch(':id')
  @Can('catalog.manage')
  update(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return updateItem(this.db, req.branchId, id, parseBody(updateItemDto, body), req.user.username, new Date(), req.user.id);
  }

  /** GET /api/v1/catalog/items/:id/prices — lịch sử giá. */
  @Get(':id/prices')
  @Can('docs.view')
  prices(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string) {
    return priceHistory(this.db, req.branchId, id);
  }

  /** POST /api/v1/catalog/items/:id/prices — đặt giá mới (thêm dòng, không sửa giá cũ). */
  @Post(':id/prices')
  @Can('price.manage')
  async setPrice(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const r = await setPrice(this.db, req.branchId, id, parseBody(setPriceDto, body), { userId: req.user.id, actor: req.user.username }, new Date());
    return { id: r.id, price: r.price, effectiveFrom: r.effectiveFrom, branchOnly: r.branchId !== null };
  }
}
