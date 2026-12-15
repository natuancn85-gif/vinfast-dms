/**
 * W28 — trang Hàng hóa (anh dặn: như màn Hàng hóa KiotViet). Một trang gồm hàng của mọi kho trong chi nhánh, nút chọn từng kho
 * hoặc tất cả kho. Cột: mã hàng, mã vạch, tên, nhóm hàng, loại hàng, thương hiệu, giá bán, giá vốn, tồn kho (từng kho),
 * vị trí, định mức tồn, nhà cung cấp, trạng thái, thời gian tạo. Ô tìm: mọi thông tin gắn với hàng (mã, mã vạch, tên, tên DMS,
 * nhóm, thương hiệu, vị trí, nhà cung cấp, loại xe, màu, ghi chú, số khung / số máy / serial đang trong kho).
 */
import { sql, type SQL } from 'drizzle-orm';
import { itemGroups, type Db } from '@vin/db';
import { Decimal, ITEM_KINDS, type ItemKind } from '@vin/shared';
import { eq, asc } from 'drizzle-orm';
import { companyOf, ensureGroup, pricesAt } from './catalog.service.js';

export interface ProductQuery {
  branchId: string;
  q?: string;
  warehouseId?: string;
  /** W43: tính tồn theo warehouseId nhưng vẫn hiện mã chưa từng vào kho đó (phiếu nhập hàng: mã mới tạo). */
  anyItem?: boolean;
  kinds?: ItemKind[];
  groupName?: string;
  brand?: string;
  supplier?: string;
  location?: string;
  stock?: 'in' | 'out' | 'below' | 'above';
  status?: 'active' | 'inactive' | 'all';
  createdFrom?: string;
  createdTo?: string;
  gift?: '1' | '0';
  limit?: number;
  offset?: number;
  /** W30: kèm giá ở các bảng giá này (cột bảng giá ở Thiết lập giá). */
  bookIds?: string[];
  /** W31: ô tìm trên cột (Tìm mã hàng, Tìm tên hàng) ở Thiết lập giá. */
  code?: string;
  name?: string;
}

const like = (s: string) => `%${s.trim().replace(/[\\%_]/g, (c) => '\\' + c)}%`;

// eslint-disable-next-line complexity -- nợ kỹ thuật W51 (docs/no-ky-thuat.md)
export async function listProducts(db: Db, p: ProductQuery) {
  const companyId = await companyOf(db, p.branchId);
  const scope = p.warehouseId ? sql`w.id = ${p.warehouseId}::uuid and w.branch_id = ${p.branchId}` : sql`w.branch_id = ${p.branchId} and w.kind <> 'in_transit'`;
  const conds: SQL[] = [sql`i.company_id = ${companyId}`, sql`i.kind <> 'labor'`];
  if ((p.status ?? 'active') === 'active') conds.push(sql`i.active`);
  else if (p.status === 'inactive') conds.push(sql`not i.active`);
  if (p.kinds?.length) conds.push(sql`i.kind::text in (${sql.join(p.kinds.map((k) => sql`${k}`), sql`, `)})`);
  // Chọn một kho: chỉ hàng đã từng có trong kho đó (như chọn chi nhánh trên KiotViet). Tất cả các kho: mọi mã.
  if (p.warehouseId && !p.anyItem) conds.push(sql`exists (select 1 from stock_ledger z where z.warehouse_id = ${p.warehouseId}::uuid and z.product_code = i.product_code)`);
  if (p.gift === '1') conds.push(sql`i.is_gift`);
  if (p.gift === '0') conds.push(sql`not i.is_gift`);
  if (p.groupName) conds.push(p.groupName === '-' ? sql`i.group_name is null` : sql`i.group_name = ${p.groupName}`);
  if (p.brand) conds.push(sql`i.brand = ${p.brand}`);
  if (p.location?.trim()) conds.push(sql`i.location ilike ${like(p.location)}`);
  if (p.supplier) conds.push(sql`x.supplier = ${p.supplier}`);
  if (p.createdFrom) conds.push(sql`(i.created_at at time zone 'Asia/Ho_Chi_Minh')::date >= ${p.createdFrom}::date`);
  if (p.createdTo) conds.push(sql`(i.created_at at time zone 'Asia/Ho_Chi_Minh')::date <= ${p.createdTo}::date`);
  if (p.stock === 'in') conds.push(sql`s.qty > 0`);
  if (p.stock === 'out') conds.push(sql`s.qty <= 0`);
  if (p.stock === 'below') conds.push(sql`i.min_stock is not null and s.qty < i.min_stock`);
  if (p.stock === 'above') conds.push(sql`i.max_stock is not null and s.qty > i.max_stock`);
  if (p.code?.trim()) conds.push(sql`i.product_code ilike ${like(p.code)}`);
  if (p.name?.trim()) conds.push(sql`(i.name ilike ${like(p.name)} or i.dms_name ilike ${like(p.name)})`);
  const t = p.q?.trim();
  if (t) {
    conds.push(sql`(concat_ws(' ', i.product_code, i.name, i.dms_name, i.dms_category, i.group_name, i.brand, i.location, x.supplier, i.model, i.color, i.note, i.uom, array_to_string(i.barcodes, ' ')) ilike ${like(t)}
      or exists (select 1 from serial_units su where su.company_id = i.company_id and su.product_code = i.product_code
        and (su.serial ilike ${like(t)} or su.engine_no ilike ${like(t)})))`);
  }
  const base = sql`
    from items i
    left join lateral (
      select coalesce(sum(t.q), 0) as qty, coalesce(sum(t.v), 0) as value, coalesce(jsonb_object_agg(t.name, t.q) filter (where t.q <> 0), '{}'::jsonb) as by_wh
      from (select w.name, sum(z.qty) q, sum(z.value) v from stock_ledger z join warehouses w on w.id = z.warehouse_id
        where ${scope} and z.product_code = i.product_code group by w.name) t) s on true
    left join lateral (
      select coalesce(i.supplier, (select r.supplier from receipt_lines l join receipts r on r.id = l.receipt_id
        where l.product_code = i.product_code and r.supplier is not null and not l.voided order by r.created_at desc limit 1),
        case when i.source = 'dms' then 'VinFast' end) as supplier) x on true
    left join lateral (
      select l.unit_cost as last_cost from receipt_lines l join receipts r on r.id = l.receipt_id
      -- Kiểm tra 14/12 (vòng 21, lỗi 2): bỏ dòng của phiếu nhập đã hủy (trước: nhập nhầm giá rồi hủy, "giá nhập gần nhất" vẫn hiện giá nhầm).
      where l.product_code = i.product_code and r.branch_id = ${p.branchId} and l.unit_cost > 0 and not l.voided order by r.created_at desc limit 1) lc on true
    where ${sql.join(conds, sql` and `)}`;
  const limit = Math.min(Math.max(p.limit ?? 50, 1), 500);
  const [rows, total] = await Promise.all([
    db.execute<Record<string, unknown>>(sql`
      select i.id, i.kind, i.product_code, i.name, i.dms_name, i.uom, i.model, i.color, i.is_gift, i.barcodes, i.vat_rate, i.source, i.active,
        i.group_name, i.brand, i.location, i.home_warehouse, i.min_stock::text, i.max_stock::text, i.note, i.created_at, i.tracking,
        x.supplier, s.qty::text as qty, s.value::text as value, s.by_wh, lc.last_cost::text as last_cost
      ${base} order by i.kind, i.product_code limit ${limit} offset ${Math.max(p.offset ?? 0, 0)}`),
    db.execute<{ n: number; qty: string; value: string }>(sql`select count(*)::int n, coalesce(sum(greatest(s.qty, 0)), 0)::text qty, coalesce(sum(greatest(s.value, 0)), 0)::text value ${base}`),
  ]);
  const ids = rows.rows.map((r) => r.id as string);
  const prices = await pricesAt(db, ids, { branchId: p.branchId, at: new Date() });
  const bookPrices = new Map<string, Record<string, string>>();
  if (p.bookIds?.length && ids.length) {
    const bp = await db.execute<{ item_id: string; book_id: string; price: string }>(sql`
      select bi.item_id, bi.book_id, bi.price::text price from price_book_items bi join price_books b on b.id = bi.book_id
      where b.company_id = ${companyId} and bi.book_id in (${sql.join(p.bookIds.map((b) => sql`${b}::uuid`), sql`, `)})
        and bi.item_id in (${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)})`);
    for (const r of bp.rows) bookPrices.set(r.item_id, { ...(bookPrices.get(r.item_id) ?? {}), [r.book_id]: new Decimal(r.price).toFixed(0) });
  }
  const list = rows.rows.map((r) => {
    const qty = new Decimal((r.qty as string) ?? '0');
    const value = new Decimal((r.value as string) ?? '0');
    return {
      id: r.id as string,
      kind: r.kind as ItemKind,
      productCode: r.product_code as string,
      name: r.name as string,
      dmsName: r.dms_name as string | null,
      uom: r.uom as string | null,
      model: r.model as string | null,
      color: r.color as string | null,
      isGift: r.is_gift as boolean,
      barcodes: r.barcodes as string[],
      vatRate: r.vat_rate as number | null,
      source: r.source as string,
      tracking: r.tracking as string,
      active: r.active as boolean,
      groupName: r.group_name as string | null,
      brand: r.brand as string | null,
      location: r.location as string | null,
      homeWarehouse: r.home_warehouse as string | null,
      supplier: r.supplier as string | null,
      minStock: r.min_stock as string | null,
      maxStock: r.max_stock as string | null,
      note: r.note as string | null,
      createdAt: r.created_at as string,
      retailPrice: prices.get(r.id as string)?.toFixed(0) ?? null,
      bookPrices: bookPrices.get(r.id as string) ?? {},
      onHand: qty.toString(),
      cost: qty.gt(0) ? value.div(qty).toFixed(0) : null,
      /** W31: giá nhập cuối (đơn giá phiếu nhập gần nhất ở chi nhánh). */
      lastCost: r.last_cost ? new Decimal(r.last_cost as string).toFixed(0) : null,
      byWarehouse: r.by_wh as Record<string, number>,
    };
  });
  const tt = total.rows[0]!;
  return { rows: list, total: tt.n, totalQty: new Decimal(tt.qty).toString(), totalValue: new Decimal(tt.value).toFixed(0) };
}

/** Giá trị lọc có sẵn: nhóm hàng (kèm số mã), thương hiệu, nhà cung cấp, vị trí. */
export async function productFilters(db: Db, branchId: string) {
  const companyId = await companyOf(db, branchId);
  const groups = await db.execute<{ name: string; n: number }>(sql`
    select g.name, (select count(*)::int from items i where i.company_id = g.company_id and i.group_name = g.name) n from item_groups g where g.company_id = ${companyId}
    union select i.group_name, count(*)::int from items i where i.company_id = ${companyId} and i.group_name is not null
      and not exists (select 1 from item_groups g where g.company_id = i.company_id and g.name = i.group_name) group by i.group_name
    order by 1`);
  const distinct = async (col: SQL) => (await db.execute<{ v: string }>(sql`select distinct ${col} v from items i where i.company_id = ${companyId} and ${col} is not null order by 1`)).rows.map((r) => r.v);
  const suppliers = await db.execute<{ v: string }>(sql`
    select distinct v from (select i.supplier v from items i where i.company_id = ${companyId}
      union select r.supplier from receipts r join branches b on b.id = r.branch_id where b.company_id = ${companyId}
      union select 'VinFast') z where v is not null order by 1`);
  return { groups: groups.rows, brands: await distinct(sql`i.brand`), locations: await distinct(sql`i.location`), suppliers: suppliers.rows.map((r) => r.v), kinds: ITEM_KINDS.filter((k) => k !== 'labor') };
}

export async function listGroups(db: Db, branchId: string) {
  const companyId = await companyOf(db, branchId);
  return db.select({ id: itemGroups.id, name: itemGroups.name }).from(itemGroups).where(eq(itemGroups.companyId, companyId)).orderBy(asc(itemGroups.name));
}

export async function createGroup(db: Db, branchId: string, name: string) {
  const companyId = await companyOf(db, branchId);
  await ensureGroup(db, companyId, name);
  return { name: name.trim() };
}
