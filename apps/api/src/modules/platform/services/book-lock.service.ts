/**
 * W41 — Khóa sổ (theo KiotViet "Thiết lập › Khóa sổ"): chứng từ có ngày đến hết ngày khóa sổ thì không tạo, không hủy được,
 * kể cả chủ đại lý. Bộ ghi sổ (ledger) kiểm ở mọi lần ghi / hủy. Đặt / bỏ khóa sổ ghi Lịch sử thao tác.
 */
import { eq, sql } from 'drizzle-orm';
import { branches, companies, type Db } from '@vin/db';
import { vnDay } from '@vin/shared';
import { DomainError } from '../../../common/domain-error.js';
import { audit } from './audit.service.js';

type Q = Pick<Db, 'select'>;

/** `lock` (W44): khóa dòng công ty đến hết giao dịch — hai người đặt khóa sổ cùng lúc thì người sau chờ, đọc số mới. */
async function companyOf(db: Q, branchId: string, lock = false) {
  const q = db.select({ id: companies.id, name: companies.name, lockedUntil: companies.booksLockedUntil }).from(branches).innerJoin(companies, eq(companies.id, branches.companyId)).where(eq(branches.id, branchId));
  const [r] = lock ? await q.for('update', { of: companies }) : await q;
  if (!r) throw new DomainError('NOT_FOUND', 'Không thấy chi nhánh.', 404);
  return r;
}

export async function getBookLock(db: Db, branchId: string) {
  const c = await companyOf(db, branchId);
  return { companyName: c.name, lockedUntil: c.lockedUntil, today: vnDay(new Date()) };
}

export async function setBookLock(db: Db, actor: { username: string }, branchId: string, dto: { lockedUntil: string | null; reason?: string }) {
  const today = vnDay(new Date());
  // W44 vòng 6 (Gemini): ngày phải có thật trên lịch (2026-02-30 không lọt xuống CSDL thành lỗi máy chủ).
  if (dto.lockedUntil) {
    const d = /^\d{4}-\d{2}-\d{2}$/.test(dto.lockedUntil) ? new Date(`${dto.lockedUntil}T00:00:00Z`) : null;
    if (!d || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== dto.lockedUntil) throw new DomainError('VALIDATION_FAILED', 'Ngày khóa sổ không đúng.');
  }
  if (dto.lockedUntil && dto.lockedUntil >= today) throw new DomainError('VALIDATION_FAILED', 'Chỉ khóa sổ được những ngày đã qua (trước hôm nay).');
  if (dto.lockedUntil && Number.isNaN(Date.parse(dto.lockedUntil))) throw new DomainError('VALIDATION_FAILED', 'Ngày khóa sổ không đúng.');
  return db.transaction(async (tx) => {
    // W44 (kiểm Gemini 10/12): trước đây đọc ngoài giao dịch, không khóa → hai người đổi cùng lúc thì "trước / sau" trong
    // Lịch sử thao tác và điều kiện "mở lại kỳ đã khóa phải ghi lý do" so với số cũ.
    const c = await companyOf(tx, branchId, true);
    // Mở lại kỳ đã khóa (lùi ngày hoặc bỏ khóa) phải ghi lý do.
    const reopening = c.lockedUntil && (!dto.lockedUntil || dto.lockedUntil < c.lockedUntil);
    if (reopening && !dto.reason?.trim()) throw new DomainError('VALIDATION_FAILED', 'Mở lại kỳ đã khóa sổ cần ghi lý do.');
    await tx.execute(sql`update companies set books_locked_until = ${dto.lockedUntil}::date where id = ${c.id}`);
    await audit(tx, { actor: actor.username, action: 'book_lock', entity: 'companies', entityId: c.id, before: { lockedUntil: c.lockedUntil }, after: { lockedUntil: dto.lockedUntil, ...(dto.reason?.trim() ? { reason: dto.reason.trim() } : {}) } });
    return { ok: true, lockedUntil: dto.lockedUntil };
  });
}
