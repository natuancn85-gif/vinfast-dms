/**
 * W39 — Nhà cung cấp như KiotViet (docs/kiotviet/CAU-TRUC.md): danh mục dùng chung toàn công ty, mã NCC tự sinh,
 * tìm theo mã / tên / SĐT, lọc nhóm, nợ hiện tại, trạng thái. Công nợ NCC đọc từ sổ tiền (`ap_supplier`, partner `supplier:<id>`):
 * nhập hàng ghi Có (tăng nợ), phiếu chi trả NCC ghi Nợ (giảm nợ). Không sửa số dư trực tiếp.
 */
import { and, desc, eq, sql } from 'drizzle-orm';
import { decryptPii, suppliers, type Db, type Tx } from '@vin/db';
import { Decimal, type SupplierIn } from '@vin/shared';
import { DomainError } from '../../../common/domain-error.js';
import { companyOf } from '../../catalog/index.js';
import { audit } from '../../platform/index.js';

type Q = Db | Tx;
export const supplierPartner = (id: string) => `supplier:${id}`;

const clean = (v: string | undefined) => (v === undefined ? undefined : v.trim() || null);

function values(d: SupplierIn) {
  return {
    name: d.name.trim(),
    phone: clean(d.phone),
    email: clean(d.email),
    address: clean(d.address),
    province: clean(d.province),
    ward: clean(d.ward),
    groupName: clean(d.groupName),
    companyName: clean(d.companyName),
    taxCode: clean(d.taxCode),
    idNo: clean(d.idNo),
    note: clean(d.note),
    ...(d.active !== undefined ? { active: d.active } : {}),
  };
}

async function assertUnique(q: Q, companyId: string, d: SupplierIn, selfId?: string) {
  const code = d.code?.trim().toUpperCase();
  const phone = d.phone?.trim();
  const r = await q.execute<{ id: string; code: string; phone: string | null; name: string }>(sql`
    select id, code, phone, name from suppliers where company_id = ${companyId} and id is distinct from ${selfId ?? null}::uuid
      and (${code ? sql`code = ${code}` : sql`false`} or ${phone ? sql`phone = ${phone}` : sql`false`})`);
  const hit = r.rows[0];
  if (!hit) return;
  if (code && hit.code === code) throw new DomainError('SUPPLIER_CODE_TAKEN', `Mã ${code} đã dùng cho NCC «${hit.name}».`, 409);
  throw new DomainError('SUPPLIER_PHONE_TAKEN', `Số điện thoại ${phone} đã có ở NCC «${hit.name}» (${hit.code}).`, 409);
}

export async function createSupplier(db: Db, p: { branchId: string; userId: string; actor: string; dto: SupplierIn }) {
  return db.transaction(async (tx) => {
    const companyId = await companyOf(tx, p.branchId);
    await assertUnique(tx, companyId, p.dto);
    const code = p.dto.code?.trim().toUpperCase();
    const [s] = await tx
      .insert(suppliers)
      .values({ companyId, ...(code ? { code } : {}), ...values(p.dto), createdBranchId: p.branchId, createdBy: p.userId })
      .returning();
    await audit(tx, { actor: p.actor, action: 'create', entity: 'suppliers', entityId: s!.id, after: { code: s!.code, name: s!.name } });
    return s!;
  });
}

export async function updateSupplier(db: Db, p: { branchId: string; id: string; actor: string; dto: SupplierIn }) {
  return db.transaction(async (tx) => {
    const companyId = await companyOf(tx, p.branchId);
    const old = await getSupplier(tx, companyId, p.id);
    await assertUnique(tx, companyId, p.dto, p.id);
    const code = p.dto.code?.trim().toUpperCase();
    const [s] = await tx
      .update(suppliers)
      .set({ ...(code ? { code } : {}), ...values(p.dto) })
      .where(eq(suppliers.id, p.id))
      .returning();
    await audit(tx, { actor: p.actor, action: 'update', entity: 'suppliers', entityId: p.id, before: old, after: s });
    return s!;
  });
}

/**
 * Kiểm tra 13/12 (vòng 2, lỗi 5): phiếu nhập gõ tên NCC tay (không chọn trong danh mục) → tìm NCC cùng tên của công ty, chưa có thì
 * tạo mới. Công nợ luôn ghi theo NCC trong danh mục (trước: ghi theo tên gõ tay, không hiện ở Nhà cung cấp, không trả được).
 */
export async function ensureSupplierByName(tx: Tx, p: { companyId: string; name: string; branchId: string; userId: string }) {
  const name = p.name.trim();
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'supplier-name:' + p.companyId + ':' + name.toLowerCase()}))`);
  const [old] = await tx.select().from(suppliers).where(and(eq(suppliers.companyId, p.companyId), sql`lower(${suppliers.name}) = lower(${name})`)).orderBy(desc(suppliers.active)).limit(1);
  if (old) return old;
  const [r] = await tx.insert(suppliers).values({ companyId: p.companyId, name, createdBranchId: p.branchId, createdBy: p.userId }).returning();
  return r!;
}

export async function getSupplier(q: Q, companyId: string, id: string) {
  const [s] = await q.select().from(suppliers).where(and(eq(suppliers.id, id), eq(suppliers.companyId, companyId)));
  if (!s) throw new DomainError('SUPPLIER_NOT_FOUND', 'Không tìm thấy nhà cung cấp.', 404);
  return s;
}

/** Nợ hiện tại phải trả NCC (dương = đại lý còn nợ NCC). */
export async function supplierDebt(q: Q, id: string) {
  const r = await q.execute<{ s: string }>(sql`select coalesce(-sum(amount), 0)::text s from money_ledger where account = 'ap_supplier' and partner = ${supplierPartner(id)}`);
  return new Decimal(r.rows[0]!.s);
}

/** Danh sách NCC kèm Nợ cần trả hiện tại, Tổng mua (giá trị các lần nhập), người tạo, chi nhánh tạo. */
export async function listSuppliers(db: Db, branchId: string) {
  const companyId = await companyOf(db, branchId);
  const r = await db.execute<Record<string, unknown>>(sql`
    -- Kiểm tra 14/12 (vòng 20, lỗi 1): Tổng mua tính cả dòng đảo của phiếu nhập đã hủy (chứng từ đảo cùng loại GRN, số dương);
    -- trước chỉ cộng dòng âm nên phiếu nhập đã hủy vẫn nằm trong Tổng mua.
    with m as (
      select partner, -sum(amount) debt, -sum(amount) filter (where d.doc_type = 'GRN') bought, max(m.txn_time) last_at
      from money_ledger m join documents d on d.id = m.doc_id
      where m.account = 'ap_supplier' and m.partner like 'supplier:%' group by partner)
    select s.*, b.name branch_name, coalesce(u.full_name, u.username) created_by_name,
      coalesce(m.debt, 0)::text debt, coalesce(m.bought, 0)::text bought, m.last_at
    from suppliers s left join branches b on b.id = s.created_branch_id left join users u on u.id = s.created_by
      left join m on m.partner = 'supplier:' || s.id
    where s.company_id = ${companyId} order by s.created_at desc`);
  return r.rows.map((x) => ({
    id: x.id as string,
    code: x.code as string,
    name: x.name as string,
    phone: x.phone as string | null,
    email: x.email as string | null,
    address: x.address as string | null,
    province: x.province as string | null,
    ward: x.ward as string | null,
    groupName: x.group_name as string | null,
    companyName: x.company_name as string | null,
    taxCode: x.tax_code as string | null,
    idNo: x.id_no ? decryptPii(x.id_no as string) : null,
    note: x.note as string | null,
    active: x.active as boolean,
    branchName: x.branch_name as string | null,
    createdByName: x.created_by_name as string | null,
    createdAt: x.created_at as string,
    debt: new Decimal(x.debt as string).toFixed(0),
    totalBought: new Decimal(x.bought as string).toFixed(0),
    lastAt: (x.last_at as string | null) ?? null,
  }));
}

/** Tab "Nợ cần trả NCC": từng chứng từ ghi vào công nợ NCC (mã phiếu, thời gian, loại, giá trị, dư nợ sau dòng). */
export async function supplierLedger(db: Db, branchId: string, id: string) {
  const companyId = await companyOf(db, branchId);
  await getSupplier(db, companyId, id);
  const r = await db.execute<{ doc_no: string; doc_type: string; txn_time: string; amount: string; memo: string | null; branch: string }>(sql`
    select d.doc_no, d.doc_type, m.txn_time, (-m.amount)::text amount, m.memo, b.name branch
    from money_ledger m join documents d on d.id = m.doc_id join branches b on b.id = m.branch_id
    where m.account = 'ap_supplier' and m.partner = ${supplierPartner(id)} order by m.txn_time, d.doc_no`);
  let bal = new Decimal(0);
  return r.rows.map((x) => {
    bal = bal.plus(x.amount);
    return { docNo: x.doc_no, docType: x.doc_type, at: x.txn_time, amount: new Decimal(x.amount).toFixed(0), memo: x.memo, branch: x.branch, balance: bal.toFixed(0) };
  });
}
