/** Công ty của chi nhánh (W51 vòng 7, tiêu chí 4.12: tách khỏi catalog.service.ts để units.service không vòng import). */
import { eq } from 'drizzle-orm';
import { branches, type Db, type Tx } from '@vin/db';
import { DomainError } from '../../../common/domain-error.js';

type Q = Db | Tx;

export async function companyOf(q: Q, branchId: string): Promise<string> {
  const [b] = await q.select({ companyId: branches.companyId }).from(branches).where(eq(branches.id, branchId));
  if (!b) throw new DomainError('BRANCH_UNKNOWN', 'Không tìm thấy chi nhánh đang chọn.', 404);
  return b.companyId;
}
