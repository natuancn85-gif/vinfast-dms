/** T04 — đọc tồn từ sổ kho (chỉ đọc; ghi sổ là việc của bộ ghi sổ). */
import { and, asc, desc, eq, gt, gte, inArray, isNull, lt, ne, sql } from 'drizzle-orm';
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
  const like = `%${(t ?? '').replace(/[\\%_]/g, (x) => '\\' + x)}%`; // W43: thoát \ % _ (gõ \ từng làm máy chủ lỗi)
  if (t) conds.push(sql`(${stockLedger.productCode} ilike ${like} or ${stockLedger.serial} ilike ${like})`);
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
    .orderBy(desc(stockLedger.txnTime), desc(stockLedger.lineNo))
    .limit(2000);
  // Kiểm tra 13/12 (vòng 3, lỗi 9): mã bán chạy quá 2000 dòng thì giữ 2000 dòng MỚI NHẤT (trước đây giữ 2000 dòng cũ nhất → không thấy
  // giao dịch gần đây, tồn cuối sai). Tồn chạy bắt đầu từ số dư trước dòng đầu tiên đang hiện.
  rows.reverse();
  const [t] = await q
    .select({ s: sql<string>`coalesce(sum(${stockLedger.qty}), 0)` })
    .from(stockLedger)
    .where(and(eq(stockLedger.warehouseId, warehouseId), eq(stockLedger.productCode, productCode)));
  let bal = rows.reduce((x, r) => x.minus(r.qty), new Decimal(t!.s));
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

/**
 * W35 (anh dặn): mọi chi nhánh có cùng danh sách kho. Kho nào có ở một chi nhánh mà chi nhánh khác thiếu thì thêm vào (cùng loại, cùng tên).
 * Tồn và thẻ kho vẫn tính riêng từng kho của từng chi nhánh (stock_ledger theo warehouse_id).
 */
export async function syncWarehouses(q: Q, companyId: string) {
  await ensureGiftWarehouses(q, companyId);
  await q.execute(sql`
    insert into warehouses (branch_id, kind, name)
    select b.id, t.kind, t.name from branches b
    cross join (select distinct w.kind, w.name from warehouses w join branches b2 on b2.id = w.branch_id where b2.company_id = ${companyId}) t
    where b.company_id = ${companyId} and not exists (select 1 from warehouses w where w.branch_id = b.id and w.name = t.name)
    on conflict do nothing`);
}

/** W35: thêm kho mới: tạo cùng lúc ở mọi chi nhánh của công ty, tên không trùng. */
export async function createWarehouseAll(q: Q, companyId: string, dto: { name: string; kind: string }) {
  const dup = await q.execute(sql`select 1 from warehouses w join branches b on b.id = w.branch_id where b.company_id = ${companyId} and lower(w.name) = lower(${dto.name}) limit 1`);
  if (dup.rows.length) throw new DomainError('WAREHOUSE_NAME_TAKEN', `Đã có kho "${dto.name}".`, 409);
  const r = await q.execute<{ id: string }>(sql`
    insert into warehouses (branch_id, kind, name)
    select b.id, ${dto.kind}::warehouse_kind, ${dto.name} from branches b where b.company_id = ${companyId} returning id`);
  return { name: dto.name, kind: dto.kind, branches: r.rows.length };
}

/** W35: danh sách kho chung (một dòng một tên kho), kèm số chi nhánh có kho đó. */
export async function warehouseTypes(q: Q, companyId: string) {
  await syncWarehouses(q, companyId);
  const r = await q.execute<{ kind: string; name: string; n: number }>(sql`
    select w.kind, w.name, count(*)::int n from warehouses w join branches b on b.id = w.branch_id
    where b.company_id = ${companyId} group by w.kind, w.name
    order by case w.kind when 'main' then 1 when 'showroom' then 2 when 'gift' then 3 when 'consignment' then 4 when 'scrap' then 5 else 6 end, w.name`);
  return r.rows.map((x) => ({ kind: x.kind, name: x.name, branches: x.n }));
}

export async function companyWarehouses(q: Q, companyId: string, branchId: string) {
  await syncWarehouses(q, companyId);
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

/**
 * W36 (anh dặn, kiểu KiotViet): thẻ kho một mã hàng ở một chi nhánh, gồm mọi kho của chi nhánh:
 * mọi chứng từ nhập, xuất, bán, trả, chuyển, hủy, kiểm kho đã ghi sổ. Tồn cuối tính dồn cho cả chi nhánh và cho từng kho.
 */
export async function itemCard(q: Q, branchId: string, productCode: string, o: { warehouse?: string; withValue: boolean; limit?: number }) {
  const r = await q.execute<{ doc_no: string; doc_type: string; txn_time: Date; qty: string; value: string; serial: string | null; warehouse: string; reason: string | null }>(sql`
    select d.doc_no, d.doc_type, sl.txn_time, sl.qty::text qty, sl.value::text value, sl.serial, w.name warehouse, d.reason
    from stock_ledger sl join documents d on d.id = sl.doc_id join warehouses w on w.id = sl.warehouse_id
    where sl.branch_id = ${branchId} and sl.product_code = ${productCode}
    order by sl.txn_time, d.doc_no, sl.line_no`);
  let bal = new Decimal(0);
  const byWh = new Map<string, Decimal>();
  const all = r.rows.map((x) => {
    bal = bal.plus(x.qty);
    const w = (byWh.get(x.warehouse) ?? new Decimal(0)).plus(x.qty);
    byWh.set(x.warehouse, w);
    return {
      docNo: x.doc_no,
      docType: x.doc_type,
      txnTime: x.txn_time,
      warehouse: x.warehouse,
      serial: x.serial,
      qty: new Decimal(x.qty).toString(),
      unitCost: o.withValue && !new Decimal(x.qty).isZero() ? new Decimal(x.value).div(x.qty).abs().toFixed(0) : null,
      balance: bal.toString(),
      whBalance: w.toString(),
      note: x.reason,
    };
  });
  const rows = (o.warehouse ? all.filter((x) => x.warehouse === o.warehouse) : all).reverse();
  return { total: rows.length, rows: rows.slice(0, Math.min(o.limit ?? 200, 1000)) };
}

/** W36: tồn một mã ở mọi chi nhánh, từng kho (kể cả kho đang 0), kèm tổng chi nhánh. */
export async function itemStockAll(q: Q, companyId: string, productCode: string) {
  await syncWarehouses(q, companyId);
  const r = await q.execute<{ branch_id: string; branch: string; warehouse: string; kind: string; qty: string }>(sql`
    select b.id branch_id, b.name branch, w.name warehouse, w.kind, coalesce(sum(sl.qty), 0)::text qty
    from branches b join warehouses w on w.branch_id = b.id
    left join stock_ledger sl on sl.warehouse_id = w.id and sl.product_code = ${productCode}
    where b.company_id = ${companyId} and w.kind <> 'in_transit'
    group by b.id, b.name, b.dms_dealer_code, w.name, w.kind order by b.dms_dealer_code, w.name`);
  const out = new Map<string, { branchId: string; branch: string; total: string; warehouses: { name: string; kind: string; qty: string }[] }>();
  for (const x of r.rows) {
    const b = out.get(x.branch_id) ?? { branchId: x.branch_id, branch: x.branch, total: '0', warehouses: [] };
    b.warehouses.push({ name: x.warehouse, kind: x.kind, qty: new Decimal(x.qty).toString() });
    b.total = new Decimal(b.total).plus(x.qty).toString();
    out.set(x.branch_id, b);
  }
  return [...out.values()];
}

/**
 * W46 (anh dặn): màn Tìm phụ tùng, giống Tìm xe. Mỗi mã phụ tùng / phụ kiện / hàng ngoài đang bán của công ty,
 * kèm tồn ở từng chi nhánh (mọi kho trừ Đang chuyển và Kho hủy). Không giá vốn, không giá trị.
 */
export async function partsStockAll(q: Q, companyId: string) {
  const r = await q.execute<{ code: string; name: string; kind: string; grp: string | null; brand: string | null; location: string | null; stock: Record<string, string> | null }>(sql`
    with s as (
      select w.branch_id, sl.product_code, sum(sl.qty) qty
      from stock_ledger sl join warehouses w on w.id = sl.warehouse_id join branches b on b.id = w.branch_id
      where b.company_id = ${companyId} and w.kind not in ('in_transit', 'scrap') and sl.item_kind in ('part', 'accessory', 'external')
      group by w.branch_id, sl.product_code
      having sum(sl.qty) <> 0
    )
    select i.product_code code, i.name, i.kind, i.group_name grp, i.brand, i.location,
      (select jsonb_object_agg(s.branch_id, s.qty::text) from s where s.product_code = i.product_code) stock
    from items i
    where i.company_id = ${companyId} and i.active and i.kind in ('part', 'accessory', 'external')
    order by i.product_code`);
  return r.rows.map((x) => ({ productCode: x.code, name: x.name, kind: x.kind, groupName: x.grp, brand: x.brand, location: x.location, stock: Object.fromEntries(Object.entries(x.stock ?? {}).map(([k, v]) => [k, new Decimal(v).toString()])) }));
}
