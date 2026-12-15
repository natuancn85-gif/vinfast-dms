/** W26 tài khoản ngân hàng (tách từ cash.service.ts ở W51 vòng 5, tiêu chí 4.11). */
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { bankAccounts, payments, type Db, type Tx } from '@vin/db';
import { Decimal } from '@vin/shared';
import { DomainError } from '../../../common/domain-error.js';
import { audit } from '../../platform/index.js';

import { assertBankRefFree, companyOfBranch } from './cash.service.js';

type Q = Db | Tx;

// ---------------------------------------------------------------- W26: tài khoản ngân hàng

/** Tài khoản ngân hàng đang dùng được ở chi nhánh (của chi nhánh hoặc dùng chung). */
export async function usableBankAccounts(q: Q, branchId: string) {
  const companyId = await companyOfBranch(q, branchId);
  return q
    .select()
    .from(bankAccounts)
    .where(and(eq(bankAccounts.companyId, companyId), eq(bankAccounts.active, true), sql`(${bankAccounts.branchId} is null or ${bankAccounts.branchId} = ${branchId})`))
    .orderBy(desc(bankAccounts.isDefault), asc(bankAccounts.bankName));
}

/**
 * W40 (Gemini vòng 6–7): tiền chuyển khoản với VinFast (chứng từ TV) cũng ghi một dòng thu/chi (không thuộc ca) để có số dư từng
 * tài khoản ngân hàng, hiện ở đối chiếu sao kê và giữ mã giao dịch (không lấy mã VinFast chuyển ghi cho phiếu thu khách).
 */
export async function recordVfBankPayment(tx: Tx, p: { branchId: string; userId: string; docId: string; direction: 'in' | 'out'; amount: Decimal; bankRef: string; note: string }) {
  await assertBankRefFree(tx, p.branchId, p.bankRef);
  const usable = await usableBankAccounts(tx, p.branchId);
  const account = usable.find((a) => a.isDefault)?.id ?? (usable.length === 1 ? usable[0]!.id : null);
  await tx.insert(payments).values({ branchId: p.branchId, shiftId: null, direction: p.direction, method: 'bank', amount: p.amount.toFixed(0), source: 'vf_payment', docId: p.docId, note: p.note, bankRef: p.bankRef.trim(), bankAccountId: account, createdBy: p.userId });
}

/** Danh sách tài khoản (cả ngừng dùng) kèm số tiền vào / ra qua từng tài khoản. */
export async function listBankAccounts(q: Q, branchId: string) {
  const companyId = await companyOfBranch(q, branchId);
  const rows = await q.execute<{ id: string; bank_name: string; account_no: string; account_name: string; branch_id: string | null; is_default: boolean; active: boolean; money_in: string; money_out: string }>(sql`
    select a.id, a.bank_name, a.account_no, a.account_name, a.branch_id, a.is_default, a.active,
      coalesce(sum(p.amount) filter (where (p.direction = 'in' and p.source not in ('deposit_bank', 'vf_payment')) or (p.source = 'deposit_bank' and d.status = 'posted') or (p.source = 'vf_payment' and p.direction = 'in' and d.status = 'posted')), 0)::text as money_in,
      coalesce(sum(p.amount) filter (where (p.direction = 'out' and p.source not in ('deposit_bank', 'vf_payment')) or (p.source = 'vf_payment' and p.direction = 'out' and d.status = 'posted')), 0)::text as money_out
    from bank_accounts a
      -- Kiểm tra 13/12 (vòng 6, lỗi 1): dòng đảo của phiếu VinFast đã hủy không tính (dòng gốc đã bị loại khi phiếu hủy; tính dòng đảo là lệch số dư).
      left join payments p on p.bank_account_id = a.id and not (p.source = 'cancel' and exists (select 1 from documents o where o.id = p.ref_id and o.doc_type = 'TV'))
      left join documents d on d.id = p.doc_id
    where a.company_id = ${companyId}
    group by a.id order by a.active desc, a.is_default desc, a.bank_name`);
  return rows.rows.map((r) => ({ id: r.id, bankName: r.bank_name, accountNo: r.account_no, accountName: r.account_name, branchId: r.branch_id, isDefault: r.is_default, active: r.active, moneyIn: r.money_in, moneyOut: r.money_out, balance: new Decimal(r.money_in).minus(r.money_out).toFixed(0) }));
}

export async function saveBankAccount(db: Db, p: { branchId: string; id?: string; actor: string; dto: { bankName: string; accountNo: string; accountName: string; branchId?: string; isDefault: boolean; active: boolean } }) {
  const companyId = await companyOfBranch(db, p.branchId);
  return db.transaction(async (tx) => {
    if (p.dto.branchId && (await companyOfBranch(tx, p.dto.branchId)) !== companyId) throw new DomainError('BRANCH_UNKNOWN', 'Chi nhánh không thuộc công ty.');
    if (p.dto.isDefault) await tx.update(bankAccounts).set({ isDefault: false }).where(eq(bankAccounts.companyId, companyId));
    const v = { bankName: p.dto.bankName, accountNo: p.dto.accountNo.replace(/\s+/g, ''), accountName: p.dto.accountName.toUpperCase(), branchId: p.dto.branchId ?? null, isDefault: p.dto.isDefault, active: p.dto.active };
    let id = p.id;
    if (id) {
      const [old] = await tx.select().from(bankAccounts).where(eq(bankAccounts.id, id));
      if (!old || old.companyId !== companyId) throw new DomainError('BANK_ACCOUNT_NOT_FOUND', 'Không tìm thấy tài khoản.', 404);
      await tx.update(bankAccounts).set(v).where(eq(bankAccounts.id, id));
    } else {
      const [dup] = await tx.select({ id: bankAccounts.id }).from(bankAccounts).where(and(eq(bankAccounts.companyId, companyId), eq(bankAccounts.bankName, v.bankName), eq(bankAccounts.accountNo, v.accountNo)));
      if (dup) throw new DomainError('BANK_ACCOUNT_TAKEN', 'Tài khoản này đã có.', 409);
      id = (await tx.insert(bankAccounts).values({ companyId, ...v }).returning())[0]!.id;
    }
    await audit(tx, { actor: p.actor, action: p.id ? 'update' : 'create', entity: 'bank_accounts', entityId: id, after: v });
    const [r] = await tx.select().from(bankAccounts).where(eq(bankAccounts.id, id));
    return r!;
  });
}

// ---------------------------------------------------------------- W26: màn Khách hàng

