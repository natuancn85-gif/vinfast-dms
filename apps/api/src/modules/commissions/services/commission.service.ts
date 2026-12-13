/**
 * W34 — Bảng hoa hồng (như KiotViet Nhân viên → Bảng hoa hồng), áp bảng cho nhân viên, báo doanh số và hoa hồng theo người bán.
 * Doanh số: hóa đơn bán đồ (trừ phần khách trả lại) và đơn bán xe chưa hủy (xe + hàng bán kèm), theo ngày lập, theo người bán trên hóa đơn.
 */
import { and, eq, inArray, sql } from 'drizzle-orm';
import { commissionRules, commissionTables, staffCommission, type Db, type Tx } from '@vin/db';
import { Decimal } from '@vin/shared';
import { DomainError } from '../../../common/domain-error.js';
import { companyOf } from '../../catalog/index.js';
import { audit, branchStaff } from '../../platform/index.js';
import { lineCommission, type Rule, type SoldLine } from './commission-rules.js';

type Q = Db | Tx;
interface Actor {
  id: string;
  username: string;
  branchId: string;
}

async function tableOf(q: Q, branchId: string, id: string) {
  const [t] = await q.select().from(commissionTables).where(eq(commissionTables.id, id));
  if (!t || t.companyId !== (await companyOf(q, branchId))) throw new DomainError('NOT_FOUND', 'Không thấy bảng hoa hồng.', 404);
  return t;
}

export async function listTables(q: Q, branchId: string) {
  const company = await companyOf(q, branchId);
  const r = await q.execute<{ id: string; name: string; active: boolean; note: string | null; rules: number; staff: number }>(sql`
    select t.id, t.name, t.active, t.note, (select count(*)::int from commission_rules r where r.table_id = t.id) rules,
      (select count(*)::int from staff_commission s join users u on u.id = s.user_id where s.table_id = t.id and u.active) staff
    from commission_tables t where t.company_id = ${company} order by t.active desc, t.created_at`);
  return r.rows;
}

export async function saveTable(db: Db, a: Actor, id: string | null, dto: { name: string; active?: boolean; note?: string }) {
  return db.transaction(async (tx) => {
    const company = await companyOf(tx, a.branchId);
    const [dup] = await tx.select({ id: commissionTables.id }).from(commissionTables).where(and(eq(commissionTables.companyId, company), sql`lower(${commissionTables.name}) = lower(${dto.name})`, id ? sql`${commissionTables.id} <> ${id}` : sql`true`));
    if (dup) throw new DomainError('COMMISSION_NAME_TAKEN', `Đã có bảng hoa hồng «${dto.name}».`, 409);
    if (id) {
      const old = await tableOf(tx, a.branchId, id);
      await tx.update(commissionTables).set({ name: dto.name, active: dto.active ?? old.active, note: dto.note ?? old.note }).where(eq(commissionTables.id, id));
      await audit(tx, { actor: a.username, action: 'commission_table_update', entity: 'commission_tables', entityId: id, before: old, after: dto });
      return { id };
    }
    const [t] = await tx.insert(commissionTables).values({ companyId: company, name: dto.name, note: dto.note ?? null }).returning();
    await audit(tx, { actor: a.username, action: 'commission_table_create', entity: 'commission_tables', entityId: t!.id, after: dto });
    return { id: t!.id };
  });
}

export async function tableRules(q: Q, branchId: string, ids: string[]) {
  if (!ids.length) return [];
  for (const id of ids) await tableOf(q, branchId, id);
  return q.select().from(commissionRules).where(inArray(commissionRules.tableId, ids));
}

/** Ghi mức hoa hồng (value trống = bỏ mức). Một dòng: mọi hàng, hoặc một nhóm, hoặc một mã. */
export async function saveRules(
  db: Db,
  a: Actor,
  tableId: string,
  rules: { groupName?: string | null; productCode?: string | null; kind: 'pct' | 'amount'; value: string | null }[],
) {
  return db.transaction(async (tx) => {
    await tableOf(tx, a.branchId, tableId);
    for (const r of rules) {
      const g = r.groupName?.trim() || null;
      const c = r.productCode?.trim() || null;
      if (g && c) throw new DomainError('VALIDATION_FAILED', 'Một mức chỉ theo nhóm hàng hoặc theo mã hàng.');
      if (r.value !== null && r.kind === 'pct' && new Decimal(r.value).gt(100)) throw new DomainError('VALIDATION_FAILED', 'Phần trăm hoa hồng tối đa 100%.');
      const where = and(eq(commissionRules.tableId, tableId), g ? eq(commissionRules.groupName, g) : sql`${commissionRules.groupName} is null`, c ? eq(commissionRules.productCode, c) : sql`${commissionRules.productCode} is null`);
      const [old] = await tx.select().from(commissionRules).where(where);
      if (r.value === null) {
        if (old) await tx.delete(commissionRules).where(eq(commissionRules.id, old.id));
      } else if (old) await tx.update(commissionRules).set({ kind: r.kind, value: r.value, updatedBy: a.id, updatedAt: new Date() }).where(eq(commissionRules.id, old.id));
      else await tx.insert(commissionRules).values({ tableId, groupName: g, productCode: c, kind: r.kind, value: r.value, updatedBy: a.id });
    }
    await audit(tx, { actor: a.username, action: 'commission_rules', entity: 'commission_tables', entityId: tableId, after: { rules } });
    return { ok: true };
  });
}

/** Nhân viên của chi nhánh và bảng hoa hồng đang áp. */
export async function staffTables(q: Q, branchId: string) {
  const staff = await branchStaff(q, branchId, true);
  const rows = staff.length ? await q.select().from(staffCommission).where(inArray(staffCommission.userId, staff.map((s) => s.id))) : [];
  const m = new Map(rows.map((r) => [r.userId, r.tableId]));
  return staff.map((s) => ({ ...s, tableId: m.get(s.id) ?? null }));
}

export async function setStaffTable(db: Db, a: Actor, userId: string, tableId: string | null) {
  return db.transaction(async (tx) => {
    if (!(await branchStaff(tx, a.branchId)).some((s) => s.id === userId)) throw new DomainError('NOT_FOUND', 'Không thấy nhân viên ở chi nhánh này.', 404);
    const [old] = await tx.select().from(staffCommission).where(eq(staffCommission.userId, userId));
    if (tableId) {
      await tableOf(tx, a.branchId, tableId);
      await tx.insert(staffCommission).values({ userId, tableId }).onConflictDoUpdate({ target: staffCommission.userId, set: { tableId, updatedAt: new Date() } });
    } else await tx.delete(staffCommission).where(eq(staffCommission.userId, userId));
    await audit(tx, { actor: a.username, action: 'commission_staff', entity: 'users', entityId: userId, before: { tableId: old?.tableId ?? null }, after: { tableId } });
    return { ok: true };
  });
}

/** Doanh số và hoa hồng theo người bán trong khoảng ngày (giờ Việt Nam). */
export async function commissionReport(q: Q, branchId: string, from: string, to: string) {
  const company = await companyOf(q, branchId);
  const lines = await q.execute<{ seller: string | null; doc: string; kind: string; at: string; product_code: string; name: string; qty: string; revenue: string; group_name: string | null }>(sql`
    with s as (
      select coalesce(r.seller_id, r.created_by) seller, coalesce(d.doc_no, 'BL') doc, 'goods' kind, r.created_at at, l.product_code, l.name,
        (l.qty - l.returned_qty) qty, case when l.qty = 0 then 0 else round(l.amount * (l.qty - l.returned_qty) / l.qty) end revenue
      from retail_sales r join retail_sale_lines l on l.sale_id = r.id left join documents d on d.id = r.doc_id
      where r.branch_id = ${branchId} and r.status = 'posted' and l.qty > l.returned_qty
        and (r.created_at at time zone 'Asia/Ho_Chi_Minh')::date between ${from}::date and ${to}::date
      union all
      select v.salesperson_id, 'XE' || upper(substr(v.id::text, 1, 6)), 'vehicle', v.delivered_at, v.product_code, concat_ws(' ', v.model, v.color), 1, v.total - v.extras_total
      from vehicle_sales v where v.branch_id = ${branchId} and v.status = 'delivered'
        and (v.delivered_at at time zone 'Asia/Ho_Chi_Minh')::date between ${from}::date and ${to}::date
      union all
      select v.salesperson_id, 'XE' || upper(substr(v.id::text, 1, 6)), 'vehicle', v.delivered_at, e->>'productCode', e->>'name', (e->>'qty')::numeric, (e->>'amount')::numeric
      from vehicle_sales v, jsonb_array_elements(coalesce(v.extras, '[]'::jsonb)) e
      where v.branch_id = ${branchId} and v.status = 'delivered' and e->>'kind' = 'accessory'
        and (v.delivered_at at time zone 'Asia/Ho_Chi_Minh')::date between ${from}::date and ${to}::date
    )
    select s.seller, s.doc, s.kind, s.at, s.product_code, s.name, s.qty::text qty, s.revenue::text revenue, i.group_name
    from s left join items i on i.product_code = s.product_code and i.company_id = ${company}
    order by s.at`);
  const staff = await q.execute<{ id: string; name: string; table_id: string | null; table_name: string | null }>(sql`
    select u.id, u.full_name name, sc.table_id, t.name table_name from users u left join staff_commission sc on sc.user_id = u.id left join commission_tables t on t.id = sc.table_id and t.active
    where u.id in (select distinct user_id from user_branch_roles where branch_id = ${branchId}) or u.id in (${sql.join(
      [...new Set(lines.rows.map((l) => l.seller).filter((x): x is string => !!x)), '00000000-0000-0000-0000-000000000000'].map((x) => sql`${x}::uuid`),
      sql`, `,
    )})`);
  const tables = [...new Set(staff.rows.map((s) => s.table_name && s.table_id).filter((x): x is string => !!x))];
  const rules = tables.length ? await q.select().from(commissionRules).where(inArray(commissionRules.tableId, tables)) : [];
  const rulesOf = (t: string | null) => (t ? rules.filter((r) => r.tableId === t) : []) as Rule[];
  const out = new Map<string, { sellerId: string | null; name: string; tableName: string | null; docs: Set<string>; revenue: Decimal; commission: Decimal; lines: { doc: string; kind: string; at: string; productCode: string; name: string; qty: string; revenue: string; rule: string; commission: string }[] }>();
  for (const l of lines.rows) {
    const s = staff.rows.find((x) => x.id === l.seller);
    const key = l.seller ?? '-';
    const g = out.get(key) ?? { sellerId: l.seller, name: s?.name ?? 'Chưa rõ người bán', tableName: s?.table_name ?? null, docs: new Set<string>(), revenue: new Decimal(0), commission: new Decimal(0), lines: [] };
    const sold: SoldLine = { productCode: l.product_code, groupName: l.group_name, qty: new Decimal(l.qty), revenue: new Decimal(l.revenue) };
    const c = lineCommission(rulesOf(s?.table_name ? s.table_id : null), sold);
    g.docs.add(l.doc);
    g.revenue = g.revenue.plus(sold.revenue);
    g.commission = g.commission.plus(c.amount);
    g.lines.push({
      doc: l.doc,
      kind: l.kind,
      at: new Date(l.at).toISOString(),
      productCode: l.product_code,
      name: l.name,
      qty: l.qty,
      revenue: sold.revenue.toFixed(0),
      rule: c.rule ? `${c.rule.productCode ? 'mã' : c.rule.groupName ? `nhóm ${c.rule.groupName}` : 'mọi hàng'}: ${c.rule.kind === 'pct' ? `${new Decimal(c.rule.value).toString()}%` : `${new Decimal(c.rule.value).toFixed(0)}đ/đv`}` : '',
      commission: c.amount.toFixed(0),
    });
    out.set(key, g);
  }
  return [...out.values()]
    .map((g) => ({ sellerId: g.sellerId, name: g.name, tableName: g.tableName, docs: g.docs.size, revenue: g.revenue.toFixed(0), commission: g.commission.toFixed(0), lines: g.lines }))
    .sort((a, b) => new Decimal(b.revenue).cmp(a.revenue));
}
