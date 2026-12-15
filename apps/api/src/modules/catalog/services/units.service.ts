/**
 * W51 (tiêu chí 2.13): đơn vị quy đổi (hộp, thùng, bộ…) và bảng giá tự áp dụng theo nhóm khách.
 * Luật: tồn kho, giá vốn, sổ luôn theo đơn vị gốc. Bán 2 thùng (1 thùng = 12 cái) = bán 24 cái theo giá một cái (× 12 cho giá thùng).
 */
import { and, eq, inArray, sql } from 'drizzle-orm';
import { itemUnits, items, priceBooks, type Db, type Tx } from '@vin/db';
import { Decimal } from '@vin/shared';
import { DomainError } from '../../../common/domain-error.js';
import { audit } from '../../platform/index.js';
import { toBaseQty } from './catalog-rules.js';
import { companyOf } from './company.js';

type Q = Db | Tx;

export interface UnitIn {
  unit: string;
  factor: string;
  barcode?: string | null;
}

/** Đơn vị quy đổi của nhiều mã (theo id mã). */
export async function unitsOf(q: Q, itemIds: string[]) {
  const out = new Map<string, { unit: string; factor: string; barcode: string | null }[]>();
  if (!itemIds.length) return out;
  const rows = await q.select().from(itemUnits).where(inArray(itemUnits.itemId, itemIds)).orderBy(itemUnits.factor);
  for (const r of rows) out.set(r.itemId, [...(out.get(r.itemId) ?? []), { unit: r.unit, factor: new Decimal(r.factor).toString(), barcode: r.barcode }]);
  return out;
}

/** Đặt lại danh sách đơn vị quy đổi của một mã (ghi lịch sử thao tác). */
export async function setItemUnits(db: Db, p: { branchId: string; itemId: string; units: UnitIn[]; actor: string }) {
  const companyId = await companyOf(db, p.branchId);
  return db.transaction(async (tx) => {
    const [it] = await tx.select().from(items).where(and(eq(items.id, p.itemId), eq(items.companyId, companyId)));
    if (!it) throw new DomainError('ITEM_NOT_FOUND', 'Không tìm thấy mã hàng.', 404);
    if (it.tracking === 'serial') throw new DomainError('UNIT_NOT_ALLOWED', 'Xe, pin bán theo số khung / serial, không đặt đơn vị quy đổi.');
    const names = new Set<string>();
    for (const u of p.units) {
      const n = u.unit.trim().toLowerCase();
      if (n === (it.uom ?? '').trim().toLowerCase()) throw new DomainError('UNIT_SAME_AS_BASE', `"${u.unit}" trùng đơn vị gốc của mã.`);
      if (names.has(n)) throw new DomainError('UNIT_DUPLICATE', `Đơn vị "${u.unit}" bị lặp.`);
      names.add(n);
      const f = new Decimal(u.factor);
      if (!f.gt(1) || f.decimalPlaces() > 3) throw new DomainError('UNIT_FACTOR_INVALID', `Đơn vị "${u.unit}": số quy đổi phải lớn hơn 1 (tối đa 3 chữ số lẻ).`);
    }
    const before = await unitsOf(tx, [it.id]);
    await tx.delete(itemUnits).where(eq(itemUnits.itemId, it.id));
    if (p.units.length) await tx.insert(itemUnits).values(p.units.map((u) => ({ itemId: it.id, unit: u.unit.trim(), factor: new Decimal(u.factor).toString(), barcode: u.barcode?.trim() || null })));
    await audit(tx, { actor: p.actor, action: 'set_units', entity: 'items', entityId: it.id, before: { units: before.get(it.id) ?? [] }, after: { units: p.units } });
    return (await unitsOf(tx, [it.id])).get(it.id) ?? [];
  });
}

/**
 * Đổi các dòng bán theo đơn vị quy đổi về đơn vị gốc. Dòng không ghi đơn vị (hoặc ghi đúng đơn vị gốc) giữ nguyên.
 * Trả về dòng mới (qty gốc, giảm giá giữ nguyên) và thông tin đơn vị để in.
 */
export async function toBaseUnits<L extends { productCode: string; qty: string | number; unit?: string }>(q: Q, companyId: string, lines: readonly L[]) {
  const withUnit = lines.filter((l) => l.unit?.trim());
  if (!withUnit.length) return lines.map((l) => ({ line: l, unit: null as null | { unit: string; qty: string; factor: string } }));
  const codes = [...new Set(withUnit.map((l) => l.productCode))];
  const its = await q.select({ id: items.id, code: items.productCode, uom: items.uom }).from(items).where(and(eq(items.companyId, companyId), inArray(items.productCode, codes)));
  const units = await unitsOf(q, its.map((i) => i.id));
  const byCode = new Map(its.map((i) => [i.code, i]));
  return lines.map((l) => {
    const name = l.unit?.trim();
    if (!name) return { line: l, unit: null };
    const it = byCode.get(l.productCode);
    if (!it) throw new DomainError('ITEM_NOT_FOUND', `Không có mã ${l.productCode} trong danh mục.`, 404);
    if (name.toLowerCase() === (it.uom ?? '').trim().toLowerCase()) return { line: { ...l, unit: undefined }, unit: null };
    const u = (units.get(it.id) ?? []).find((x) => x.unit.toLowerCase() === name.toLowerCase());
    if (!u) throw new DomainError('UNIT_NOT_FOUND', `Mã ${l.productCode} không có đơn vị "${name}". Đặt đơn vị quy đổi ở trang Hàng hóa.`);
    const base = toBaseQty(l.qty, u.factor);
    if (!base) throw new DomainError('UNIT_QTY_INVALID', `Mã ${l.productCode}: số lượng quy đổi lẻ quá 3 chữ số.`);
    return { line: { ...l, qty: base.toString(), unit: undefined }, unit: { unit: u.unit, qty: new Decimal(l.qty).toString(), factor: u.factor } };
  });
}

/**
 * Bảng giá tự dùng cho khách theo nhóm khách: bảng đang hiệu lực ở chi nhánh, có ghi nhóm của khách. Nhiều bảng khớp thì lấy bảng
 * tạo sau cùng (bảng mới nhất thay bảng cũ). Không khớp → null (bảng giá chung).
 */
export async function bookForGroup(q: Q, branchId: string, group: string | null | undefined, at: Date): Promise<string | null> {
  const g = group?.trim();
  if (!g) return null;
  const companyId = await companyOf(q, branchId);
  const day = new Date(at.getTime() + 7 * 3600_000).toISOString().slice(0, 10);
  const [b] = await q
    .select({ id: priceBooks.id })
    .from(priceBooks)
    .where(
      and(
        eq(priceBooks.companyId, companyId),
        eq(priceBooks.active, true),
        sql`${g} = any(${priceBooks.customerGroups})`,
        sql`(${priceBooks.validFrom} is null or ${priceBooks.validFrom} <= ${day}::date)`,
        sql`(${priceBooks.validTo} is null or ${priceBooks.validTo} >= ${day}::date)`,
        sql`(cardinality(${priceBooks.branchIds}) = 0 or ${branchId}::uuid = any(${priceBooks.branchIds}))`,
      ),
    )
    .orderBy(sql`${priceBooks.createdAt} desc`)
    .limit(1);
  return b?.id ?? null;
}
