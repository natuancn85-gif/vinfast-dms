/**
 * W30 — Bảng giá (anh dặn: "thêm bảng giá, tôi có thể tạo nhiều bảng giá, giá bán buôn bán lẻ…", như Thiết lập giá KiotViet).
 * "Bảng giá chung" = giá bán lẻ (`item_prices`, có lịch sử). Bảng giá khác: tên, hiệu lực, chi nhánh áp dụng; giá riêng từng mã.
 * Tạo bảng có thể lấy sẵn giá chung ± % (VD bán buôn = giá lẻ − 5%). Bán hàng chọn bảng giá: mã có trong bảng lấy giá bảng.
 */
import { and, eq, inArray, sql } from 'drizzle-orm';
import { items, priceBookItems, priceBooks, type Db, type Tx } from '@vin/db';
import { Decimal } from '@vin/shared';
import { DomainError } from '../../../common/domain-error.js';
import { audit } from '../../platform/index.js';
import { hasBranchPermission } from '../../approvals/index.js';
import { companyOf, priceRows, pricesAt } from './catalog.service.js';
import { dropPct, priceDropRef, PRICE_DROP_OWNER_PCT } from './catalog-rules.js';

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

/**
 * W40 (kiểm toán Gemini vòng 1): bảng giá riêng thấp hơn giá chung quá 10% = hạ giá → chỉ chủ đại lý (như đặt giá thường, W13).
 * Trước đây tạo bảng "copyPct −50" hoặc đặt giá bảng rất thấp rồi bán theo bảng là né được cả chặn hạ giá lẫn duyệt giảm giá.
 */
async function assertBookDrops(tx: Tx, branchId: string, userId: string, lines: { itemId: string; code: string; price: Decimal }[], targets: string[] = [branchId]) {
  if (!lines.length) return;
  // W40 (Gemini vòng 5): so cả với giá riêng chi nhánh (mã chỉ có giá chi nhánh cũng bị kiểm), lấy giá cao hơn làm mốc; giá 0đ luôn cần chủ.
  const ids = lines.map((l) => l.itemId);
  const gen = await pricesAt(tx, ids, { branchId: null, at: new Date() });
  // W40 (Gemini vòng 6): mốc = giá cao nhất giữa giá chung và giá riêng của MỌI chi nhánh bảng áp dụng.
  const owns = await Promise.all([...new Set([branchId, ...targets])].map((b) => pricesAt(tx, ids, { branchId: b, at: new Date() })));
  // W43 (Gemini H7): mốc tính cả giá cao nhất 30 ngày (như sửa giá chung) — hạ giá chung 10% rồi lập bảng giá hạ thêm 10%
  // không còn lọt (trước đây bảng giá chỉ so với giá đang bán).
  const now = new Date();
  const hist = await priceRows(tx, ids, 'retail');
  const scopes = [null, ...new Set([branchId, ...targets])];
  const ref = (id: string) =>
    [gen.get(id), ...owns.map((o) => o.get(id)), ...scopes.map((b) => priceDropRef(hist.get(id) ?? [], b, now))].reduce<Decimal | null>((m, v) => (v ? (m ? Decimal.max(m, v) : v) : m), null);
  const big = lines.filter((l) => l.price.lte(0) || dropPct(ref(l.itemId), l.price) > PRICE_DROP_OWNER_PCT);
  if (!big.length || (await hasBranchPermission(tx, userId, branchId, 'approve.owner'))) return;
  throw new DomainError(
    'PRICE_DROP_NEEDS_OWNER',
    `Giá bảng bằng 0đ hoặc thấp hơn giá đang bán quá ${PRICE_DROP_OWNER_PCT}%: ${big
      .slice(0, 5)
      .map((l) => `${l.code} ${ref(l.itemId)?.toFixed(0) ?? "chưa có giá"}đ → ${l.price.toFixed(0)}đ`)
      .join('; ')}. Nhờ chủ đại lý đặt giá này.`,
    403,
  );
}

/** W40 (Gemini vòng 6): bảng giá áp cho chi nhánh nào thì người sửa phải có quyền đặt giá ở chi nhánh đó (trống = mọi chi nhánh). */
async function bookTargets(tx: Tx, companyId: string, branchIds: string[]) {
  if (branchIds.length) return branchIds;
  const r = await tx.execute<{ id: string }>(sql`select id from branches where company_id = ${companyId}`);
  return r.rows.map((x) => x.id);
}
async function assertBookScope(tx: Tx, userId: string, targets: string[]) {
  for (const b of targets)
    if (!(await hasBranchPermission(tx, userId, b, 'pricebook.update')))
      throw new DomainError('PRICE_BOOK_SCOPE', 'Bảng giá áp cho chi nhánh bạn không được đặt giá. Chọn đúng chi nhánh của mình hoặc nhờ chủ đại lý.', 403);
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

/** W44 vòng 3 (Gemini): ngày hết hạn trước ngày bắt đầu = bảng giá không bao giờ áp dụng → báo lỗi ngay. */
function assertBookDates(from: string | null | undefined, to: string | null | undefined) {
  if (from && to && to < from) throw new DomainError('VALIDATION_FAILED', 'Ngày kết thúc bảng giá phải từ ngày bắt đầu trở đi.');
}

export async function createPriceBook(db: Db, branchId: string, dto: PriceBookIn, userId: string, actor: string) {
  assertBookDates(dto.validFrom, dto.validTo);
  const companyId = await companyOf(db, branchId);
  await assertBranches(db, companyId, dto.branchIds ?? []);
  return db.transaction(async (tx) => {
    const [dup] = await tx.select({ id: priceBooks.id }).from(priceBooks).where(and(eq(priceBooks.companyId, companyId), eq(priceBooks.name, dto.name)));
    if (dup) throw new DomainError('PRICE_BOOK_NAME_TAKEN', `Đã có bảng giá "${dto.name}".`, 409);
    const targets = await bookTargets(tx, companyId, dto.branchIds ?? []);
    await assertBookScope(tx, userId, targets);
    const [b] = await tx
      .insert(priceBooks)
      .values({ companyId, name: dto.name, active: dto.active ?? true, validFrom: dto.validFrom ?? null, validTo: dto.validTo ?? null, branchIds: dto.branchIds ?? [], note: dto.note ?? null, createdBy: userId })
      .returning();
    let copied = 0;
    if (dto.copyPct !== undefined) {
      const list = await tx.select({ id: items.id, code: items.productCode }).from(items).where(and(eq(items.companyId, companyId), eq(items.active, true), sql`${items.kind} <> 'vehicle'`));
      const prices = await pricesAt(tx, list.map((i) => i.id), { branchId: null, at: new Date() });
      // W40 (kiểm toán Gemini vòng 2): làm tròn nghìn đồng chỉ khi giá từ 1.000đ; hàng vài trăm đồng (ốc, long đen) làm tròn
      // đồng, không thành 0đ (trước đây 400đ → 0đ = bán không lấy tiền).
      const adj = (p: Decimal) => {
        const v = p.times(new Decimal(100).plus(dto.copyPct!)).div(100);
        return (v.gte(1000) ? v.div(1000).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).times(1000) : v.toDecimalPlaces(0, Decimal.ROUND_HALF_UP)).toFixed(0);
      };
      const rows = [...prices].filter(([, p]) => p.gt(0)).map(([itemId, p]) => ({ bookId: b!.id, itemId, price: adj(p), updatedBy: userId })).filter((r) => r.price !== '0');
      await assertBookDrops(tx, branchId, userId, rows.map((r) => ({ itemId: r.itemId, code: list.find((i) => i.id === r.itemId)!.code, price: new Decimal(r.price) })), targets);
      for (let i = 0; i < rows.length; i += 500) await tx.insert(priceBookItems).values(rows.slice(i, i + 500));
      copied = rows.length;
    }
    await audit(tx, { actor, action: 'create', entity: 'price_books', entityId: b!.id, after: { name: dto.name, copied } });
    return { ...b!, copied };
  });
}

export async function updatePriceBook(db: Db, branchId: string, id: string, dto: Partial<PriceBookIn>, actor: string, userId?: string) {
  const companyId = await companyOf(db, branchId);
  if (dto.branchIds) await assertBranches(db, companyId, dto.branchIds);
  return db.transaction(async (tx) => {
    const [old] = await tx.select().from(priceBooks).where(and(eq(priceBooks.id, id), eq(priceBooks.companyId, companyId)));
    if (!old) throw new DomainError('PRICE_BOOK_NOT_FOUND', 'Không có bảng giá này.', 404);
    assertBookDates(dto.validFrom !== undefined ? dto.validFrom : old.validFrom, dto.validTo !== undefined ? dto.validTo : old.validTo);
    if (userId) {
      await assertBookScope(tx, userId, await bookTargets(tx, companyId, old.branchIds));
      if (dto.branchIds) {
        const targets = await bookTargets(tx, companyId, dto.branchIds);
        await assertBookScope(tx, userId, targets);
        // W40 (Gemini vòng 7): thêm chi nhánh áp dụng → giá trong bảng phải qua lại mốc hạ giá của chi nhánh mới.
        const rows = await tx.select({ itemId: priceBookItems.itemId, price: priceBookItems.price, code: items.productCode }).from(priceBookItems).innerJoin(items, eq(items.id, priceBookItems.itemId)).where(eq(priceBookItems.bookId, id));
        await assertBookDrops(tx, branchId, userId, rows.map((r) => ({ itemId: r.itemId, code: r.code, price: new Decimal(r.price) })), targets);
      }
    }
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
export async function setBookPrices(db: Db, branchId: string, id: string, input: { productCode: string; price: string | null }[], userId: string, actor: string) {
  const companyId = await companyOf(db, branchId);
  return db.transaction(async (tx) => {
    const [b] = await tx.select().from(priceBooks).where(and(eq(priceBooks.id, id), eq(priceBooks.companyId, companyId)));
    if (!b) throw new DomainError('PRICE_BOOK_NOT_FOUND', 'Không có bảng giá này.', 404);
    const targets = await bookTargets(tx, companyId, b.branchIds);
    await assertBookScope(tx, userId, targets);
    // W44 vòng 1 (Gemini): mã dán vào khác hoa / thường với danh mục ("pt-001" và "PT-001") vẫn nhận, như tra mã ở nơi khác.
    const ups = [...new Set(input.map((l) => l.productCode.trim().toUpperCase()))];
    const found = await tx.select({ id: items.id, code: items.productCode }).from(items).where(and(eq(items.companyId, companyId), inArray(sql`upper(${items.productCode})`, ups)));
    const byUp = new Map(found.map((f) => [f.code.toUpperCase(), f]));
    const missing = ups.filter((c) => !byUp.has(c));
    if (missing.length) throw new DomainError('ITEM_NOT_FOUND', `Không có mã: ${missing.slice(0, 5).join(', ')}.`, 404);
    const lines = input.map((l) => ({ ...l, productCode: byUp.get(l.productCode.trim().toUpperCase())!.code }));
    const byCode = new Map(found.map((f) => [f.code, f.id]));
    await assertBookDrops(
      tx,
      branchId,
      userId,
      lines.filter((l) => l.price !== null && l.price !== '').map((l) => ({ itemId: byCode.get(l.productCode)!, code: l.productCode, price: new Decimal(l.price!) })),
      targets,
    );
    let saved = 0;
    let removed = 0;
    // W43: giá trước khi sửa của các mã được sửa, ghi vào lịch sử.
    const ids = lines.map((l) => byCode.get(l.productCode)!);
    const old = ids.length ? await tx.select({ itemId: priceBookItems.itemId, price: priceBookItems.price }).from(priceBookItems).where(and(eq(priceBookItems.bookId, id), inArray(priceBookItems.itemId, ids))) : [];
    const oldBy = new Map(old.map((x) => [x.itemId, x.price]));
    const priceBefore: Record<string, string | null> = {};
    const priceAfter: Record<string, string | null> = {};
    for (const l of lines) {
      priceBefore[l.productCode] = oldBy.get(byCode.get(l.productCode)!) ?? null;
      priceAfter[l.productCode] = l.price === null || l.price === '' ? null : l.price;
    }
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
    await audit(tx, { actor, action: 'set_prices', entity: 'price_books', entityId: id, before: { prices: priceBefore }, after: { saved, removed, prices: priceAfter } });
    return { saved, removed };
  });
}
