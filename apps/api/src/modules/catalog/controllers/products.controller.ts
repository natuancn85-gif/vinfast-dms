import { Body, Controller, Get, Inject, Param, ParseUUIDPipe, Patch, Post, Query, Req } from '@nestjs/common';
import { z } from 'zod';
import type { Db } from '@vin/db';
import { ITEM_KINDS, priceBookDto, priceBookPricesDto, type ItemKind } from '@vin/shared';
import { Can } from '../../../common/can.decorator.js';
import { parseBody } from '../../../common/parse-body.js';
import { DB } from '../../../db.provider.js';
import type { CurrentUser } from '../../platform/index.js';
import { createGroup, listGroups, listProducts, productFilters, type ProductQuery } from '../services/products.service.js';
import { createPriceBook, listPriceBooks, setBookPrices, updatePriceBook } from '../services/price-books.service.js';

type Req = { user: CurrentUser; branchId: string };
const uuidRe = /^[0-9a-f-]{36}$/i;
const ymd = (s?: string) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : undefined);

/** W28: trang Hàng hóa (mọi kho của chi nhánh, lọc như KiotViet) và nhóm hàng. */
@Controller('catalog')
export class ProductsController {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** GET /api/v1/catalog/products?q=&warehouseId=&kinds=&groupName=&brand=&supplier=&location=&stock=&status=&createdFrom=&createdTo=&gift=&limit=&offset= */
  @Get('products')
  @Can('stock.view')
  products(@Req() req: Req, @Query() q: Record<string, string | undefined>) {
    const pick = <T extends string>(v: string | undefined, ok: readonly T[]) => (ok.includes(v as T) ? (v as T) : undefined);
    const query: ProductQuery = {
      branchId: req.branchId,
      q: q.q?.slice(0, 100),
      warehouseId: q.warehouseId && uuidRe.test(q.warehouseId) ? q.warehouseId : undefined,
      kinds: (q.kinds ?? '').split(',').filter((x): x is ItemKind => ITEM_KINDS.includes(x as ItemKind)),
      groupName: q.groupName?.slice(0, 80) || undefined,
      brand: q.brand?.slice(0, 80) || undefined,
      supplier: q.supplier?.slice(0, 120) || undefined,
      location: q.location?.slice(0, 80) || undefined,
      stock: pick(q.stock, ['in', 'out', 'below', 'above'] as const),
      status: pick(q.status, ['active', 'inactive', 'all'] as const),
      createdFrom: ymd(q.createdFrom),
      createdTo: ymd(q.createdTo),
      gift: pick(q.gift, ['1', '0'] as const),
      limit: q.limit ? Number(q.limit) || 50 : 50,
      offset: q.offset ? Number(q.offset) || 0 : 0,
      bookIds: (q.bookIds ?? '').split(',').filter((x) => uuidRe.test(x)).slice(0, 10),
      code: q.code?.slice(0, 60) || undefined,
      name: q.name?.slice(0, 100) || undefined,
    };
    return listProducts(this.db, query);
  }

  /** GET /api/v1/catalog/product-filters — nhóm hàng, thương hiệu, nhà cung cấp, vị trí có sẵn. */
  @Get('product-filters')
  @Can('stock.view')
  filters(@Req() req: Req) {
    return productFilters(this.db, req.branchId);
  }

  @Get('groups')
  @Can('docs.view')
  groups(@Req() req: Req) {
    return listGroups(this.db, req.branchId);
  }

  /** POST /api/v1/catalog/groups { name } — tạo nhóm hàng. */
  @Post('groups')
  @Can('catalog.manage')
  addGroup(@Req() req: Req, @Body() body: unknown) {
    return createGroup(this.db, req.branchId, parseBody(z.object({ name: z.string().trim().min(1).max(80) }), body).name);
  }

  /** GET /api/v1/catalog/price-books — W30: bảng giá (ngoài bảng giá chung). */
  @Get('price-books')
  @Can('docs.view')
  priceBooks(@Req() req: Req) {
    return listPriceBooks(this.db, req.branchId);
  }

  /** POST /api/v1/catalog/price-books { name, validFrom, validTo, branchIds, copyPct } */
  @Post('price-books')
  @Can('price.manage')
  addPriceBook(@Req() req: Req, @Body() body: unknown) {
    return createPriceBook(this.db, req.branchId, parseBody(priceBookDto, body), req.user.id, req.user.username);
  }

  @Patch('price-books/:id')
  @Can('price.manage')
  editPriceBook(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return updatePriceBook(this.db, req.branchId, id, parseBody(priceBookDto.partial().omit({ copyPct: true }), body), req.user.username, req.user.id);
  }

  /** POST /api/v1/catalog/price-books/:id/prices { lines: [{ productCode, price | '' }] } — giá trống = bỏ mã khỏi bảng. */
  @Post('price-books/:id/prices')
  @Can('price.manage')
  bookPrices(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return setBookPrices(this.db, req.branchId, id, parseBody(priceBookPricesDto, body).lines, req.user.id, req.user.username);
  }
}
