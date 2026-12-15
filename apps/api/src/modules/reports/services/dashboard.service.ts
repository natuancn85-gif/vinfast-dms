/**
 * W26 — Tổng quan (anh dặn: tổng quan bán xe, đồ, theo nhân viên bán, chi nhánh; tham khảo trang Tổng quan app kiot-dvnn).
 * Kỳ tính theo ngày giờ Việt Nam. Bán xe tính theo ngày chốt đơn (đơn chưa hủy); bán quầy theo hóa đơn chưa hủy;
 * xưởng theo ngày đóng lệnh (phần khách trả); tiền thu = tiền vào − tiền ra qua két và ngân hàng.
 */
import { sql } from 'drizzle-orm';
import type { Db } from '@vin/db';
import { Decimal } from '@vin/shared';

const D = (v: string | null | undefined) => new Decimal(v ?? '0').toFixed(0);

export async function dashboard(db: Db, p: { branchIds: string[]; from: string; to: string; sellerOnly?: string }) {
  if (!p.branchIds.length) return null;
  const ids = sql.join(p.branchIds.map((b) => sql`${b}::uuid`), sql`, `);
  const inRange = (col: ReturnType<typeof sql>) => sql`(${col} at time zone 'Asia/Ho_Chi_Minh')::date between ${p.from}::date and ${p.to}::date`;
  const vs = (await db.execute<{ n: string; veh: string; extras: string }>(sql`
    select count(*)::text n, coalesce(sum(total - extras_total), 0)::text veh, coalesce(sum(extras_total), 0)::text extras
    from vehicle_sales where branch_id in (${ids}) and status <> 'cancelled' and ${inRange(sql`created_at`)}`)).rows[0]!;
  const delivered = (await db.execute<{ n: string }>(sql`
    select count(*)::text n from vehicle_sales where branch_id in (${ids}) and status = 'delivered' and ${inRange(sql`delivered_at`)}`)).rows[0]!;
  const pos = (await db.execute<{ n: string; s: string }>(sql`
    select count(*)::text n, coalesce(sum(total), 0)::text s from retail_sales where branch_id in (${ids}) and status = 'posted' and ${inRange(sql`created_at`)}`)).rows[0]!;
  // Kiểm tra 13/12 (vòng 3, lỗi 6): khách trả hàng (chứng từ TH) phải trừ khỏi doanh số bán đồ, tính theo ngày trả.
  const thAmt = sql`(select coalesce(sum(ml.amount), 0) from money_ledger ml where ml.doc_id = th.id and ml.account in ('revenue_retail', 'vat_output'))`;
  const returned = (cond: ReturnType<typeof sql>) => sql`coalesce((select sum(${thAmt}) from documents th where th.doc_type = 'TH' and ${cond}), 0)`;
  const ret = (await db.execute<{ s: string }>(sql`select ${returned(sql`th.branch_id in (${ids}) and ${inRange(sql`th.created_at`)}`)}::text s`)).rows[0]!;
  const ro = (await db.execute<{ n: string; s: string }>(sql`
    select count(*)::text n, coalesce(sum(customer_total), 0)::text s from repair_orders where branch_id in (${ids}) and closed_at is not null and ${inRange(sql`closed_at`)}`)).rows[0]!;
  const cash = (await db.execute<{ cash: string; bank: string }>(sql`
    select coalesce(sum(case when direction = 'in' then amount else -amount end) filter (where method = 'cash'), 0)::text cash,
           coalesce(sum(case when direction = 'in' then amount else -amount end) filter (where method = 'bank'), 0)::text bank
    from payments where branch_id in (${ids}) and source not in ('deposit_bank', 'vf_payment')
      and not exists (select 1 from documents rd join documents ro on ro.id = rd.reverses_id where rd.id = payments.doc_id and ro.doc_type = 'TV')
      and ${inRange(sql`created_at`)}`)).rows[0]!;
  // W40 (Gemini vòng 9): tính cả dòng sửa hình thức (dòng đảo hình thức cũ + dòng hình thức mới) để tiền mặt / chuyển khoản đúng như sổ quỹ.

  const daily = await db.execute<{ day: string; veh: string; goods: string; ws: string }>(sql`
    with d as (select generate_series(${p.from}::date, ${p.to}::date, '1 day')::date as day)
    select to_char(d.day, 'YYYY-MM-DD') as day,
      coalesce((select sum(total - extras_total) from vehicle_sales v where v.branch_id in (${ids}) and v.status <> 'cancelled' and (v.created_at at time zone 'Asia/Ho_Chi_Minh')::date = d.day), 0)::text veh,
      coalesce((select sum(extras_total) from vehicle_sales v where v.branch_id in (${ids}) and v.status <> 'cancelled' and (v.created_at at time zone 'Asia/Ho_Chi_Minh')::date = d.day), 0)
        + coalesce((select sum(total) from retail_sales r where r.branch_id in (${ids}) and r.status = 'posted' and (r.created_at at time zone 'Asia/Ho_Chi_Minh')::date = d.day), 0)
        - ${returned(sql`th.branch_id in (${ids}) and (th.created_at at time zone 'Asia/Ho_Chi_Minh')::date = d.day`)} as goods,
      coalesce((select sum(customer_total) from repair_orders o where o.branch_id in (${ids}) and o.closed_at is not null and (o.closed_at at time zone 'Asia/Ho_Chi_Minh')::date = d.day), 0)::text ws
    from d order by d.day`);

  const byBranch = await db.execute<{ id: string; name: string; vehicles: string; veh: string; goods: string; ws: string }>(sql`
    select b.id, b.name,
      (select count(*) from vehicle_sales v where v.branch_id = b.id and v.status <> 'cancelled' and ${inRange(sql`v.created_at`)})::text vehicles,
      (select coalesce(sum(total - extras_total), 0) from vehicle_sales v where v.branch_id = b.id and v.status <> 'cancelled' and ${inRange(sql`v.created_at`)})::text veh,
      ((select coalesce(sum(extras_total), 0) from vehicle_sales v where v.branch_id = b.id and v.status <> 'cancelled' and ${inRange(sql`v.created_at`)})
        + (select coalesce(sum(total), 0) from retail_sales r where r.branch_id = b.id and r.status = 'posted' and ${inRange(sql`r.created_at`)})
        - ${returned(sql`th.branch_id = b.id and ${inRange(sql`th.created_at`)}`)})::text goods,
      (select coalesce(sum(customer_total), 0) from repair_orders o where o.branch_id = b.id and o.closed_at is not null and ${inRange(sql`o.closed_at`)})::text ws
    from branches b where b.id in (${ids}) order by b.name`);

  const bySeller = await db.execute<{ id: string; name: string; vehicles: string; veh: string; goods: string }>(sql`
    with v as (
      select salesperson_id as uid, count(*) as vehicles, sum(total - extras_total) as veh, sum(extras_total) as goods
      from vehicle_sales where branch_id in (${ids}) and status <> 'cancelled' and ${inRange(sql`created_at`)} group by salesperson_id),
    r as (
      -- W40 (Gemini vòng 4): doanh số theo người bán (seller_id, như hoa hồng); chưa chọn người bán thì tính cho người lập.
      select coalesce(seller_id, created_by) as uid, sum(total) as goods from retail_sales where branch_id in (${ids}) and status = 'posted' and ${inRange(sql`created_at`)} group by 1),
    t as (
      select coalesce(rs.seller_id, rs.created_by) as uid, sum(${thAmt}) as back
      from documents th join retail_sales rs on rs.id::text = th.payload->>'saleId'
      where th.doc_type = 'TH' and th.branch_id in (${ids}) and ${inRange(sql`th.created_at`)} group by 1)
    select u.id, u.full_name as name, coalesce(v.vehicles, 0)::text vehicles, coalesce(v.veh, 0)::text veh, (coalesce(v.goods, 0) + coalesce(r.goods, 0) - coalesce(t.back, 0))::text goods
    from users u left join v on v.uid = u.id left join r on r.uid = u.id left join t on t.uid = u.id
    where v.uid is not null or r.uid is not null
    order by coalesce(v.vehicles, 0) desc, coalesce(v.veh, 0) + coalesce(v.goods, 0) + coalesce(r.goods, 0) desc`);

  const byModel = await db.execute<{ model: string; color: string | null; n: string; veh: string }>(sql`
    select model, color, count(*)::text n, coalesce(sum(total - extras_total), 0)::text veh
    from vehicle_sales where branch_id in (${ids}) and status <> 'cancelled' and ${inRange(sql`created_at`)}
    group by model, color order by count(*) desc, model limit 10`);

  const stock = await db.execute<{ model: string | null; n: string }>(sql`
    select coalesce(su.model, sl.product_code) as model, count(*)::text n from (
      select sl.serial, sl.product_code from stock_ledger sl join warehouses w on w.id = sl.warehouse_id
      where w.branch_id in (${ids}) and w.kind not in ('in_transit', 'scrap') and sl.item_kind = 'vehicle' and sl.serial is not null
      group by sl.serial, sl.product_code having sum(sl.qty) > 0) sl
    left join serial_units su on su.serial = sl.serial
    group by 1 order by count(*) desc`);

  const alerts = (await db.execute<{ n: string }>(sql`select count(*)::text n from alerts where branch_id in (${ids}) and resolved_at is null`)).rows[0]!;

  return {
    range: { from: p.from, to: p.to },
    kpis: {
      vehiclesOrdered: Number(vs.n),
      vehiclesDelivered: Number(delivered.n),
      vehicleRevenue: D(vs.veh),
      goodsRevenue: new Decimal(vs.extras).plus(pos.s).minus(ret.s).toFixed(0),
      goodsReturned: D(ret.s),
      posCount: Number(pos.n),
      workshopRevenue: D(ro.s),
      workshopCount: Number(ro.n),
      cashIn: D(cash.cash),
      bankIn: D(cash.bank),
      openAlerts: Number(alerts.n),
      vehiclesInStock: stock.rows.reduce((a, r) => a + Number(r.n), 0),
    },
    daily: daily.rows.map((r) => ({ day: r.day, vehicle: D(r.veh), goods: D(r.goods), workshop: D(r.ws) })),
    byBranch: byBranch.rows.map((r) => ({ id: r.id, name: r.name, vehicles: Number(r.vehicles), vehicle: D(r.veh), goods: D(r.goods), workshop: D(r.ws) })),
    // Kiểm tra 13/12 (vòng 4, lỗi 7): không được xem giao dịch của người khác thì bảng theo người bán chỉ có dòng của mình.
    bySeller: bySeller.rows.filter((r) => !p.sellerOnly || r.id === p.sellerOnly).map((r) => ({ id: r.id, name: r.name, vehicles: Number(r.vehicles), vehicle: D(r.veh), goods: D(r.goods) })),
    byModel: byModel.rows.map((r) => ({ model: r.model, color: r.color, count: Number(r.n), vehicle: D(r.veh) })),
    stockByModel: stock.rows.map((r) => ({ model: r.model ?? '?', count: Number(r.n) })),
  };
}
