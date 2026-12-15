/**
 * Hàm nền của module cash (W51 vòng 7, tiêu chí 4.12): tách khỏi cash.service.ts để các file tách ra (bank-accounts,
 * customer-list) dùng chung mà không tạo vòng import.
 */
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { bankAccounts, branches, customers, type Db, type Tx } from '@vin/db';
import { DomainError } from '../../../common/domain-error.js';

type Q = Db | Tx;

export async function companyOfBranch(q: Q, branchId: string) {
  const [b] = await q.select({ c: branches.companyId }).from(branches).where(eq(branches.id, branchId));
  if (!b) throw new DomainError('BRANCH_UNKNOWN', 'Không tìm thấy chi nhánh.', 404);
  return b.c;
}

/** Chữ người gõ dùng trong ILIKE: thoát \ % _ để không thành ký tự đặc biệt (và không lỗi khi kết thúc bằng \). */
export const likeEsc = (s: string) => s.replace(/[\\%_]/g, (x) => '\\' + x);
export const likeAny = (s: string) => `%${likeEsc(s)}%`;

export async function getCustomer(q: Q, branchId: string, id: string) {
  const [c] = await q.select().from(customers).where(eq(customers.id, id));
  if (!c || c.companyId !== (await companyOfBranch(q, branchId))) throw new DomainError('CUSTOMER_NOT_FOUND', 'Không tìm thấy khách hàng.', 404);
  return c;
}

/** Tài khoản ngân hàng đang dùng được ở chi nhánh (của chi nhánh hoặc dùng chung). */
export async function usableBankAccounts(q: Q, branchId: string) {
  const companyId = await companyOfBranch(q, branchId);
  return q
    .select()
    .from(bankAccounts)
    .where(and(eq(bankAccounts.companyId, companyId), eq(bankAccounts.active, true), sql`(${bankAccounts.branchId} is null or ${bankAccounts.branchId} = ${branchId})`))
    .orderBy(desc(bankAccounts.isDefault), asc(bankAccounts.bankName));
}
