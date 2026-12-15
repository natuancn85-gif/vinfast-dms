/**
 * W9 — Xin duyệt: việc vượt ngưỡng của nhân viên được quản lý duyệt từ máy khác (điện thoại), không cần đổi người đăng nhập.
 * Luồng: lệnh bị chặn trả 403 kèm `approval` → nhân viên bấm "Xin duyệt" (POST /approvals/requests) → quản lý duyệt
 * → nhân viên gửi lại lệnh kèm `approvalId` → `requireApproval` kiểm và đánh dấu đã dùng (một lần).
 * Người có quyền duyệt tự làm: ghi một dòng `self = true` để chủ đại lý xem lại.
 */
import { and, desc, eq, sql } from 'drizzle-orm';
import { branchPermissions, approvalRequests, roles, userBranchRoles, users, type Db, type Tx } from '@vin/db';
import { Decimal, hasPermission, needsOwner, type Permission } from '@vin/shared';
import { DomainError } from '../../../common/domain-error.js';
import { audit } from '../../platform/index.js';

type Q = Db | Tx;

/** Loại việc cần duyệt và tên hiển thị. */
export const APPROVAL_REQUEST_KINDS = {
  expense: 'Phiếu chi vượt hạn mức ngày',
  deposit_bank: 'Nộp tiền mặt vào ngân hàng',
  deposit_refund: 'Trả lại tiền cọc / trả trước cho khách',
  pos_sale: 'Bán quầy: giảm giá vượt ngưỡng hoặc cho khách nợ',
  pos_return: 'Khách trả lại hàng bán quầy',
  supplier_pay: 'Phiếu chi trả nợ nhà cung cấp',
  vf_pay: 'Trả tiền VinFast',
  ro_price: 'Lệnh xưởng: giảm giá, giá công gõ tay, dòng nội bộ',
  ro_debt: 'Đóng lệnh xưởng cho khách nợ',
  vehicle_debt: 'Giao xe khi khách chưa trả đủ',
  price_date: 'Bán xe lấy giá ngày cũ',
  vf_program: 'Thêm / sửa chương trình giảm giá VinFast',
  shift_open_gap: 'Mở ca với tiền đầu ca khác cuối ca trước',
} as const;

/**
 * W14: quyền chuyên môn người duyệt phải có cho từng loại việc (ngoài `approve.manager` / `approve.owner`).
 * Vai trò tự đặt có `approve.manager` (vd. quản lý xưởng) không duyệt được việc ngoài phần mình.
 */
export const APPROVAL_DOMAIN_PERMISSION: Record<string, Permission> = {
  expense: 'cashbook.view',
  deposit_bank: 'cashbook.view',
  deposit_refund: 'cashbook.view',
  shift_cash_diff: 'shift.view',
  shift_open_gap: 'shift.view',
  pos_sale: 'invoice.view',
  pos_return: 'invoice.view',
  supplier_pay: 'cashbook.view',
  vf_pay: 'vf_ledger.view',
  vehicle_debt: 'vehicle_sale.view',
  vehicle_discount: 'vehicle_sale.view',
  price_date: 'vehicle_sale.view',
  vf_program: 'claim.view',
  ro_price: 'cashbook.view',
  ro_debt: 'cashbook.view',
  count_diff: 'count.view',
};

/** Người duyệt có quyền chuyên môn của loại việc. */
export async function assertApproveDomain(q: Q, p: { userId: string; branchId: string; kind: string }) {
  const need = APPROVAL_DOMAIN_PERMISSION[p.kind];
  if (!need || (await hasBranchPermission(q, p.userId, p.branchId, need))) return;
  throw new DomainError('APPROVE_NOT_YOUR_AREA', 'Việc này ngoài phần bạn phụ trách: nhờ quản lý cửa hàng hoặc chủ đại lý duyệt.', 403);
}
export type ApprovalRequestKind = keyof typeof APPROVAL_REQUEST_KINDS;

/** Người dùng có quyền ở chi nhánh (đọc trong giao dịch, không tin vào máy khách). */
export async function hasBranchPermission(q: Q, userId: string, branchId: string, perm: string) {
  const rows = await q
    .select({ perms: branchPermissions })
    .from(userBranchRoles)
    .innerJoin(roles, eq(roles.id, userBranchRoles.roleId))
    .where(and(eq(userBranchRoles.userId, userId), eq(userBranchRoles.branchId, branchId)));
  return rows.some((r) => hasPermission(r.perms, perm));
}

/**
 * Duyệt theo mức (W10): việc vượt ngưỡng quản lý (`APPROVAL_LEVELS`) thì người duyệt phải có `approve.owner` (chủ đại lý).
 * Dùng ở mọi chỗ quản lý bấm duyệt: ca lệch tiền, ưu đãi xe, kiểm kê, phiếu xin duyệt.
 */
export async function assertApproveLevel(q: Q, p: { userId: string; branchId: string; kind: string; amount: Decimal | null }) {
  if (!needsOwner(p.kind, p.amount)) return;
  if (await hasBranchPermission(q, p.userId, p.branchId, 'approve.owner')) return;
  throw new DomainError('NEEDS_OWNER_APPROVAL', `Số tiền ${p.amount!.abs().toFixed(0)}đ vượt ngưỡng quản lý: chủ đại lý duyệt.`, 403);
}

/** Duyệt xong phải dùng trong 1 ngày. */
const VALID_MS = 86_400_000;

export interface NeedApproval {
  branchId: string;
  userId: string;
  canApprove: boolean;
  approvalId?: string | null;
  kind: ApprovalRequestKind;
  amount?: Decimal | null;
  /**
   * Kiểm tra 13/12 (vòng 3, lỗi 2): số tiền để xét AI duyệt (quản lý hay chủ đại lý) khi khác số tiền của việc — VD phiếu chi xét
   * theo tổng chi trong ngày của người lập, để chia nhỏ nhiều phiếu không né được ngưỡng chủ đại lý. Trống = dùng `amount`.
   */
  levelAmount?: Decimal | null;
  summary: string;
  /** Mã lỗi khi chưa được duyệt (giữ mã cũ cho màn hình, test). */
  code: string;
  message: string;
  now?: Date;
}

/**
 * Kiểm tra 13/12 (vòng 7, lỗi 2): tổng tiền các việc cùng loại người này TỰ duyệt từ đầu ngày (giờ VN) ở chi nhánh.
 * Cộng với việc đang làm rồi đưa vào `levelAmount`: chia nhỏ nhiều phiếu không né được ngưỡng chủ đại lý.
 */
export async function selfApprovedToday(q: Q, p: { branchId: string; userId: string; kind: ApprovalRequestKind; now?: Date }): Promise<Decimal> {
  const r = await q.execute<{ s: string }>(sql`
    select coalesce(sum(amount), 0)::text s from approval_requests
    where branch_id = ${p.branchId} and requested_by = ${p.userId} and kind = ${p.kind} and self and status = 'used'
      and (used_at at time zone 'Asia/Ho_Chi_Minh')::date = (${(p.now ?? new Date()).toISOString()}::timestamptz at time zone 'Asia/Ho_Chi_Minh')::date`);
  // Vòng 8, lỗi 4: dòng bù trừ (số âm) của phiếu đã hủy làm tổng giảm; không để tổng xuống dưới 0.
  return Decimal.max(0, new Decimal(r.rows[0]?.s ?? '0'));
}

/**
 * Kiểm tra 13/12 (vòng 8, lỗi 4): phiếu đã tự duyệt mà bị HỦY trong ngày thì không còn tính vào tổng tự duyệt của người lập
 * (lập nhầm, hủy, lập lại không bị đòi chủ đại lý duyệt oan). Ghi một dòng bù trừ số âm, chỉ khi tìm thấy đúng dòng tự duyệt
 * cùng người, cùng loại, cùng số tiền trong ngày và chưa bù.
 */
export async function releaseSelfApproval(tx: Tx, p: { branchId: string; userId: string; kind: ApprovalRequestKind; amount: Decimal; by: string; note: string; now?: Date }) {
  const now = p.now ?? new Date();
  const amt = p.amount.toFixed(0);
  const r = await tx.execute<{ n: string }>(sql`
    select coalesce(sum(sign(amount)), 0)::text n from approval_requests
    where branch_id = ${p.branchId} and requested_by = ${p.userId} and kind = ${p.kind} and self and status = 'used' and abs(amount) = ${amt}::numeric
      and (used_at at time zone 'Asia/Ho_Chi_Minh')::date = (${now.toISOString()}::timestamptz at time zone 'Asia/Ho_Chi_Minh')::date`);
  if (Number(r.rows[0]?.n ?? '0') <= 0) return;
  await tx.insert(approvalRequests).values({ id: crypto.randomUUID(), branchId: p.branchId, kind: p.kind, amount: p.amount.neg().toFixed(0), summary: `Bù trừ do hủy phiếu: ${p.note}`.slice(0, 300), status: 'used', self: true, requestedBy: p.userId, decidedBy: p.by, decidedAt: now, usedAt: now });
}

/** Gọi trong giao dịch của lệnh. Không đủ điều kiện thì ném 403 kèm `approval` để màn hình hiện nút "Xin duyệt". */
// eslint-disable-next-line complexity -- nợ kỹ thuật W51 (docs/no-ky-thuat.md)
export async function requireApproval(tx: Tx, p: NeedApproval) {
  const now = p.now ?? new Date();
  const amount = p.amount ? p.amount.toFixed(0) : null;
  // Quản lý tự làm: chỉ trong ngưỡng của quản lý; vượt thì như nhân viên, xin chủ đại lý duyệt.
  // W15: tự duyệt cũng phải có quyền chuyên môn của việc (quản lý xưởng tự lập phiếu chi thì như nhân viên, xin duyệt).
  const domain = APPROVAL_DOMAIN_PERMISSION[p.kind];
  const level = p.levelAmount ?? p.amount;
  const selfOk =
    p.canApprove &&
    (!domain || (await hasBranchPermission(tx, p.userId, p.branchId, domain))) &&
    (!needsOwner(p.kind, level) || (await hasBranchPermission(tx, p.userId, p.branchId, 'approve.owner')));
  if (selfOk) {
    await tx.insert(approvalRequests).values({ id: crypto.randomUUID(), branchId: p.branchId, kind: p.kind, amount, summary: p.summary, status: 'used', self: true, requestedBy: p.userId, decidedBy: p.userId, decidedAt: now, usedAt: now });
    return;
  }
  if (p.approvalId) {
    const [a] = await tx.select().from(approvalRequests).where(eq(approvalRequests.id, p.approvalId)).for('update');
    const bad = (why: string) => new DomainError('APPROVAL_INVALID', `Phiếu duyệt không dùng được: ${why}.`, 403);
    if (!a || a.branchId !== p.branchId) throw bad('không tìm thấy');
    if (a.requestedBy !== p.userId) throw bad('không phải phiếu của bạn');
    if (a.kind !== p.kind) throw bad('khác loại việc');
    if (a.status === 'pending') throw new DomainError('APPROVAL_PENDING', 'Quản lý chưa duyệt. Chờ duyệt rồi bấm lại.', 403);
    if (a.status === 'rejected') throw bad('quản lý không duyệt');
    if (a.status === 'used') throw bad('đã dùng rồi');
    if (now.getTime() - (a.decidedAt ?? a.createdAt).getTime() > VALID_MS) throw bad('quá 1 ngày, xin duyệt lại');
    if (amount !== null && (a.amount === null || new Decimal(a.amount).lt(amount))) throw bad(`duyệt ${a.amount ?? 0}đ, việc này ${amount}đ`);
    // W12: phiếu duyệt gắn với ĐÚNG việc đã xin (nội dung do máy chủ lập từ chính lệnh: khách, mã hàng, số tiền, lý do).
    // Xin duyệt một đằng rồi dùng cho đơn khác cùng loại → không khớp nội dung → không dùng được.
    if (a.summary !== p.summary) throw bad(`khác việc đã xin duyệt ("${a.summary}"). Xin duyệt lại cho việc này`);
    // Việc phải chủ đại lý duyệt (xét theo `levelAmount`) thì người đã duyệt phải là chủ đại lý, dù phiếu xin ghi số tiền nào.
    if (needsOwner(p.kind, level) && !(a.decidedBy && (await hasBranchPermission(tx, a.decidedBy, p.branchId, 'approve.owner')))) throw bad('việc này vượt ngưỡng quản lý, cần chủ đại lý duyệt');
    await tx.update(approvalRequests).set({ status: 'used', usedAt: now }).where(eq(approvalRequests.id, a.id));
    return;
  }
  const owner = needsOwner(p.kind, level);
  const who = owner ? 'chủ đại lý' : 'quản lý';
  const message = owner ? p.message.replace(/quản lý duyệt/g, 'chủ đại lý duyệt') : p.message;
  throw new DomainError(p.code, `${message} Bấm "Xin duyệt" để ${who} duyệt trên máy của họ.`, 403, { approval: { kind: p.kind, amount: owner && level ? level.toFixed(0) : amount, summary: p.summary, level: owner ? 'owner' : 'manager' } });
}

export async function createApprovalRequest(db: Db, p: { id: string; branchId: string; userId: string; actor: string; kind: ApprovalRequestKind; amount?: string; summary: string }) {
  return db.transaction(async (tx) => {
    const [old] = await tx.select().from(approvalRequests).where(eq(approvalRequests.id, p.id));
    // W17: khóa gửi trùng của người / chi nhánh khác → báo trùng khóa, không trả phiếu của người khác.
    if (old && (old.requestedBy !== p.userId || old.branchId !== p.branchId || old.kind !== p.kind)) throw new DomainError('IDEMPOTENCY_CONFLICT', 'Khóa gửi trùng đã dùng cho phiếu khác', 409);
    // QA 14/12 vòng 6 (lỗi 5): bấm lại cùng khóa mà việc đã đổi (sửa số tiền, khách, hàng rồi xin lại) → báo, không trả phiếu cũ:
    // trước người xin tưởng đã gửi việc mới, quản lý duyệt việc cũ, đến lúc làm thì phiếu "khác việc đã xin" mà không ai hiểu vì sao.
    if (old && ((old.amount === null ? null : new Decimal(old.amount).toFixed(0)) !== (p.amount === undefined ? null : new Decimal(p.amount).toFixed(0)) || old.summary !== p.summary))
      throw new DomainError('IDEMPOTENCY_CONFLICT', 'Lần bấm trước đã gửi xin duyệt việc khác (số tiền / nội dung khác). Đóng hộp rồi bấm "Xin duyệt" lại.', 409);
    if (old) return old;
    // W17: chống làm ngập hộp duyệt: mỗi người tối đa 20 phiếu xin duyệt đang chờ ở một chi nhánh.
    const [n] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(approvalRequests)
      .where(and(eq(approvalRequests.branchId, p.branchId), eq(approvalRequests.requestedBy, p.userId), eq(approvalRequests.status, 'pending')));
    if (n!.n >= 20) throw new DomainError('APPROVAL_TOO_MANY', 'Bạn đang có 20 phiếu xin duyệt chưa ai xử lý. Chờ duyệt bớt rồi xin tiếp.', 429);
    const [r] = await tx.insert(approvalRequests).values({ id: p.id, branchId: p.branchId, kind: p.kind, amount: p.amount ?? null, summary: p.summary, requestedBy: p.userId }).returning();
    await audit(tx, { actor: p.actor, action: 'request', entity: 'approval_requests', entityId: r!.id, after: { kind: p.kind, amount: p.amount ?? null, summary: p.summary } });
    return r!;
  });
}

export async function getApprovalRequest(q: Q, branchId: string, id: string, userId: string, canSeeAll: boolean) {
  const [a] = await q.select().from(approvalRequests).where(eq(approvalRequests.id, id));
  if (!a || a.branchId !== branchId || (!canSeeAll && a.requestedBy !== userId)) throw new DomainError('APPROVAL_NOT_FOUND', 'Không tìm thấy phiếu xin duyệt.', 404);
  return a;
}

export async function decideApprovalRequest(db: Db, p: { branchId: string; id: string; userId: string; actor: string; approve: boolean; note?: string; now: Date }) {
  return db.transaction(async (tx) => {
    const [a] = await tx.select().from(approvalRequests).where(eq(approvalRequests.id, p.id)).for('update');
    if (!a || a.branchId !== p.branchId) throw new DomainError('APPROVAL_NOT_FOUND', 'Không tìm thấy phiếu xin duyệt.', 404);
    if (a.status !== 'pending') throw new DomainError('APPROVAL_NOT_PENDING', 'Phiếu này đã được xử lý.');
    if (a.requestedBy === p.userId) throw new DomainError('APPROVAL_SELF', 'Không tự duyệt việc của mình.', 403);
    if (p.approve) {
      await assertApproveDomain(tx, { userId: p.userId, branchId: p.branchId, kind: a.kind });
      await assertApproveLevel(tx, { userId: p.userId, branchId: p.branchId, kind: a.kind, amount: a.amount ? new Decimal(a.amount) : null });
    }
    const [r] = await tx
      .update(approvalRequests)
      .set({ status: p.approve ? 'approved' : 'rejected', decidedBy: p.userId, decidedAt: p.now, decisionNote: p.note ?? null })
      .where(eq(approvalRequests.id, a.id))
      .returning();
    await audit(tx, { actor: p.actor, action: p.approve ? 'approve' : 'reject', entity: 'approval_requests', entityId: a.id, after: { kind: a.kind, amount: a.amount, note: p.note ?? null } });
    return r!;
  });
}

/** Phiếu xin duyệt đang chờ (hộp duyệt). */
export async function pendingApprovalRequests(q: Q, branchId: string) {
  return q
    .select({ a: approvalRequests, who: users.username })
    .from(approvalRequests)
    .innerJoin(users, eq(users.id, approvalRequests.requestedBy))
    .where(and(eq(approvalRequests.branchId, branchId), eq(approvalRequests.status, 'pending')))
    .orderBy(desc(approvalRequests.createdAt));
}

/** Lịch sử duyệt (cả quản lý tự duyệt) để chủ đại lý xem lại. */
export async function approvalHistory(q: Q, branchId: string) {
  const rows = await q.select().from(approvalRequests).where(eq(approvalRequests.branchId, branchId)).orderBy(desc(approvalRequests.createdAt)).limit(200);
  const names = new Map((await q.select({ id: users.id, u: users.username }).from(users)).map((x) => [x.id, x.u]));
  return rows.map((r) => ({ ...r, requestedByName: names.get(r.requestedBy) ?? null, decidedByName: r.decidedBy ? (names.get(r.decidedBy) ?? null) : null }));
}
