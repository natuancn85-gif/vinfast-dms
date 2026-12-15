/** Danh sách khách, lịch sử, nhóm; xóa thông tin cá nhân (tách từ cash.service.ts ở W51 vòng 5, tiêu chí 4.11). */
import { eq, sql } from 'drizzle-orm';
import { customers, decryptPii, encryptPii, type Db, type Tx } from '@vin/db';
import { Decimal } from '@vin/shared';
import { DomainError } from '../../../common/domain-error.js';
import { audit } from '../../platform/index.js';
import { companyOf } from '../../catalog/index.js';

import { companyOfBranch, getCustomer, likeAny } from './cash.service.js';

type Q = Db | Tx;

/** Danh sách khách (mới nhất trước): tìm theo tên / SĐT / CCCD, lọc nhóm; kèm số xe đã mua, tổng mua, nợ. */
/**
 * Danh sách khách. W29: ô tìm khớp mọi thông tin của khách (tên, SĐT, SĐT phụ, CCCD, email, công ty, mã số thuế, khu vực,
 * địa chỉ cũ, nguồn, nhóm, giới tính, ghi chú, người tạo) và số xe đã mua. Lọc nhóm, giới tính, khu vực, ngày tạo.
 */
export async function listCustomers(q: Q, branchId: string, o: { text?: string; group?: string; gender?: string; area?: string; from?: string; to?: string; owner?: string; mineOnly?: string; limit?: number; phoneOk?: boolean }) {
  const companyId = await companyOfBranch(q, branchId);
  const t = (o.text ?? '').trim();
  const digits = t.replace(/\D/g, '');
  const like = `%${t.replace(/[\\%_]/g, (x) => '\\' + x)}%`;
  const conds = [sql`c.company_id = ${companyId}`];
  if (t)
    conds.push(sql`(concat_ws(' ', c.code, c.name, ${o.phoneOk === false ? sql`null, null, null` : sql`c.phone, c.sub_phone`}, c.email, c.company_name, c.tax_code, c.area, c.address, c.province, c.ward, c.source, c.group_name, c.gender, c.note, c.facebook, u.full_name, u.username, ow.full_name, ow.username) ilike ${like}
      ${o.phoneOk === false ? sql`or c.phone = ${digits} or c.phone = ${'0' + digits.replace(/^(84|0)/, '')}` : sql``}
      ${digits.length === 12 ? sql`or c.id_no = ${encryptPii(digits)}` : sql``}
      ${o.phoneOk !== false && digits.length >= 4 && digits.length === t.replace(/[\s.]/g, '').length ? sql`or c.phone like ${'%' + digits + '%'} or c.sub_phone like ${'%' + digits + '%'}` : sql``}
      or exists (select 1 from vehicle_sales v where v.customer_id = c.id and v.vin ilike ${like}))`);
  if (o.group) conds.push(sql`c.group_name = ${o.group}`);
  if (o.mineOnly) conds.push(sql`(c.owner_user_id is null or c.owner_user_id = ${o.mineOnly}::uuid)`);
  if (o.owner) conds.push(o.owner === '-' ? sql`c.owner_user_id is null` : sql`c.owner_user_id = ${o.owner}::uuid`);
  if (o.gender) conds.push(sql`c.gender = ${o.gender}`);
  if (o.area) conds.push(sql`c.area ilike ${likeAny(o.area)}`);
  if (o.from) conds.push(sql`(c.created_at at time zone 'Asia/Ho_Chi_Minh')::date >= ${o.from}::date`);
  if (o.to) conds.push(sql`(c.created_at at time zone 'Asia/Ho_Chi_Minh')::date <= ${o.to}::date`);
  const rows = await q.execute<Record<string, string | null>>(sql`
    select c.id, c.code, c.name, c.phone, c.group_name, c.province, c.source, c.created_at, c.gender, c.area, c.id_no, u.full_name as created_by_name, c.owner_user_id, coalesce(ow.full_name, ow.username) owner_name,
      (select count(*) from vehicle_sales v where v.customer_id = c.id and v.status <> 'cancelled')::text vehicles,
      ((select coalesce(sum(total), 0) from vehicle_sales v where v.customer_id = c.id and v.status <> 'cancelled')
        + (select coalesce(sum(total), 0) from retail_sales r where r.customer_id = c.id and r.status = 'posted')
        -- Kiểm tra 14/12 (vòng 23, lỗi 1): trừ hàng khách đã trả lại (chứng từ TH), như màn Hóa đơn. Trước: trả hàng rồi "tổng mua" vẫn nguyên.
        - (select coalesce(sum(ml.amount), 0) from retail_sales r join documents d on d.doc_type = 'TH' and d.status <> 'cancelled' and d.payload->>'saleId' = r.id::text
            join money_ledger ml on ml.doc_id = d.id and ml.account in ('revenue_retail', 'vat_output') where r.customer_id = c.id and r.status = 'posted')
        + (select coalesce(sum(customer_total), 0) from repair_orders o where o.customer_id = c.id and o.closed_at is not null))::text spent,
      (select coalesce(sum(amount), 0) from money_ledger m where m.account = 'ar_customer' and m.partner = c.id::text)::text debt
    from customers c left join users u on u.id = c.created_by left join users ow on ow.id = c.owner_user_id
    where ${sql.join(conds, sql` and `)}
    order by c.created_at desc limit ${Math.min(o.limit ?? 100, 500)}`);
  return rows.rows.map((r) => ({ id: r.id, code: r.code, name: r.name, phone: r.phone, groupName: r.group_name, province: r.province, source: r.source, createdAt: r.created_at, gender: r.gender, area: r.area, idNo: r.id_no ? decryptPii(r.id_no) : null, createdByName: r.created_by_name, ownerUserId: r.owner_user_id, ownerName: r.owner_name, vehicles: Number(r.vehicles), spent: new Decimal(r.spent ?? '0').toFixed(0), debt: new Decimal(r.debt ?? '0').toFixed(0) }));
}

/** Lịch sử mua của một khách: xe, hàng quầy, sửa chữa (mới nhất trước). */
export async function customerHistory(q: Q, branchId: string, id: string, scope?: { branchIds: string[]; mineOnly?: string }) {
  await getCustomer(q, branchId, id);
  // Kiểm tra 13/12 (vòng 6, lỗi 5): chỉ giao dịch ở chi nhánh người xem có vai trò; tắt cờ "xem giao dịch người khác" thì chỉ giao dịch của mình.
  const br = (col: ReturnType<typeof sql>) => (scope ? sql`and ${col} in (${sql.join([...scope.branchIds, '00000000-0000-0000-0000-000000000000'].map((b) => sql`${b}::uuid`), sql`, `)})` : sql``);
  const me = scope?.mineOnly;
  const rows = await q.execute<{ kind: string; id: string; at: string; title: string; amount: string; status: string }>(sql`
    select 'vehicle' kind, v.id, v.created_at at, concat(v.model, coalesce(' · ' || v.color, ''), coalesce(' · ' || v.vin, '')) title, v.total::text amount, v.status::text status
      from vehicle_sales v where v.customer_id = ${id} ${br(sql`v.branch_id`)} ${me ? sql`and (v.created_by = ${me} or v.salesperson_id = ${me})` : sql``}
    union all
    select 'pos', r.id, r.created_at, coalesce(d.doc_no, 'Bán quầy'), r.total::text, r.status::text
      from retail_sales r left join documents d on d.id = r.doc_id where r.customer_id = ${id} ${br(sql`r.branch_id`)} ${me ? sql`and (r.created_by = ${me} or r.seller_id = ${me})` : sql``}
    union all
    select 'workshop', o.id, o.opened_at, concat(o.ro_no, ' · ', coalesce(o.plate_no, o.vin)), coalesce(o.customer_total, 0)::text, o.status::text
      from repair_orders o where o.customer_id = ${id} ${br(sql`o.branch_id`)} ${me ? sql`and o.advisor_id = ${me}` : sql``}
    order by 3 desc limit 200`);
  return rows.rows;
}

export async function customerGroups(q: Q, branchId: string) {
  const companyId = await companyOfBranch(q, branchId);
  const rows = await q.execute<{ g: string; n: string }>(sql`select group_name g, count(*)::text n from customers where company_id = ${companyId} and group_name is not null group by 1 order by 1`);
  return rows.rows.map((r) => ({ name: r.g, count: Number(r.n) }));
}


/**
 * W51 vòng 4 (tiêu chí 1.25, NĐ 13/2023): xóa thông tin cá nhân khi khách yêu cầu.
 * Giữ dòng khách và mã KH (chứng từ, công nợ, bảo hành vẫn trỏ được: Luật Kế toán giữ chứng từ 10 năm),
 * xóa SĐT, CCCD, ngày sinh, giới tính, email, địa chỉ, Facebook, ghi chú; tên thay bằng "Khách đã xóa thông tin".
 * Tổ chức (có mã số thuế) giữ tên + MST vì cần cho hóa đơn. Nhật ký chỉ ghi các ô đã xóa và lý do, không ghi giá trị cũ.
 */
export async function anonymizeCustomer(db: Db, branchId: string, id: string, reason: string, actor: string) {
  if (reason.trim().length < 5) throw new DomainError('REASON_REQUIRED', 'Ghi lý do xóa thông tin (ví dụ: khách yêu cầu ngày …).');
  return db.transaction(async (tx) => {
    const [old] = await tx.select().from(customers).where(eq(customers.id, id)).for('update');
    if (!old || old.companyId !== (await companyOf(tx, branchId))) throw new DomainError('NOT_FOUND', 'Không tìm thấy khách.', 404);
    const org = old.customerType === 'Tổ chức' && !!old.taxCode;
    const set = {
      name: org ? old.name : `Khách đã xóa thông tin (${old.code ?? 'không mã'})`,
      phone: null, subPhone: null, idNo: null, birthDate: null, gender: null, email: null,
      address: null, province: null, ward: null, area: null, facebook: null, note: null,
      ...(org ? {} : { taxCode: null, companyName: null }),
    };
    await tx.update(customers).set(set).where(eq(customers.id, id));
    const cleared = Object.keys(set).filter((k) => (old as Record<string, unknown>)[k] != null && k !== 'name');
    await audit(tx, { actor, action: 'anonymize', entity: 'customers', entityId: id, after: { cleared, reason: reason.trim() } });
    return { id, cleared };
  });
}
