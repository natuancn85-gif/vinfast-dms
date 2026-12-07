/** T04 — đọc tồn từ sổ kho (chỉ đọc; ghi sổ là việc của bộ ghi sổ). */
import { and, asc, eq, gt, gte, inArray, isNull, lt, ne, sql } from 'drizzle-orm';
import { branches, documents, locations, serialUnits, stockLedger, warehouses, type Db, type Tx } from '@vin/db';
import { Decimal, type StockItemKind } from '@vin/shared';
import { DomainError } from '../../../common/domain-error.js';
import type { StockLine } from '../../ledger/index.js';
import { allocate, costOf, splitValue } from './inventory-rules.js';

type Q = Db | Tx;

export async function warehouseOf(q: Q, id: string) {
  const [w] = await q
    .select({ id: warehouses.id, branchId: warehouses.branchId, kind: warehouses.kind, name: warehouses.name, companyId: branches.companyId, dealerCode: branches.dmsDealerCode })
    .from(warehouses)
    .innerJoin(branches, eq(branches.id, warehouses.branchId))
    .where(eq(warehouses.id, id));
  if (!w) throw new DomainError('WAREHOUSE_UNKNOWN', 'Không tìm thấy kho.', 404);
  return w;
}

/** Kho Đang chuyển của chi nhánh (seed tạo sẵn mỗi chi nhánh một kho). */
export async function transitWarehouse(q: Q, branchId: string): Promise<string> {
  const [w] = await q.select({ id: warehouses.id }).from(warehouses).where(and(eq(warehouses.branchId, branchId), eq(warehouses.kind, 'in_transit'))).orderBy(asc(warehouses.createdAt)).limit(1);
  if (!w) throw new DomainError('TRANSIT_WAREHOUSE_MISSING', 'Chi nhánh nhận chưa có kho Đang chuyển. Báo người quản trị tạo kho.');
  return w.id;
}

/** Nơi một số khung/serial đang ở trên sổ (tồn = 1), hoặc null. */
export async function whereIsSerial(q: Q, serial: string) {
  const [r] = await q
    .select({ warehouseId: stockLedger.warehouseId, branchId: stockLedger.branchId, itemKind: stockLedger.itemKind, productCode: stockLedger.productCode, value: sql<string>`sum(${stockLedger.value})` })
    .from(stockLedger)
    .where(eq(stockLedger.serial, serial))
    .groupBy(stockLedger.warehouseId, stockLedger.branchId, stockLedger.itemKind, stockLedger.productCode)
    .having(sql`sum(${stockLedger.qty}) > 0`);
  return r ? { ...r, value: new Decimal(r.value) } : null;
}

/** Tồn theo kệ của một mã ở một kho, kèm tổng giá trị và loại hàng. */
export async function stockByLocation(q: Q, warehouseId: string, productCode: string) {
  const rows = await q
    .select({ locationId: stockLedger.locationId, itemKind: stockLedger.itemKind, qty: sql<string>`sum(${stockLedger.qty})`, value: sql<string>`sum(${stockLedger.value})` })
    .from(stockLedger)
    .where(and(eq(stockLedger.warehouseId, warehouseId), eq(stockLedger.productCode, productCode), isNull(stockLedger.serial)))
    .groupBy(stockLedger.locationId, stockLedger.itemKind);
  const qty = rows.reduce((s, r) => s.plus(r.qty), new Decimal(0));
  const value = rows.reduce((s, r) => s.plus(r.value), new Decimal(0));
  return { itemKind: (rows[0]?.itemKind ?? null) as StockItemKind | null, qty, value, locs: rows.map((r) => ({ locationId: r.locationId, qty: new Decimal(r.qty) })) };
}

/**
 * Dòng xuất kho (âm) cho một mã hàng theo số lượng: chia theo kệ, giá trị bình quân.
 * Trả thêm tổng giá trị xuất (dương) để ghi dòng nhập tương ứng.
 */
/** Khóa một mã ở một kho tới hết giao dịch: hai người cùng xuất món cuối thì người sau chờ rồi thấy hết hàng. */
export async function lockStock(q: Q, warehouseId: string, productCode: string) {
  await q.execute(sql`select pg_advisory_xact_lock(hashtext(${'stock:' + warehouseId + ':' + productCode}))`);
}

/** Khóa nhiều mã một lần theo thứ tự cố định (tránh hai đơn ghi mã đảo thứ tự kẹt khóa nhau). Gọi trước khi xuất từng dòng. */
export async function lockStocks(q: Q, warehouseId: string, productCodes: readonly string[]) {
  for (const c of [...new Set(productCodes)].sort()) await lockStock(q, warehouseId, c);
}

export async function issueLines(q: Q, warehouseId: string, productCode: string, qty: Decimal): Promise<{ lines: StockLine[]; value: Decimal; itemKind: StockItemKind }> {
  await lockStock(q, warehouseId, productCode);
  const s = await stockByLocation(q, warehouseId, productCode);
  const parts = s.itemKind ? allocate(qty, s.locs) : null;
  if (!parts || !s.itemKind) throw new DomainError('STOCK_NOT_ENOUGH', `Mã ${productCode}: trong kho còn ${s.qty.toString()}, không đủ ${qty.toString()}.`);
  const value = costOf(qty, s.qty, s.value);
  const values = splitValue(value, parts.map((p) => p.qty));
  return {
    itemKind: s.itemKind,
    value,
    lines: parts.map((p, i) => ({ warehouseId, locationId: p.locationId, itemKind: s.itemKind!, productCode, qty: p.qty.neg(), value: values[i]!.neg() })),
  };
}

/** Tồn một kho: theo mã (số, giá trị nếu được xem giá vốn) và danh sách serial. */
export async function warehouseStock(q: Q, warehouseId: string, o: { text?: string; withValue: boolean }) {
  const conds = [eq(stockLedger.warehouseId, warehouseId)];
  const t = o.text?.trim();
  if (t) conds.push(sql`(${stockLedger.productCode} ilike ${'%' + t + '%'} or ${stockLedger.serial} ilike ${'%' + t + '%'})`);
  const rows = await q
    .select({ productCode: stockLedger.productCode, itemKind: stockLedger.itemKind, serial: stockLedger.serial, qty: sql<string>`sum(${stockLedger.qty})`, value: sql<string>`sum(${stockLedger.value})` })
    .from(stockLedger)
    .where(and(...conds))
    .groupBy(stockLedger.productCode, stockLedger.itemKind, stockLedger.serial)
    .having(sql`sum(${stockLedger.qty}) <> 0`)
    .orderBy(asc(stockLedger.productCode), asc(stockLedger.serial));
  const by = new Map<string, { productCode: string; itemKind: string; qty: Decimal; value: Decimal; serials: string[] }>();
  for (const r of rows) {
    const g = by.get(r.productCode) ?? { productCode: r.productCode, itemKind: r.itemKind, qty: new Decimal(0), value: new Decimal(0), serials: [] };
    g.qty = g.qty.plus(r.qty);
    g.value = g.value.plus(r.value);
    if (r.serial) g.serials.push(r.serial);
    by.set(r.productCode, g);
  }
  return [...by.values()].map((g) => ({ productCode: g.productCode, itemKind: g.itemKind, qty: g.qty.toString(), serials: g.serials, ...(o.withValue ? { value: g.value.toFixed(0) } : {}) }));
}

/** Xe đang có trên sổ (tồn 1) theo chi nhánh của công ty. */
export async function vehiclesInStock(q: Q, companyId: string) {
  return q
    .select({ vin: stockLedger.serial, branchId: stockLedger.branchId })
    .from(stockLedger)
    .innerJoin(branches, eq(branches.id, stockLedger.branchId))
    .where(and(eq(branches.companyId, companyId), eq(stockLedger.itemKind, 'vehicle')))
    .groupBy(stockLedger.serial, stockLedger.branchId)
    .having(sql`sum(${stockLedger.qty}) > 0`) as Promise<{ vin: string; branchId: string }[]>;
}

/** Tồn phụ tùng (không theo serial) của chi nhánh, trừ kho xác và kho Đang chuyển. */
export async function partsOnHand(q: Q, branchId: string) {
  const rows = await q
    .select({ productCode: stockLedger.productCode, qty: sql<string>`sum(${stockLedger.qty})` })
    .from(stockLedger)
    .innerJoin(warehouses, eq(warehouses.id, stockLedger.warehouseId))
    .where(and(eq(stockLedger.branchId, branchId), isNull(stockLedger.serial), inArray(stockLedger.itemKind, ['part', 'accessory']), ne(warehouses.kind, 'scrap'), ne(warehouses.kind, 'in_transit')))
    .groupBy(stockLedger.productCode);
  return new Map(rows.map((r) => [r.productCode, new Decimal(r.qty)]));
}

/** Bán quầy trừ trả lại (BL, TH và chứng từ hủy của chúng) theo mã, từ ngày `since`: phần DMS không biết (W10). */
export async function posNetSince(q: Q, branchId: string, since: Date) {
  const rows = await q
    .select({ productCode: stockLedger.productCode, qty: sql<string>`-sum(${stockLedger.qty})` })
    .from(stockLedger)
    .innerJoin(documents, eq(documents.id, stockLedger.docId))
    .where(and(eq(stockLedger.branchId, branchId), isNull(stockLedger.serial), inArray(documents.docType, ['BL', 'TH']), gte(stockLedger.txnTime, since)))
    .groupBy(stockLedger.productCode);
  return new Map(rows.map((r) => [r.productCode, new Decimal(r.qty)]).filter(([, v]) => !(v as Decimal).isZero()) as [string, Decimal][]);
}

/** Xuất 4 tuần gần nhất theo mã (không tính chuyển kho), cho lịch đếm mã bán chạy. */
export async function outflow4w(q: Q, warehouseId: string, now: Date) {
  const since = new Date(now.getTime() - 28 * 86_400_000);
  const rows = await q
    .select({ productCode: stockLedger.productCode, qty: sql<string>`-sum(${stockLedger.qty})` })
    .from(stockLedger)
    .innerJoin(documents, eq(documents.id, stockLedger.docId))
    .where(and(eq(stockLedger.warehouseId, warehouseId), lt(stockLedger.qty, '0'), gt(stockLedger.txnTime, since), ne(documents.docType, 'TRF'), isNull(stockLedger.serial)))
    .groupBy(stockLedger.productCode);
  return rows.map((r) => ({ productCode: r.productCode, qty: new Decimal(r.qty) }));
}

/** Thẻ xe/pin + nơi đang ở + lịch sử sổ kho. */
export async function serialCard(q: Q, companyId: string, serial: string) {
  const [card] = await q.select().from(serialUnits).where(and(eq(serialUnits.companyId, companyId), eq(serialUnits.serial, serial)));
  const history = await q
    .select({ docNo: documents.docNo, docType: documents.docType, txnTime: stockLedger.txnTime, warehouseId: stockLedger.warehouseId, warehouse: warehouses.name, qty: stockLedger.qty })
    .from(stockLedger)
    .innerJoin(documents, eq(documents.id, stockLedger.docId))
    .innerJoin(warehouses, eq(warehouses.id, stockLedger.warehouseId))
    .where(eq(stockLedger.serial, serial))
    .orderBy(asc(stockLedger.txnTime), asc(stockLedger.lineNo));
  if (!card && !history.length) throw new DomainError('SERIAL_NOT_FOUND', `Không có ${serial} trong phần mềm.`, 404);
  const at = await whereIsSerial(q, serial);
  return { card: card ?? null, inStock: at ? { warehouseId: at.warehouseId, branchId: at.branchId } : null, history };
}

/** W26: thẻ kho một mã hàng trong một kho: từng lần nhập / xuất, tồn sau mỗi lần (như Thẻ kho KiotViet). */
export async function stockCard(q: Q, warehouseId: string, productCode: string) {
  const rows = await q
    .select({ docNo: documents.docNo, docType: documents.docType, txnTime: stockLedger.txnTime, qty: stockLedger.qty, serial: stockLedger.serial })
    .from(stockLedger)
    .innerJoin(documents, eq(documents.id, stockLedger.docId))
    .where(and(eq(stockLedger.warehouseId, warehouseId), eq(stockLedger.productCode, productCode)))
    .orderBy(asc(stockLedger.txnTime), asc(stockLedger.lineNo))
    .limit(2000);
  let bal = new Decimal(0);
  return rows.map((r) => {
    bal = bal.plus(r.qty);
    return { ...r, balance: bal.toString() };
  });
}

/** Kho của cả công ty (chọn kho nhận khi chuyển), kèm kệ đang dùng (đếm xoay vòng). Kho chi nhánh đang chọn lên trước. */
/** W26: mỗi chi nhánh có Kho quà tặng (tạo lần đầu cần dùng). Trả id kho quà của chi nhánh. */
export async function ensureGiftWarehouses(q: Q, companyId: string) {
  await q.execute(sql`
    insert into warehouses (branch_id, kind, name)
    select b.id, 'gift', 'Kho quà tặng' from branches b
    where b.company_id = ${companyId} and not exists (select 1 from warehouses w where w.branch_id = b.id and w.kind = 'gift')
    on conflict do nothing`);
}

/** W26: kho theo mục đích của chi nhánh: 'showroom' = Kho xe, 'main' = Kho phụ tùng, 'gift' = Kho quà tặng. */
export async function branchWarehouse(q: Q, branchId: string, kind: 'main' | 'showroom' | 'gift') {
  const pick = async () => (await q.select({ id: warehouses.id }).from(warehouses).where(and(eq(warehouses.branchId, branchId), eq(warehouses.kind, kind))).orderBy(asc(warehouses.createdAt)).limit(1))[0];
  let w = await pick();
  if (!w && kind === 'gift') {
    const [b] = await q.select({ companyId: branches.companyId }).from(branches).where(eq(branches.id, branchId));
    if (b) await ensureGiftWarehouses(q, b.companyId);
    w = await pick();
  }
  if (!w) throw new DomainError('WAREHOUSE_NOT_FOUND', `Chi nhánh chưa có ${kind === 'showroom' ? 'Kho xe' : kind === 'gift' ? 'Kho quà tặng' : 'Kho phụ tùng'}.`);
  return w.id;
}

/** Tồn một mã (không serial) trong một kho. */
export async function qtyIn(q: Q, warehouseId: string, productCode: string) {
  const [r] = await q.select({ s: sql<string>`coalesce(sum(${stockLedger.qty}), 0)` }).from(stockLedger).where(and(eq(stockLedger.warehouseId, warehouseId), eq(stockLedger.productCode, productCode), isNull(stockLedger.serial)));
  return new Decimal(r!.s);
}

export async function companyWarehouses(q: Q, companyId: string, branchId: string) {
  await ensureGiftWarehouses(q, companyId);
  const ws = await q
    .select({ id: warehouses.id, branchId: warehouses.branchId, branchName: branches.name, dealerCode: branches.dmsDealerCode, kind: warehouses.kind, name: warehouses.name })
    .from(warehouses)
    .innerJoin(branches, eq(branches.id, warehouses.branchId))
    .where(eq(branches.companyId, companyId))
    .orderBy(asc(branches.dmsDealerCode), asc(warehouses.name));
  const locs = ws.length
    ? await q.select({ id: locations.id, warehouseId: locations.warehouseId, code: locations.code }).from(locations).where(and(inArray(locations.warehouseId, ws.map((w) => w.id)), eq(locations.active, true))).orderBy(asc(locations.code))
    : [];
  return ws
    .map((w) => ({ ...w, mine: w.branchId === branchId, locations: locs.filter((l) => l.warehouseId === w.id).map((l) => ({ id: l.id, code: l.code })) }))
    .sort((a, b) => Number(b.mine) - Number(a.mine));
}
