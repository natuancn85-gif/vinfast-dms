/** T03 — danh mục hàng hóa, bảng giá: đọc, thêm, sửa. Ghi nhật ký mọi thay đổi trong cùng giao dịch. */
import { and, asc, desc, eq, ilike, inArray, isNull, or, sql } from 'drizzle-orm';
import { auditLog, branches, itemGroups, itemPrices, items, priceBookItems, priceBooks, type Db, type Tx } from '@vin/db';
import { Decimal, money, moneyFromDb, moneyToDb, type CreateItem, type ItemKind, type BulkPrice, type Money, type SetPrice, type UpdateItem } from '@vin/shared';
import { DomainError } from '../../../common/domain-error.js';
import { audit } from '../../platform/index.js';
import { hasBranchPermission } from '../../approvals/index.js';
import { unitsOf } from './units.service.js';
import { companyOf } from './company.js';
import { dropPct, pickPrice, priceDropRef, priceDropRefWide, PRICE_DROP_OWNER_PCT, trackingOf, type PriceRow } from './catalog-rules.js';

export { companyOf };

type Q = Db | Tx;
export type PriceKind = 'retail' | 'wholesale';

/** Danh mục dùng chung cả công ty: tìm công ty của chi nhánh đang chọn. */

export async function priceRows(q: Q, itemIds: string[], kind: PriceKind) {
  if (!itemIds.length) return new Map<string, (PriceRow & { id: string })[]>();
  const rows = await q.select().from(itemPrices).where(and(inArray(itemPrices.itemId, itemIds), eq(itemPrices.kind, kind)));
  const m = new Map<string, (PriceRow & { id: string })[]>();
  for (const r of rows) {
    const list = m.get(r.itemId) ?? [];
    list.push({ id: r.id, branchId: r.branchId, price: money(r.price), effectiveFrom: r.effectiveFrom, createdAt: r.createdAt, source: r.source });
    m.set(r.itemId, list);
  }
  return m;
}

/**
 * Giá có hiệu lực của nhiều mã tại thời điểm `at` (bán xe: `at` = Ngày lấy giá). Dùng cho bán quầy, xưởng, bán xe.
 * Không có giá → không có trong kết quả.
 */
export async function pricesAt(q: Q, itemIds: string[], o: { kind?: PriceKind; branchId: string | null; at: Date; bookId?: string | null }): Promise<Map<string, Money>> {
  const all = await priceRows(q, itemIds, o.kind ?? 'retail');
  const out = new Map<string, Money>();
  for (const [id, rows] of all) {
    const p = pickPrice(rows, o.at, o.branchId);
    if (p) out.set(id, p.price);
  }
  // W30: bảng giá riêng (bán buôn, khách quen…): mã có trong bảng thì lấy giá bảng, không có thì giá chung.
  if (o.bookId && itemIds.length) {
    const book = await usableBook(q, o.bookId, o.branchId, o.at);
    const rows = await q.select().from(priceBookItems).where(and(eq(priceBookItems.bookId, book.id), inArray(priceBookItems.itemId, itemIds)));
    for (const r of rows) out.set(r.itemId, money(r.price));
  }
  return out;
}

/** W30: bảng giá còn dùng được ở chi nhánh, vào ngày `at` (giờ Việt Nam). */
export async function usableBook(q: Q, bookId: string, branchId: string | null, at: Date) {
  const [b] = await q.select().from(priceBooks).where(eq(priceBooks.id, bookId));
  if (!b) throw new DomainError('PRICE_BOOK_NOT_FOUND', 'Không có bảng giá này.', 404);
  if (branchId && b.companyId !== (await companyOf(q, branchId))) throw new DomainError('PRICE_BOOK_NOT_FOUND', 'Không có bảng giá này.', 404);
  const day = new Date(at.getTime() + 7 * 3600_000).toISOString().slice(0, 10);
  if (!b.active || (b.validFrom && day < b.validFrom) || (b.validTo && day > b.validTo)) throw new DomainError('PRICE_BOOK_INACTIVE', `Bảng giá "${b.name}" chưa áp dụng hoặc đã hết hạn.`);
  if (branchId && b.branchIds.length && !b.branchIds.includes(branchId)) throw new DomainError('PRICE_BOOK_INACTIVE', `Bảng giá "${b.name}" không áp dụng ở chi nhánh này.`);
  return b;
}

export interface ItemView {
  id: string;
  /** W46: nhóm hàng (màn Tìm xe lọc theo nhóm). */
  groupName: string | null;
  kind: ItemKind;
  productCode: string;
  name: string;
  dmsName: string | null;
  uom: string | null;
  tracking: string;
  model: string | null;
  /** W24 */
  color: string | null;
  isGift: boolean;
  barcodes: string[];
  vatRate: number | null;
  source: string;
  active: boolean;
  /** Giá bán lẻ hiện tại ở chi nhánh đang chọn (chuỗi đồng), trống = chưa có giá. */
  retailPrice: string | null;
  /** W51: đơn vị quy đổi (hộp, thùng…). */
  units: { unit: string; factor: string; barcode: string | null }[];
}

async function withPrices(q: Q, rows: (typeof items.$inferSelect)[], branchId: string, now: Date, bookId?: string): Promise<ItemView[]> {
  const prices = await pricesAt(q, rows.map((r) => r.id), { branchId, at: now, bookId });
  const units = await unitsOf(q, rows.map((r) => r.id));
  return rows.map((r) => ({
    id: r.id,
    groupName: r.groupName,
    kind: r.kind,
    productCode: r.productCode,
    name: r.name,
    dmsName: r.dmsName,
    uom: r.uom,
    tracking: r.tracking,
    model: r.model,
    color: r.color,
    isGift: r.isGift,
    barcodes: r.barcodes,
    vatRate: r.vatRate,
    source: r.source,
    active: r.active,
    retailPrice: moneyToDb(prices.get(r.id)),
    units: units.get(r.id) ?? [],
  }));
}

/** Tìm theo mã, tên, mã vạch (không phân biệt hoa thường). */
export async function searchItems(
  q: Q,
  branchId: string,
  o: { text?: string; kind?: ItemKind; kinds?: ItemKind[]; gift?: boolean; includeInactive?: boolean; limit?: number; now: Date; onHandIn?: 'main' | 'gift' | 'sale'; bookId?: string },
) {
  const companyId = await companyOf(q, branchId);
  const conds = [eq(items.companyId, companyId)];
  if (o.gift) conds.push(eq(items.isGift, true));
  if (!o.includeInactive) conds.push(eq(items.active, true));
  if (o.kind) conds.push(eq(items.kind, o.kind));
  if (o.kinds?.length) conds.push(sql`${items.kind} in (${sql.join(o.kinds.map((k) => sql`${k}`), sql`, `)})`);
  const t = o.text?.trim();
  if (t) {
    const like = `%${t.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
    conds.push(or(ilike(items.productCode, like), ilike(items.name, like), sql`${items.barcodes} @> array[${t}]::text[]`)!);
  }
  const rows = await q
    .select()
    .from(items)
    .where(and(...conds))
    .orderBy(asc(items.productCode))
    .limit(Math.min(Math.max(o.limit ?? 50, 1), 200));
  const out = await withPrices(q, rows, branchId, o.now, o.bookId);
  if (!o.onHandIn || !out.length) return out;
  // W26: tồn ở kho của chi nhánh (main = Kho phụ tùng, gift = Kho quà tặng, sale = cả hai: hàng bán được) để nhân viên thấy còn hàng không.
  const codes = sql.join(out.map((x) => sql`${x.productCode}`), sql`, `);
  const qty = await q.execute<{ code: string; n: string }>(sql`
    select sl.product_code code, coalesce(sum(sl.qty), 0)::text n from stock_ledger sl join warehouses w on w.id = sl.warehouse_id
    where w.branch_id = ${branchId} and ${o.onHandIn === 'sale' ? sql`w.kind in ('main', 'gift')` : sql`w.kind = ${o.onHandIn}`} and sl.product_code in (${codes}) group by sl.product_code`);
  const m = new Map(qty.rows.map((r) => [r.code, r.n]));
  return out.map((x) => ({ ...x, onHand: m.get(x.productCode) ?? '0' }));
}

/** Quét mã: đúng mã hàng hoặc mã vạch. */
export async function lookupItem(q: Q, branchId: string, code: string, now: Date): Promise<ItemView> {
  const companyId = await companyOf(q, branchId);
  const c = code.trim();
  const rows = await q
    .select()
    .from(items)
    .where(and(eq(items.companyId, companyId), or(sql`upper(${items.productCode}) = upper(${c})`, sql`${c} = any(${items.barcodes})`)))
    .orderBy(sql`(upper(${items.productCode}) = upper(${c})) desc`)
    .limit(1);
  if (!rows.length) throw new DomainError('ITEM_NOT_FOUND', `Không có mã ${c} trong danh mục.`, 404);
  return (await withPrices(q, rows, branchId, now))[0]!;
}

async function getItem(q: Q, companyId: string, id: string) {
  const [it] = await q.select().from(items).where(and(eq(items.id, id), eq(items.companyId, companyId)));
  if (!it) throw new DomainError('ITEM_NOT_FOUND', 'Không tìm thấy mã hàng.', 404);
  return it;
}

async function assertBarcodesFree(q: Q, companyId: string, barcodes: string[], exceptId: string | null) {
  if (!barcodes.length) return;
  // W21: hai người thêm cùng mã vạch cùng lúc → chờ nhau, người sau thấy trùng.
  await q.execute(sql`select pg_advisory_xact_lock(hashtext(${'barcodes:' + companyId}))`);
  const clash = await q
    .select({ code: items.productCode })
    .from(items)
    .where(
      and(
        eq(items.companyId, companyId),
        sql`${items.barcodes} && ${sql`array[${sql.join(barcodes.map((b) => sql`${b}`), sql`, `)}]::text[]`}`,
        exceptId ? sql`${items.id} <> ${exceptId}` : sql`true`,
      ),
    )
    .limit(1);
  if (clash[0]) throw new DomainError('ITEM_BARCODE_TAKEN', `Mã vạch đã dùng cho mã ${clash[0].code}.`, 409);
}

/** Thêm mã tay: hàng ngoài, công việc xưởng, hoặc hàng VinFast chưa có trong file DMS. */
/** W21: thuế suất VAT bán ra (khác 10%, hoặc đổi thuế suất mã đang có) chỉ chủ đại lý đặt: sai thuế suất là khai thiếu thuế. */
const DEFAULT_VAT = 10;
async function assertVatChange(tx: Q, branchId: string, userId: string | null, from: number | null, to: number | null | undefined) {
  if (to === undefined || (to ?? DEFAULT_VAT) === (from ?? DEFAULT_VAT) || !userId) return;
  if (await hasBranchPermission(tx, userId, branchId, 'approve.owner')) return;
  throw new DomainError('VAT_RATE_NEEDS_OWNER', `Đổi thuế suất VAT (${from ?? DEFAULT_VAT}% → ${to ?? DEFAULT_VAT}%) chỉ chủ đại lý làm.`, 403);
}

/** W35: kho để hàng phải là kho có thật (tên chung mọi chi nhánh). Trả loại kho. */
async function homeKind(tx: Q, companyId: string, name: string) {
  const r = await tx.execute<{ kind: string }>(sql`
    select w.kind from warehouses w join branches b on b.id = w.branch_id
    where b.company_id = ${companyId} and w.name = ${name} and w.kind <> 'in_transit' limit 1`);
  if (!r.rows[0]) throw new DomainError('WAREHOUSE_UNKNOWN', `Không có kho "${name}".`, 400);
  return r.rows[0].kind;
}

/** W43 (Gemini vòng 8): định mức tồn ít nhất không được lớn hơn nhiều nhất (lọc "dưới / trên định mức" sai). */
function assertStockRange(min: string | null | undefined, max: string | null | undefined) {
  if (min && max && new Decimal(min).gt(max)) throw new DomainError('STOCK_RANGE', `Tồn ít nhất (${min}) lớn hơn tồn nhiều nhất (${max}).`);
}

export async function createItem(db: Db, branchId: string, dto: CreateItem, actor: string, userId: string | null = null) {
  return db.transaction(async (tx) => {
    const companyId = await companyOf(tx, branchId);
    await assertVatChange(tx, branchId, userId, null, dto.vatRate);
    assertStockRange(dto.minStock, dto.maxStock);
    const [dup] = await tx
      .select({ id: items.id })
      .from(items)
      .where(and(eq(items.companyId, companyId), sql`upper(${items.productCode}) = upper(${dto.productCode})`));
    if (dup) throw new DomainError('ITEM_CODE_TAKEN', `Mã ${dto.productCode} đã có trong danh mục.`, 409);
    const barcodes = [...new Set(dto.barcodes ?? [])];
    await assertBarcodesFree(tx, companyId, barcodes, null);
    const hk = dto.homeWarehouse ? await homeKind(tx, companyId, dto.homeWarehouse) : null;
    const [it] = await tx
      .insert(items)
      .values({
        companyId,
        kind: dto.kind,
        productCode: dto.productCode,
        name: dto.name,
        uom: dto.uom ?? null,
        model: dto.model ?? null,
        color: dto.color ?? null,
        isGift: dto.isGift ?? hk === 'gift',
        homeWarehouse: dto.homeWarehouse || null,
        barcodes,
        vatRate: dto.vatRate ?? null,
        tracking: trackingOf(dto.kind),
        source: 'manual',
        groupName: dto.groupName || null,
        brand: dto.brand || null,
        location: dto.location || null,
        supplier: dto.supplier || null,
        minStock: dto.minStock ?? null,
        maxStock: dto.maxStock ?? null,
        note: dto.note || null,
      })
      .returning();
    if (dto.groupName) await ensureGroup(tx, companyId, dto.groupName);
    await audit(tx, { actor, action: 'create', entity: 'items', entityId: it!.id, after: dto });
    return it!;
  });
}

// eslint-disable-next-line max-params -- nợ kỹ thuật W51 (docs/no-ky-thuat.md)
export async function updateItem(db: Db, branchId: string, id: string, dto: UpdateItem, actor: string, now: Date, userId: string | null = null) {
  return db.transaction(async (tx) => {
    const companyId = await companyOf(tx, branchId);
    const before = await getItem(tx, companyId, id);
    await assertVatChange(tx, branchId, userId, before.vatRate, dto.vatRate);
    const set: Partial<typeof items.$inferInsert> = { updatedAt: now };
    if (dto.name !== undefined) set.name = dto.name;
    if (dto.uom !== undefined) set.uom = dto.uom;
    if (dto.model !== undefined) set.model = dto.model;
    if (dto.color !== undefined) set.color = dto.color;
    if (dto.isGift !== undefined) set.isGift = dto.isGift;
    if (dto.homeWarehouse !== undefined) {
      set.homeWarehouse = dto.homeWarehouse || null;
      if (dto.homeWarehouse && dto.isGift === undefined) set.isGift = (await homeKind(tx, companyId, dto.homeWarehouse)) === 'gift';
      else if (dto.homeWarehouse) await homeKind(tx, companyId, dto.homeWarehouse);
    }
    if (dto.vatRate !== undefined) set.vatRate = dto.vatRate;
    if (dto.active !== undefined) set.active = dto.active;
    for (const k of ['groupName', 'brand', 'location', 'supplier', 'note'] as const) if (dto[k] !== undefined) set[k] = dto[k] || null;
    if (dto.minStock !== undefined) set.minStock = dto.minStock;
    if (dto.maxStock !== undefined) set.maxStock = dto.maxStock;
    assertStockRange(dto.minStock !== undefined ? dto.minStock : before.minStock, dto.maxStock !== undefined ? dto.maxStock : before.maxStock);
    if (dto.groupName) await ensureGroup(tx, companyId, dto.groupName);
    if (dto.barcodes !== undefined) {
      set.barcodes = [...new Set(dto.barcodes)];
      await assertBarcodesFree(tx, companyId, set.barcodes, id);
    }
    const [after] = await tx.update(items).set(set).where(eq(items.id, id)).returning();
    await audit(tx, { actor, action: 'update', entity: 'items', entityId: id, before, after: dto });
    return after!;
  });
}

/** Đặt giá: luôn thêm dòng mới (không sửa giá cũ). Không đặt lùi ngày. */
export async function setPrice(
  db: Db,
  branchId: string,
  id: string,
  dto: SetPrice,
  by: { userId: string | null; actor: string },
  now: Date,
) {
  const effectiveFrom = checkEffectiveFrom(dto.effectiveFrom, now);
  return db.transaction(async (tx) => {
    const companyId = await companyOf(tx, branchId);
    const it = await getItem(tx, companyId, id);
    if (!dto.branchOnly) await assertCompanyPrice(tx, companyId, by.userId);
    await assertPriceDrops(tx, branchId, dto.kind, dto.branchOnly, [{ id: it.id, productCode: it.productCode, price: money(dto.price) }], by.userId, now);
    // W21: bấm lại (mạng rớt sau khi đã lưu) trong 2 phút, cùng người, cùng giá → trả dòng vừa lưu, không thêm dòng trùng.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'price:' + it.id}))`);
    const [same] = await tx
      .select()
      .from(itemPrices)
      .where(
        and(
          eq(itemPrices.itemId, it.id),
          eq(itemPrices.kind, dto.kind),
          dto.branchOnly ? eq(itemPrices.branchId, branchId) : isNull(itemPrices.branchId),
          by.userId ? eq(itemPrices.createdBy, by.userId) : isNull(itemPrices.createdBy),
          sql`${itemPrices.createdAt} > ${new Date(now.getTime() - 2 * 60_000)}`,
        ),
      )
      .orderBy(desc(itemPrices.createdAt))
      .limit(1);
    if (same && money(same.price).eq(money(dto.price)) && Math.abs(same.effectiveFrom.getTime() - effectiveFrom.getTime()) < 2 * 60_000) return same;
    return insertPrice(tx, branchId, it, dto, effectiveFrom, by, 'set_price');
  });
}

function checkEffectiveFrom(iso: string | undefined, now: Date) {
  const effectiveFrom = iso ? new Date(iso) : now;
  if (effectiveFrom.getTime() < now.getTime() - 5 * 60_000) {
    throw new DomainError('PRICE_BACKDATED', 'Không đặt giá lùi ngày. Giá đã bán giữ trên chứng từ; muốn đổi thì đặt từ hôm nay.');
  }
  return effectiveFrom;
}

/** Giá chung mọi chi nhánh (W10): người đặt phải có quyền đặt giá ở mọi chi nhánh của công ty. */
async function assertCompanyPrice(tx: Q, companyId: string, userId: string | null) {
  if (!userId) return;
  const all = await tx.select({ id: branches.id, name: branches.name }).from(branches).where(and(eq(branches.companyId, companyId), eq(branches.active, true)));
  const missing = [];
  for (const b of all) if (!(await hasBranchPermission(tx, userId, b.id, 'pricebook.update'))) missing.push(b.name);
  if (missing.length) throw new DomainError('PRICE_COMPANY_FORBIDDEN', `Bạn không có quyền đặt giá ở ${missing.join(', ')}: chọn "chỉ chi nhánh này" hoặc nhờ chủ đại lý đặt giá chung.`, 403);
}

/** Hạ giá quá 10% (so với giá cao nhất 30 ngày, cùng phạm vi) chỉ chủ đại lý (W13, chống hạ giá để né duyệt giảm giá). */
// eslint-disable-next-line max-params -- nợ kỹ thuật W51 (docs/no-ky-thuat.md)
async function assertPriceDrops(tx: Tx, branchId: string, kind: PriceKind, branchOnly: boolean, lines: { id: string; productCode: string; price: Money }[], userId: string | null, now: Date) {
  if (!userId || !lines.length) return;
  const all = await priceRows(tx, lines.map((l) => l.id), kind);
  const big = lines
    .map((l) => ({ l, ref: branchOnly ? priceDropRef(all.get(l.id) ?? [], branchId, now) : priceDropRefWide(all.get(l.id) ?? [], now) }))
    .filter((x) => dropPct(x.ref, x.l.price) > PRICE_DROP_OWNER_PCT);
  if (!big.length || (await hasBranchPermission(tx, userId, branchId, 'approve.owner'))) return;
  throw new DomainError(
    'PRICE_DROP_NEEDS_OWNER',
    `Hạ giá quá ${PRICE_DROP_OWNER_PCT}% so với giá cao nhất 30 ngày qua: ${big
      .slice(0, 5)
      .map((x) => `${x.l.productCode} ${x.ref!.toFixed(0)}đ → ${x.l.price.toFixed(0)}đ`)
      .join('; ')}. Nhờ chủ đại lý đặt giá này.`,
    403,
  );
}

// eslint-disable-next-line max-params -- nợ kỹ thuật W51 (docs/no-ky-thuat.md)
async function insertPrice(
  tx: Tx,
  branchId: string,
  it: { id: string; kind: ItemKind; productCode: string },
  dto: { kind: 'retail' | 'wholesale'; price: string; branchOnly: boolean; note?: string },
  effectiveFrom: Date,
  by: { userId: string | null; actor: string },
  action: string,
) {
  if (it.kind === 'labor' && dto.kind === 'wholesale') throw new DomainError('PRICE_KIND_INVALID', `Công việc xưởng ${it.productCode} không có giá bán buôn.`);
  const [row] = await tx
    .insert(itemPrices)
    .values({
      itemId: it.id,
      kind: dto.kind,
      branchId: dto.branchOnly ? branchId : null,
      price: moneyToDb(money(dto.price))!,
      effectiveFrom,
      source: 'manual',
      note: dto.note ?? null,
      createdBy: by.userId,
    })
    .returning();
  await audit(tx, { actor: by.actor, action, entity: 'items', entityId: it.id, after: { ...dto, effectiveFrom, productCode: it.productCode } });
  return row!;
}

/**
 * Dán bảng giá hàng loạt (W11, kiểm toán lần 3 điểm 13). Tất cả hoặc không:
 * mã không có trong danh mục, mã trùng trong bảng, giá 0 → báo lỗi từng dòng, không ghi gì.
 */
export async function bulkSetPrices(db: Db, branchId: string, key: string, dto: BulkPrice, by: { userId: string | null; actor: string }, now: Date) {
  const effectiveFrom = checkEffectiveFrom(dto.effectiveFrom, now);
  return db.transaction(async (tx) => {
    // Chống gửi trùng (W11b): cùng Idempotency-Key → trả kết quả cũ, không thêm dòng giá.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'price-bulk:' + key}))`);
    const [done] = await tx.select({ after: auditLog.after }).from(auditLog).where(and(eq(auditLog.entity, 'price_bulk'), eq(auditLog.entityId, key)));
    if (done) {
      const a = done.after as { saved: number; effectiveFrom: string; branchOnly: boolean; kind?: string; lines?: { productCode: string; price: string }[] };
      // QA 14/12 vòng 5 (lỗi 2): bấm lại cùng khóa mà đã đổi "chỉ chi nhánh này" / ngày áp dụng / mã, giá → báo, không trả "đã lưu"
      // (giá đã ghi cho cả công ty trong khi người làm tưởng chỉ chi nhánh mình, hoặc giá cũ còn nguyên mà màn báo đã lưu giá mới).
      const sig = (xs: { productCode: string; price: string }[]) => xs.map((l) => `${l.productCode.toUpperCase()}:${new Decimal(l.price).toFixed(0)}`).sort().join('|');
      const sameDay = !dto.effectiveFrom || new Date(a.effectiveFrom).getTime() === effectiveFrom.getTime();
      if (!!a.branchOnly !== !!dto.branchOnly || (a.kind && a.kind !== dto.kind) || !sameDay || (a.lines ? sig(a.lines) !== sig(dto.lines) : a.saved !== dto.lines.length))
        throw new DomainError('IDEMPOTENCY_CONFLICT', `Lần bấm trước đã lưu ${a.saved} giá (${a.branchOnly ? 'chỉ chi nhánh này' : 'cả công ty'}) với nội dung khác. Tải lại để xem giá đã lưu.`, 409);
      return { ...a, duplicate: true };
    }
    const companyId = await companyOf(tx, branchId);
    if (!dto.branchOnly) await assertCompanyPrice(tx, companyId, by.userId);
    const codes = dto.lines.map((l) => l.productCode.toUpperCase());
    const found = await tx
      .select({ id: items.id, kind: items.kind, productCode: items.productCode })
      .from(items)
      .where(and(eq(items.companyId, companyId), inArray(sql`upper(${items.productCode})`, codes)));
    const byCode = new Map(found.map((r) => [r.productCode.toUpperCase(), r]));
    const errors: { line: number; productCode: string; message: string }[] = [];
    const seen = new Set<string>();
    dto.lines.forEach((l, i) => {
      const c = l.productCode.toUpperCase();
      if (seen.has(c)) errors.push({ line: i + 1, productCode: l.productCode, message: 'Mã trùng trong bảng' });
      seen.add(c);
      if (!byCode.has(c)) errors.push({ line: i + 1, productCode: l.productCode, message: 'Mã chưa có trong danh mục' });
      if (money(l.price).isZero()) errors.push({ line: i + 1, productCode: l.productCode, message: 'Giá bằng 0' });
      const it = byCode.get(c);
      if (it?.kind === 'labor' && dto.kind === 'wholesale') errors.push({ line: i + 1, productCode: l.productCode, message: 'Công việc xưởng không có giá bán buôn' });
    });
    if (!errors.length)
      await assertPriceDrops(tx, branchId, dto.kind, dto.branchOnly, dto.lines.map((l) => { const it = byCode.get(l.productCode.toUpperCase())!; return { id: it.id, productCode: it.productCode, price: money(l.price) }; }), by.userId, now);
    if (errors.length) throw new DomainError('PRICE_BULK_INVALID', `Bảng giá có ${errors.length} dòng lỗi, chưa lưu dòng nào.`, 400, { errors });
    // Một câu INSERT cho cả bảng và một dòng nhật ký (kèm danh sách mã, giá) thay vì 2 câu mỗi dòng.
    await tx.insert(itemPrices).values(
      dto.lines.map((l) => ({
        itemId: byCode.get(l.productCode.toUpperCase())!.id,
        kind: dto.kind,
        branchId: dto.branchOnly ? branchId : null,
        price: moneyToDb(money(l.price))!,
        effectiveFrom,
        source: 'manual' as const,
        note: dto.note ?? null,
        createdBy: by.userId,
      })),
    );
    const result = { saved: dto.lines.length, effectiveFrom, branchOnly: dto.branchOnly };
    await audit(tx, { actor: by.actor, action: 'set_price_bulk', entity: 'price_bulk', entityId: key, after: { ...result, kind: dto.kind, note: dto.note, lines: dto.lines.map((l) => ({ productCode: byCode.get(l.productCode.toUpperCase())!.productCode, price: l.price })) } });
    return { ...result, duplicate: false };
  });
}

/** Lịch sử giá một mã (mới trước). Giá riêng chi nhánh khác không hiện. */
export async function priceHistory(q: Q, branchId: string, id: string) {
  const companyId = await companyOf(q, branchId);
  await getItem(q, companyId, id);
  const rows = await q
    .select()
    .from(itemPrices)
    .where(and(eq(itemPrices.itemId, id), or(isNull(itemPrices.branchId), eq(itemPrices.branchId, branchId))))
    .orderBy(desc(itemPrices.effectiveFrom), desc(itemPrices.createdAt));
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    price: moneyToDb(moneyFromDb(r.price)),
    effectiveFrom: r.effectiveFrom,
    branchOnly: r.branchId !== null,
    source: r.source,
    note: r.note,
    createdAt: r.createdAt,
  }));
}

/** Loại hàng theo mã trong danh mục (cho nhận hàng, bán hàng). Mã chưa có → không có trong kết quả. */
export async function itemKindsOf(q: Q, companyId: string, codes: string[]): Promise<Map<string, ItemKind>> {
  if (!codes.length) return new Map();
  const rows = await q.select({ code: items.productCode, kind: items.kind }).from(items).where(and(eq(items.companyId, companyId), inArray(items.productCode, codes)));
  return new Map(rows.map((r) => [r.code, r.kind]));
}

/** W32: thông tin hàng để hiện trên mọi phiếu (tên, ĐVT, thông số, vị trí) theo mã: hàng DMS tự lấy từ danh mục. */
export interface ItemInfo {
  name: string;
  uom: string | null;
  spec: string;
  location: string | null;
}
export async function itemInfoOf(q: Q, companyId: string, codes: string[]): Promise<Map<string, ItemInfo>> {
  const uniq = [...new Set(codes)];
  if (!uniq.length) return new Map();
  const rows = await q
    .select({ code: items.productCode, name: items.name, uom: items.uom, groupName: items.groupName, model: items.model, color: items.color, brand: items.brand, location: items.location })
    .from(items)
    .where(and(eq(items.companyId, companyId), inArray(items.productCode, uniq)));
  return new Map(rows.map((r) => [r.code, { name: r.name, uom: r.uom, spec: [r.groupName, r.model, r.color, r.brand].filter(Boolean).join(' · '), location: r.location }]));
}

/** W28: nhóm hàng có sẵn trong danh sách (gõ nhóm mới khi sửa hàng thì tự thêm). */
export async function ensureGroup(q: Q, companyId: string, name: string) {
  await q.insert(itemGroups).values({ companyId, name: name.trim() }).onConflictDoNothing();
}
