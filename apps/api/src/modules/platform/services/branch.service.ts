/**
 * W51 (anh dặn 16/12: "app chỉ có 2 chi nhánh cố định, không có phần tạo thêm chi nhánh"):
 * quản lý chi nhánh trong app (Cài đặt → Chi nhánh): thêm, sửa, ngừng hoạt động / mở lại. Chỉ người có quyền `branch.update`
 * (quyền chỉ chủ đại lý cấp được). Trước đây chi nhánh chỉ tạo bằng lệnh `cua-hang` khi cài máy chủ.
 *
 * - Chi nhánh mới thuộc công ty của chi nhánh đang làm việc, có đủ danh sách kho chung của công ty (W35).
 * - Người tạo được gán sẵn vai trò mình đang có ở chi nhánh hiện tại; mọi chủ đại lý (toàn quyền) của công ty được gán vai trò chủ,
 *   để chọn được chi nhánh mới ngay. Nhân viên khác thì phân ở Quản lý người dùng.
 * - Ngừng hoạt động: không xóa gì, chỉ không ai chọn được chi nhánh để làm việc. Chặn khi còn hàng tồn, tiền mặt trong quỹ,
 *   ca thu ngân đang mở, hoặc đang làm việc chính ở chi nhánh đó.
 */
import { and, eq, sql } from 'drizzle-orm';
import { branches, type Db } from '@vin/db';
import { ALL, type BranchIn } from '@vin/shared';
import { DomainError } from '../../../common/domain-error.js';
import { audit } from './audit.service.js';
import type { CurrentUser } from './auth.service.js';

type Q = Db | Parameters<Parameters<Db['transaction']>[0]>[0];

async function companyOf(q: Q, branchId: string) {
  const [b] = await q.select({ companyId: branches.companyId }).from(branches).where(eq(branches.id, branchId));
  if (!b) throw new DomainError('BRANCH_UNKNOWN', 'Không tìm thấy chi nhánh.', 404);
  return b.companyId;
}

/** Chi nhánh của công ty (cả chi nhánh đã ngừng), kèm số người dùng, số kho. */
export async function listBranches(db: Db, branchId: string) {
  const companyId = await companyOf(db, branchId);
  const r = await db.execute<{ id: string; dealer_code: string; name: string; has_workshop: boolean; cash_handover_method: string; active: boolean; created_at: Date; users: number; warehouses: number }>(sql`
    select b.id, b.dms_dealer_code dealer_code, b.name, b.has_workshop, b.cash_handover_method, b.active, b.created_at,
      (select count(distinct ubr.user_id)::int from user_branch_roles ubr join users u on u.id = ubr.user_id where ubr.branch_id = b.id and u.active) users,
      (select count(*)::int from warehouses w where w.branch_id = b.id) warehouses
    from branches b where b.company_id = ${companyId}
    order by b.active desc, b.dms_dealer_code`);
  return r.rows.map((x) => ({
    id: x.id,
    dealerCode: x.dealer_code,
    name: x.name,
    hasWorkshop: x.has_workshop,
    cashHandoverMethod: x.cash_handover_method,
    active: x.active,
    createdAt: x.created_at,
    users: x.users,
    warehouses: x.warehouses,
    current: x.id === branchId,
  }));
}

async function assertCodeFree(q: Q, dealerCode: string, exceptId?: string) {
  const [dup] = await q.select({ id: branches.id, name: branches.name }).from(branches).where(eq(branches.dmsDealerCode, dealerCode));
  if (dup && dup.id !== exceptId) throw new DomainError('BRANCH_CODE_TAKEN', `Mã đại lý ${dealerCode} đã dùng cho chi nhánh "${dup.name}".`, 409);
}

async function assertNameFree(q: Q, companyId: string, name: string, exceptId?: string) {
  const r = await q.execute<{ id: string }>(sql`select id from branches where company_id = ${companyId} and lower(name) = lower(${name})`);
  if (r.rows.some((x) => x.id !== exceptId)) throw new DomainError('BRANCH_NAME_TAKEN', `Đã có chi nhánh tên "${name}".`, 409);
}

export async function createBranch(db: Db, user: CurrentUser, branchId: string, dto: BranchIn) {
  return db.transaction(async (tx) => {
    const companyId = await companyOf(tx, branchId);
    await assertCodeFree(tx, dto.dealerCode);
    await assertNameFree(tx, companyId, dto.name);
    const [br] = await tx
      .insert(branches)
      .values({ companyId, dmsDealerCode: dto.dealerCode, name: dto.name, hasWorkshop: dto.hasWorkshop, cashHandoverMethod: dto.cashHandoverMethod ?? 'cash' })
      .returning();
    // Kho: đúng danh sách kho chung của công ty (Kho phụ tùng, Kho xe, Kho quà tặng, …), kể cả kho anh tự thêm.
    await tx.execute(sql`
      insert into warehouses (branch_id, kind, name)
      select ${br!.id}, t.kind, t.name from (select distinct w.kind, w.name from warehouses w join branches b on b.id = w.branch_id where b.company_id = ${companyId}) t
      on conflict do nothing`);
    // Người tạo: chép vai trò đang có ở chi nhánh hiện tại (kèm quyền tick riêng).
    await tx.execute(sql`
      insert into user_branch_roles (user_id, branch_id, role_id, extra_permissions)
      select user_id, ${br!.id}, role_id, extra_permissions from user_branch_roles where user_id = ${user.id} and branch_id = ${branchId}
      on conflict do nothing`);
    // Chủ đại lý (vai trò toàn quyền) ở bất kỳ chi nhánh nào của công ty: có vai trò đó ở chi nhánh mới.
    await tx.execute(sql`
      insert into user_branch_roles (user_id, branch_id, role_id)
      select distinct ubr.user_id, ${br!.id}::uuid, ubr.role_id from user_branch_roles ubr
        join roles r on r.id = ubr.role_id join branches b on b.id = ubr.branch_id join users u on u.id = ubr.user_id
      where b.company_id = ${companyId} and ${ALL} = any(r.permissions) and u.active
      on conflict do nothing`);
    await audit(tx, { actor: user.username, action: 'branch_create', entity: 'branches', entityId: br!.id, after: { ...dto, cashHandoverMethod: br!.cashHandoverMethod } });
    return { id: br!.id, dealerCode: br!.dmsDealerCode, name: br!.name, hasWorkshop: br!.hasWorkshop, cashHandoverMethod: br!.cashHandoverMethod, active: br!.active };
  });
}

async function branchOfCompany(q: Q, companyId: string, id: string) {
  const [b] = await q.select().from(branches).where(and(eq(branches.id, id), eq(branches.companyId, companyId))).for('update');
  if (!b) throw new DomainError('BRANCH_UNKNOWN', 'Không tìm thấy chi nhánh.', 404);
  return b;
}

/**
 * Sửa tên, xưởng, cách nộp tiền cuối ca. Mã đại lý chỉ sửa được khi chi nhánh chưa nhận file DMS nào
 * (mã là khóa ghép file DMS: đổi sau khi đã thả file thì các bản ghi DMS cũ lệch chi nhánh).
 */
export async function updateBranch(db: Db, user: CurrentUser, branchId: string, id: string, dto: BranchIn) {
  return db.transaction(async (tx) => {
    const companyId = await companyOf(tx, branchId);
    const before = await branchOfCompany(tx, companyId, id);
    if (dto.dealerCode !== before.dmsDealerCode) {
      const used = await tx.execute(sql`select 1 from dms_import_batches where branch_id = ${id} limit 1`);
      if (used.rows.length)
        throw new DomainError('BRANCH_CODE_LOCKED', `Chi nhánh đã nhận file DMS với mã ${before.dmsDealerCode}: không đổi mã đại lý được.`, 409);
      await assertCodeFree(tx, dto.dealerCode, id);
    }
    await assertNameFree(tx, companyId, dto.name, id);
    const set = { dmsDealerCode: dto.dealerCode, name: dto.name, hasWorkshop: dto.hasWorkshop, cashHandoverMethod: dto.cashHandoverMethod ?? before.cashHandoverMethod };
    await tx.update(branches).set(set).where(eq(branches.id, id));
    await audit(tx, {
      actor: user.username,
      action: 'branch_update',
      entity: 'branches',
      entityId: id,
      before: { dealerCode: before.dmsDealerCode, name: before.name, hasWorkshop: before.hasWorkshop, cashHandoverMethod: before.cashHandoverMethod },
      after: { dealerCode: set.dmsDealerCode, name: set.name, hasWorkshop: set.hasWorkshop, cashHandoverMethod: set.cashHandoverMethod },
    });
    return { id, ...set, dealerCode: set.dmsDealerCode, active: before.active };
  });
}

/** Lý do chưa ngừng được (trống = ngừng được). */
async function blockersOf(q: Q, id: string): Promise<string[]> {
  const out: string[] = [];
  const stock = await q.execute<{ n: number }>(sql`
    select count(*)::int n from (select 1 from stock_ledger where branch_id = ${id} group by warehouse_id, product_code, coalesce(serial, '') having sum(qty) <> 0) t`);
  if (stock.rows[0]!.n) out.push(`còn ${stock.rows[0]!.n} mã hàng tồn kho (chuyển hết sang chi nhánh khác trước)`);
  const cash = await q.execute<{ s: string | null }>(sql`select sum(amount)::text s from money_ledger where branch_id = ${id} and account = 'cash'`);
  if (cash.rows[0]!.s && cash.rows[0]!.s !== '0') out.push('quỹ tiền mặt chưa về 0');
  const shifts = await q.execute(sql`select 1 from cash_shifts where branch_id = ${id} and status <> 'closed' limit 1`);
  if (shifts.rows.length) out.push('còn ca thu ngân chưa kết xong');
  return out;
}

export async function setBranchActive(db: Db, user: CurrentUser, branchId: string, id: string, active: boolean) {
  return db.transaction(async (tx) => {
    const companyId = await companyOf(tx, branchId);
    const b = await branchOfCompany(tx, companyId, id);
    if (b.active === active) return { id, active };
    if (!active) {
      if (id === branchId) throw new DomainError('BRANCH_IN_USE', 'Anh đang làm việc ở chi nhánh này: chọn chi nhánh khác rồi mới ngừng được.', 409);
      const why = await blockersOf(tx, id);
      if (why.length) throw new DomainError('BRANCH_NOT_EMPTY', `Chưa ngừng được chi nhánh "${b.name}": ${why.join('; ')}.`, 409);
    }
    await tx.update(branches).set({ active }).where(eq(branches.id, id));
    await audit(tx, { actor: user.username, action: active ? 'branch_activate' : 'branch_deactivate', entity: 'branches', entityId: id, before: { active: b.active }, after: { active } });
    return { id, active };
  });
}
