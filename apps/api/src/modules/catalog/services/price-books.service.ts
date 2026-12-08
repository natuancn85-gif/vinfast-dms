/**
 * W30 — Bảng giá (anh dặn: "thêm bảng giá, tôi có thể tạo nhiều bảng giá, giá bán buôn bán lẻ…", như Thiết lập giá KiotViet).
 * "Bảng giá chung" = giá bán lẻ (`item_prices`, có lịch sử). Bảng giá khác: tên, hiệu lực, chi nhánh áp dụng; giá riêng từng mã.
 * Tạo bảng có thể lấy sẵn giá chung ± % (VD bán buôn = giá lẻ − 5%). Bán hàng chọn bảng giá: mã có trong bảng lấy giá bảng.
 */
import { and, eq, inArray, sql } from 'drizzle-orm';
import { items, priceBookItems, priceBooks, type Db } from '@vin/db';
import { Decimal } from '@vin/shared';
import { DomainError } from '../../../common/domain-error.js';
import { audit } from '../../platform/index.js';
import { companyOf, pricesAt } from './catalog.service.js';

export interface PriceBookIn {
  name: string;
  active?: boolean;
  validFrom?: string | null;
  validTo?: string | null;
  branchIds?: string[];
  note?: string | null;
  /** Chỉ khi tạo: lấy giá chung của mọi mã đang bán, cộng / trừ % (làm tròn nghìn đồng). */
  copyPct?: number;
}

async function assertBranches(db: Db, companyId: string, ids: string[]) {
  if (!ids.length) return;
  const r = await db.execute<{ n: number }>(sql`select count(*)::int n from branches where company_id = ${companyId} and id in (${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)})`);
  if (r.rows[0]!.n !== new Set(ids).size) throw new DomainError('VALIDATION_FAILED', 'Chi nhánh áp dụng không thuộc công ty.');
}

export async function listPriceBooks(db: Db, branchId: string) {
  const companyId = await companyOf(db, branchId);
  const r = await db.execute<Record<string, unknown>>(sql`
    select b.id, b.name, b.active, b.valid_from, b.valid_to, b.branch_ids, b.note, b.created_at,
      (select count(*)::int from price_book_items i where i.book_id = b.id) items,
      (select string_agg(x.name, ', ' order by x.name) from branches x where x.id = any(b.branch_ids)) branch_names
    from price_books b where b.company_id = ${companyId} order by b.name`);
  const today = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
  return r.rows.map((b) => {
    const from = b.valid_from as string | null;
    const to = b.valid_to as string | null;
    const ids = b.branch_ids as string[];
    const running = !!b.active && (!from || from <= today) && (!to || to >= today);
    return {
      id: b.id as string,
      name: b.name as string,
      active: b.active as boolean,
      validFrom: from,
      validTo: to,
      branchIds: ids,
      branchNames: (b.branch_names as string | null) ?? 'Mọi chi nhánh',
      note: b.note as string | null,
      items: b.items as number,
      /** Dùng được hôm nay ở chi nhánh đang chọn. */
      usable: running && (!ids.length || ids.includes(branchId)),
      createdAt: b.created_at as string,
    };
  });
}

export async function createPriceBook(db: Db, branchId: string, dto: PriceBookIn, userId: string, actor: string) {
  const companyId = await companyOf(db, branchId);
  await assertBranches(db, companyId, dto.branchIds ?? []);
  return db.transaction(async (tx) => {
    const [dup] = await tx.select({ id: priceBooks.id }).from(priceBooks).where(and(eq(priceBooks.companyId, companyId), eq(priceBooks.name, dto.name)));
    if (dup) throw new DomainError('PRICE_BOOK_NAME_TAKEN', `Đã có bảng giá "${dto.name}".`, 409);
    const [b] = await tx
      .insert(priceBooks)
      .values({ companyId, name: dto.name, active: dto.active ?? true, validFrom: dto.validFrom ?? null, validTo: dto.validTo ?? null, branchIds: dto.branchIds ?? [], note: dto.note ?? null, createdBy: userId })
      .returning();
    let copied = 0;
    if (dto.copyPct !== undefined) {
      const list = await tx.select({ id: items.id }).from(items).where(and(eq(items.companyId, companyId), eq(items.active, true), sql`${items.kind} <> 'vehicle'`));
      const prices = await pricesAt(tx, list.map((i) => i.id), { branchId: null, at: new Date() });
      const rows = [...prices].map(([itemId, p]) => ({ bookId: b!.id, itemId, price: p.times(new Decimal(100).plus(dto.copyPct!)).div(100).div(1000).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).times(1000).toFixed(0), updatedBy: userId }));
      for (let i = 0; i < rows.length; i += 500) await tx.insert(priceBookItems).values(rows.slice(i, i + 500));
      copied = rows.length;
    }
    await audit(tx, { actor, action: 'create', entity: 'price_books', entityId: b!.id, after: { name: dto.name, copied } });
    return { ...b!, copied };
  });
}

export async function updatePriceBook(db: Db, branchId: string, id: string, dto: Partial<PriceBookIn>, actor: string) {
  const companyId = await companyOf(db, branchId);
  if (dto.branchIds) await assertBranches(db, companyId, dto.branchIds);
  return db.transaction(async (tx) => {
    const [old] = await tx.select().from(priceBooks).where(and(eq(priceBooks.id, id), eq(priceBooks.companyId, companyId)));
    if (!old) throw new DomainError('PRICE_BOOK_NOT_FOUND', 'Không có bảng giá này.', 404);
    if (dto.name && dto.name !== old.name) {
      const [dup] = await tx.select({ id: priceBooks.id }).from(priceBooks).where(and(eq(priceBooks.companyId, companyId), eq(priceBooks.name, dto.name)));
      if (dup) throw new DomainError('PRICE_BOOK_NAME_TAKEN', `Đã có bảng giá "${dto.name}".`, 409);
    }
    const set = Object.fromEntries(Object.entries({ name: dto.name, active: dto.active, validFrom: dto.validFrom, validTo: dto.validTo, branchIds: dto.branchIds, note: dto.note }).filter(([, v]) => v !== undefined));
    const [b] = await tx.update(priceBooks).set(set).where(eq(priceBooks.id, id)).returning();
    await audit(tx, { actor, action: 'update', entity: 'price_books', entityId: id, before: old, after: set });
    return b!;
  });
}

/** Đặt / bỏ giá từng mã trong bảng giá (giá trống = bỏ mã khỏi bảng, bán theo giá chung). */
export async function setBookPrices(db: Db, branchId: string, id: string, lines: { productCode: string; price: string | null }[], userId: string, actor: string) {
  const companyId = await companyOf(db, branchId);
  return db.transaction(async (tx) => {
    const [b] = await tx.select().from(priceBooks).where(and(eq(priceBooks.id, id), eq(priceBooks.companyId, companyId)));
    if (!b) throw new DomainError('PRICE_BOOK_NOT_FOUND', 'Không có bảng giá này.', 404);
    const codes = [...new Set(lines.map((l) => l.productCode))];
    const found = await tx.select({ id: items.id, code: items.productCode }).from(items).where(and(eq(items.companyId, companyId), inArray(items.productCode, codes)));
    const byCode = new Map(found.map((f) => [f.code, f.id]));
    const missing = codes.filter((c) => !byCode.has(c));
    if (missing.length) throw new DomainError('ITEM_NOT_FOUND', `Không có mã: ${missing.slice(0, 5).join(', ')}.`, 404);
    let saved = 0;
    let removed = 0;
    for (const l of lines) {
      const itemId = byCode.get(l.productCode)!;
      if (l.price === null || l.price === '') {
        const r = await tx.delete(priceBookItems).where(and(eq(priceBookItems.bookId, id), eq(priceBookItems.itemId, itemId))).returning();
        removed += r.length;
      } else {
        await tx
          .insert(priceBookItems)
          .values({ bookId: id, itemId, price: l.price, updatedBy: userId })
          .onConflictDoUpdate({ target: [priceBookItems.bookId, priceBookItems.itemId], set: { price: l.price, updatedBy: userId, updatedAt: new Date() } });
        saved++;
      }
    }
    await audit(tx, { actor, action: 'set_prices', entity: 'price_books', entityId: id, after: { saved, removed } });
    return { saved, removed };
  });
}
