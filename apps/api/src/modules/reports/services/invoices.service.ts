/**
 * W27 — Hóa đơn (anh dặn: bỏ "Đơn bán xe", làm mục Hóa đơn ghi nhận toàn bộ hóa đơn; tìm được theo mọi thông tin trên hóa đơn,
 * tham khảo màn Hóa đơn KiotViet / app kiot-dvnn). Gộp: đơn bán xe, hóa đơn bán đồ (bán lẻ), lệnh sửa chữa.
 * Ô tìm chung khớp: mã hóa đơn, khách (tên, SĐT, SĐT phụ, CCCD), hàng (mã, tên), loại xe, màu, số khung, số máy, biển số,
 * người bán, mã giao dịch chuyển khoản, tài khoản nhận, số HĐĐT, ghi chú, số tiền. Ô lọc riêng như KiotViet: thời gian, loại,
 * trạng thái, hình thức trả, tài khoản nhận, người bán, và từng ô: mã hóa đơn, khách, hàng, số khung / biển số, mã giao dịch.
 */
import { sql, type SQL } from 'drizzle-orm';
import { encryptPii, type Db } from '@vin/db';
import { Decimal } from '@vin/shared';

/** W29: nhóm trạng thái như KiotViet: Hoàn thành / Đang xử lý / Đã hủy. */
export const INVOICE_STATUS_GROUPS = { done: ['delivered', 'posted', 'closed'], open: ['ordered', 'vin_matched', 'draft', 'quoted', 'in_progress', 'done'], cancelled: ['cancelled'] } as const;
export type InvoiceStatusGroup = keyof typeof INVOICE_STATUS_GROUPS;

export interface InvoiceQuery {
  branchId: string;
  /** W29: lọc nhiều chi nhánh (đã kiểm quyền ở controller); trống = chi nhánh đang chọn. */
  branchIds?: string[];
  kinds?: ('vehicle' | 'goods' | 'workshop')[];
  groups?: InvoiceStatusGroup[];
  /** Trạng thái trả hàng: 'no' = không trả hàng, 'yes' = có trả hàng. */
  returned?: 'yes' | 'no';
  methods?: ('cash' | 'bank' | 'debt')[];
  creatorId?: string;
  q?: string;
  from?: string;
  to?: string;
  kind?: 'vehicle' | 'goods' | 'workshop';
  status?: string;
  method?: 'cash' | 'bank' | 'debt';
  bankAccountId?: string;
  sellerId?: string;
  no?: string;
  customer?: string;
  product?: string;
  vehicle?: string;
  bankRef?: string;
  limit?: number;
  /**
   * Có quyền xem SĐT khách. Kiểm tra 13/12 (vòng 3, lỗi 3): không có quyền thì ô tìm không khớp theo MỘT ĐOẠN số điện thoại / CCCD
   * (gõ dần từng số sẽ dò ra số đang bị che), chỉ khớp khi gõ đủ số — như ô tìm khách (W43).
   */
  phoneOk?: boolean;
}

const like = (s: string) => `%${s.trim().replace(/[\\%_]/g, (c) => '\\' + c)}%`;

// eslint-disable-next-line complexity -- nợ kỹ thuật W51 (docs/no-ky-thuat.md)
export async function listInvoices(db: Db, p: InvoiceQuery) {
  const conds: SQL[] = [sql`true`];
  const add = (col: SQL, v?: string) => {
    if (v?.trim()) conds.push(sql`${col} ilike ${like(v)}`);
  };
  if (p.from) conds.push(sql`(i.at at time zone 'Asia/Ho_Chi_Minh')::date >= ${p.from}::date`);
  if (p.to) conds.push(sql`(i.at at time zone 'Asia/Ho_Chi_Minh')::date <= ${p.to}::date`);
  if (p.kind) conds.push(sql`i.kind = ${p.kind}`);
  if (p.kinds?.length) conds.push(sql`i.kind in (${sql.join(p.kinds.map((k) => sql`${k}`), sql`, `)})`);
  if (p.groups?.length) {
    const st = p.groups.flatMap((g) => INVOICE_STATUS_GROUPS[g]);
    conds.push(sql`i.status in (${sql.join(st.map((s) => sql`${s}`), sql`, `)})`);
  }
  if (p.returned === 'yes') conds.push(sql`ret.nos is not null`);
  if (p.returned === 'no') conds.push(sql`ret.nos is null`);
  if (p.methods?.length)
    conds.push(
      sql`(${sql.join(
        p.methods.map((m) => (m === 'debt' ? sql`(i.total > i.paid + i.fin and i.status <> 'cancelled')` : sql`exists (select 1 from payments x where x.ref_id = i.id and x.direction = 'in' and x.method = ${m})`)),
        sql` or `,
      )})`,
    );
  if (p.creatorId) conds.push(sql`i.cid = ${p.creatorId}::uuid`);
  if (p.status) conds.push(sql`i.status = ${p.status}`);
  if (p.method === 'debt') conds.push(sql`i.total > i.paid + i.fin and i.status <> 'cancelled'`);
  else if (p.method) conds.push(sql`exists (select 1 from payments x where x.ref_id = i.id and x.direction = 'in' and x.method = ${p.method})`);
  if (p.bankAccountId) conds.push(sql`exists (select 1 from payments x where x.ref_id = i.id and x.bank_account_id = ${p.bankAccountId}::uuid)`);
  if (p.sellerId) conds.push(sql`i.uid = ${p.sellerId}::uuid`);
  add(sql`concat_ws(' ', i.no, ret.nos)`, p.no);
  const phoneOk = p.phoneOk !== false;
  const exact = (v: string) => v.trim().replace(/[.\s-]/g, '');
  // W51: CCCD mã hóa khi lưu: chỉ tìm đúng đủ 12 số.
  const idExact = (v: string | undefined) => (v && /^\d{12}$/.test(exact(v)) ? sql` or c.id_no = ${encryptPii(exact(v))}` : sql``);
  if (phoneOk && p.customer?.trim()) conds.push(sql`(concat_ws(' ', c.code, c.name, c.phone, c.sub_phone, c.company_name) ilike ${like(p.customer)}${idExact(p.customer)})`);
  else if (p.customer?.trim())
    conds.push(sql`(concat_ws(' ', c.code, c.name, c.company_name) ilike ${like(p.customer)} or c.phone = ${exact(p.customer)} or c.sub_phone = ${exact(p.customer)}${idExact(p.customer)})`);
  add(sql`i.items`, p.product);
  add(sql`i.vehicle`, p.vehicle);
  add(sql`pay.refs`, p.bankRef);
  const q = p.q?.trim();
  if (q) {
    const digits = q.replace(/[.\s,đ₫]/g, '');
    // Mã KH (KH000123) chỉ khớp khi gõ có chữ: gõ đuôi số khung không lẫn sang mã khách.
    conds.push(sql`((${/[a-z]/i.test(q)} and c.code ilike ${like(q)}) or concat_ws(' ', i.no, ret.nos, i.title, i.items, i.vehicle, i.note, c.name, ${phoneOk ? sql`c.phone, c.sub_phone,` : sql``} c.company_name, u.full_name, pay.refs, pay.accounts, i.total::text) ilike ${like(q)}
      or (${digits} ~ '^[0-9]{4,}$' and (i.total::text like ${digits + '%'} or ${phoneOk ? sql`c.phone like ${'%' + digits + '%'}` : sql`c.phone = ${digits} or c.sub_phone = ${digits}`})${idExact(digits)}))`);
  }
  const ids = p.branchIds?.length ? p.branchIds : [p.branchId];
  const inB = (col: SQL) => sql`${col} in (${sql.join(ids.map((b) => sql`${b}::uuid`), sql`, `)})`;
  const cte = sql`
    with i as (
      select 'vehicle' as kind, v.id, v.created_at as at, 'XE' || upper(substr(v.id::text, 1, 6)) as no, v.customer_id, v.salesperson_id as uid, v.created_by as cid, v.branch_id,
        -- Kiểm tra 14/12 (vòng 18, lỗi 2): phần đơn vị trả góp trả (W47) không phải khách nợ: tách cột riêng, không tính vào "Còn nợ".
        v.total, v.paid, v.finance_amount as fin, v.status::text as status, v.discount + v.vf_discount as discount,
        concat_ws(' · ', v.model, v.color) as title,
        concat_ws(' ', v.product_code, v.model, v.color, v.battery_service,
          (select string_agg(concat_ws(' ', e->>'productCode', e->>'name'), ' ') from jsonb_array_elements(coalesce(v.extras, '[]'::jsonb)) e)) as items,
        concat_ws(' ', v.vin, (select su.engine_no from serial_units su where su.serial = v.vin limit 1)) as vehicle,
        v.cancel_reason as note
      from vehicle_sales v where ${inB(sql`v.branch_id`)}
      union all
      select 'goods', r.id, r.created_at, coalesce(d.doc_no, 'BL' || upper(substr(r.id::text, 1, 6))), r.customer_id, coalesce(r.seller_id, r.created_by), r.created_by, r.branch_id,
        r.total, r.paid, 0::numeric, r.status::text, r.discount,
        (select string_agg(l.name || case when l.qty <> 1 then ' x' || trim_scale(l.qty)::text else '' end, ', ') from retail_sale_lines l where l.sale_id = r.id),
        (select string_agg(l.product_code || ' ' || l.name, ' ') from retail_sale_lines l where l.sale_id = r.id),
        null, concat_ws(' ', r.invoice_no, r.cancel_reason)
      from retail_sales r left join documents d on d.id = r.doc_id where ${inB(sql`r.branch_id`)}
      union all
      select 'workshop', o.id, coalesce(o.closed_at, o.opened_at), o.ro_no, o.customer_id, o.advisor_id, o.advisor_id, o.branch_id,
        coalesce(o.customer_total, o.total_amount, 0), coalesce(o.paid, 0), 0::numeric, o.status::text,
        (select coalesce(sum(l.discount), 0) from repair_order_lines l where l.ro_id = o.id and l.pay_type = 'customer'),
        concat_ws(' · ', o.service_type, o.plate_no),
        concat_ws(' ', o.service_type, o.dms_ro_no, (select string_agg(l.product_code || ' ' || l.name, ' ') from repair_order_lines l where l.ro_id = o.id)),
        concat_ws(' ', o.vin, o.plate_no),
        concat_ws(' ', o.note, o.cancel_reason)
      from repair_orders o where ${inB(sql`o.branch_id`)}
    )`;
  const from = sql`
    from i
    left join customers c on c.id = i.customer_id
    left join users u on u.id = i.uid
    left join users cu on cu.id = i.cid
    left join branches b on b.id = i.branch_id
    left join lateral (select string_agg(d.doc_no, ', ' order by d.created_at) as nos,
        coalesce(sum((select coalesce(sum(ml.amount), 0) from money_ledger ml where ml.doc_id = d.id and ml.account in ('revenue_retail', 'vat_output'))), 0) as amt
      from documents d where d.doc_type = 'TH' and i.kind = 'goods' and d.payload->>'saleId' = i.id::text) ret on true
    left join lateral (
      select coalesce(sum(x.amount) filter (where x.method = 'cash' and x.direction = 'in'), 0) - coalesce(sum(x.amount) filter (where x.method = 'cash' and x.direction = 'out'), 0) as cash,
        coalesce(sum(x.amount) filter (where x.method = 'bank' and x.direction = 'in'), 0) - coalesce(sum(x.amount) filter (where x.method = 'bank' and x.direction = 'out'), 0) as bank,
        string_agg(distinct x.bank_ref, ' ') as refs,
        string_agg(distinct concat_ws(' ', a.bank_name, a.account_no), ', ') filter (where a.id is not null) as accounts
      from payments x left join bank_accounts a on a.id = x.bank_account_id where x.ref_id = i.id) pay on true
    where ${sql.join(conds, sql` and `)}`;
  const limit = Math.min(Math.max(p.limit ?? 200, 1), 500);
  const rows = await db.execute<Record<string, string | null>>(sql`${cte}
    select i.kind, i.id, i.at, i.no, i.title, i.total::text as total, i.paid::text as paid, i.fin::text as financed, i.status, i.vehicle, i.discount::text as discount,
      c.id as customer_id, c.code as customer_code, c.name as customer_name, c.phone as customer_phone, u.full_name as seller, cu.full_name as creator, b.name as branch_name, ret.nos as return_nos, ret.amt::text as returned,
      pay.cash::text as cash, pay.bank::text as bank, pay.refs, pay.accounts
    ${from}
    order by i.at desc
    limit ${limit}`);
  // Kiểm tra 13/12 (vòng 3, lỗi 8): dòng tổng tính trên TOÀN BỘ hóa đơn khớp bộ lọc, không chỉ các dòng đang hiện (tối đa 500).
  // Lỗi 6: trừ phần khách đã trả hàng khỏi tổng và khỏi "còn nợ".
  const agg = (
    await db.execute<Record<string, string | null>>(sql`${cte}
    select count(*)::text as n, coalesce(sum(i.total), 0)::text as total, coalesce(sum(i.discount), 0)::text as discount, coalesce(sum(i.paid), 0)::text as paid,
      coalesce(sum(ret.amt), 0)::text as returned, coalesce(sum(greatest(0, i.total - i.paid - i.fin - coalesce(ret.amt, 0))), 0)::text as due
    ${from} and i.status <> 'cancelled'`)
  ).rows[0]!;
  const list = rows.rows.map((r) => ({
    kind: r.kind as 'vehicle' | 'goods' | 'workshop',
    id: r.id!,
    at: r.at!,
    no: r.no!,
    title: r.title ?? '',
    vehicle: r.vehicle?.trim() || null,
    total: new Decimal(r.total ?? '0').toFixed(0),
    discount: new Decimal(r.discount ?? '0').toFixed(0),
    /** Tổng tiền hàng (trước giảm giá), như cột KiotViet. */
    gross: new Decimal(r.total ?? '0').plus(r.discount ?? '0').toFixed(0),
    customerCode: r.customer_code,
    creator: r.creator,
    branchName: r.branch_name,
    returnNos: r.return_nos,
    /** Tiền hàng khách đã trả lại (chứng từ TH). */
    returned: new Decimal(r.returned ?? '0').toFixed(0),
    paid: new Decimal(r.paid ?? '0').toFixed(0),
    /** W47: phần đơn vị trả góp trả (không phải khách nợ). */
    financed: new Decimal(r.financed ?? '0').toFixed(0),
    cash: new Decimal(r.cash ?? '0').toFixed(0),
    bank: new Decimal(r.bank ?? '0').toFixed(0),
    status: r.status!,
    customerId: r.customer_id,
    customerName: r.customer_name,
    customerPhone: r.customer_phone,
    seller: r.seller,
    bankRefs: r.refs,
    accounts: r.accounts,
  }));
  const D = (v: string | null | undefined) => new Decimal(v ?? '0');
  return {
    rows: list,
    /** Còn hóa đơn khớp bộ lọc chưa hiện (danh sách cắt ở `limit` dòng); dòng tổng vẫn tính đủ. */
    truncated: Number(agg.n) > list.filter((x) => x.status !== 'cancelled').length && list.length >= limit,
    summary: {
      count: Number(agg.n),
      total: D(agg.total).minus(D(agg.returned)).toFixed(0),
      gross: D(agg.total).plus(D(agg.discount)).toFixed(0),
      discount: D(agg.discount).toFixed(0),
      returned: D(agg.returned).toFixed(0),
      paid: D(agg.paid).toFixed(0),
      due: D(agg.due).toFixed(0),
    },
  };
}

/** Người bán có hóa đơn ở chi nhánh (ô lọc Người bán). */
export async function invoiceSellers(db: Db, branchId: string) {
  const r = await db.execute<{ id: string; name: string }>(sql`
    select distinct u.id, u.full_name as name from users u where u.id in (
      select salesperson_id from vehicle_sales where branch_id = ${branchId}
      union select created_by from vehicle_sales where branch_id = ${branchId}
      union select created_by from retail_sales where branch_id = ${branchId}
      union select seller_id from retail_sales where branch_id = ${branchId}
      union select ubr.user_id from user_branch_roles ubr join users au on au.id = ubr.user_id where ubr.branch_id = ${branchId} and au.active
      union select advisor_id from repair_orders where branch_id = ${branchId}) order by 2`);
  return r.rows;
}
