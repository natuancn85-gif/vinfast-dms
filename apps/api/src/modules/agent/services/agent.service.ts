/**
 * T15C — Trợ lý (khung, CHƯA nối AI — chờ anh quyết có cho gửi dữ liệu ra dịch vụ AI không).
 *
 * Lệnh nội bộ có nhật ký: mỗi lệnh có loại (danh sách cố định bên dưới), tham số kiểm bằng zod, nguồn (người / AI).
 * - Lệnh chỉ đọc chạy ngay, vẫn ghi sổ lệnh.
 * - Lệnh ghi dữ liệu chờ duyệt: người duyệt phải KHÁC người xin, có quyền của chính việc đó; duyệt xong mới chạy,
 *   khóa gửi trùng = id lệnh (chạy lại không ghi hai lần).
 * - Không có loại lệnh nào gửi / ghi lên DMS VinFast (luật cứng). Khi có T15B (VinFast cho), lệnh "điền hộ" chỉ soạn
 *   dữ liệu để người bấm Lưu.
 */
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { agentCommands, type Db } from '@vin/db';
import { AGENT_APPROVE_PERMISSION } from '@vin/shared';
import { z } from 'zod';
import { DomainError } from '../../../common/domain-error.js';
import { approvalsInbox, board } from '../../alerts/index.js';
import { bookGsm, createClaimBatch, loadReceivables } from '../../claims/index.js';
import type { PostingEngine } from '../../ledger/index.js';
import { audit, type AuthService } from '../../platform/index.js';
import { openItems, pendingBookings, bookWarranty } from '../../vf-ledger/index.js';

interface Ctx {
  db: Db;
  engine: PostingEngine;
  branchId: string;
  commandId: string;
  /** Người xin lệnh (lệnh ghi chạy dưới tên người xin; người duyệt ghi ở sổ lệnh). */
  userId: string;
  actor: string;
  now: Date;
}

interface KindDef<S extends z.ZodTypeAny> {
  title: string;
  /** Quyền cần có để xin (lệnh đọc) / để duyệt (lệnh ghi). */
  permission: string;
  writes: boolean;
  params: S;
  run: (ctx: Ctx, params: z.infer<S>) => Promise<unknown>;
}
const kind = <S extends z.ZodTypeAny>(d: KindDef<S>) => d;
const none = z.object({}).strict();

export const AGENT_KINDS = {
  'alerts.summary': kind({
    title: 'Xem tóm tắt Bảng lệch',
    permission: 'alert.view',
    writes: false,
    params: z.object({ area: z.string().max(30).optional() }).strict(),
    run: async (c, p) => {
      const b = await board(c.db, c.branchId, { area: p.area }, c.now);
      return { summary: b.summary, top: b.items.slice(0, 10).map((a) => ({ code: a.code, title: a.title, message: a.message, ageDays: a.ageDays })) };
    },
  }),
  'approvals.list': kind({ title: 'Xem việc chờ duyệt', permission: 'approve.manager', writes: false, params: none, run: (c) => approvalsInbox(c.db, c.branchId, c.now) }),
  'vf.receivables': kind({
    title: 'Xem tiền VinFast còn nợ',
    permission: 'vf_ledger.view',
    writes: false,
    params: none,
    run: async (c) => {
      const [dms, open, pending] = await Promise.all([loadReceivables(c.db, c.branchId, c.now), openItems(c.db, c.branchId, c.now), pendingBookings(c.db, c.branchId)]);
      return { byDms: dms.grand.toFixed(0), totals: dms.totals.map((t) => ({ kind: t.kind, owed: t.owed.toFixed(0) })), openItems: open, pending };
    },
  }),
  'claims.batch.create': kind({
    title: 'Mở đợt claim hỗ trợ bán xe tuần',
    permission: AGENT_APPROVE_PERMISSION['claims.batch.create']!,
    writes: true,
    params: z.object({ upTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), note: z.string().max(300).optional() }).strict(),
    run: (c, p) => createClaimBatch(c.db, { key: c.commandId, branchId: c.branchId, userId: c.userId, actor: c.actor, dto: p, now: c.now }),
  }),
  'gsm.book': kind({
    title: 'Ghi sổ GSM VinFast đã duyệt',
    permission: AGENT_APPROVE_PERMISSION['gsm.book']!,
    writes: true,
    params: z.object({ dmsGsmNo: z.string().min(1).max(60) }).strict(),
    run: (c, p) => bookGsm(c.db, c.engine, { key: c.commandId, branchId: c.branchId, dmsGsmNo: p.dmsGsmNo, userId: c.userId, actor: c.actor }),
  }),
  'warranty.book': kind({
    title: 'Ghi sổ bảo hành VinFast đã duyệt',
    permission: AGENT_APPROVE_PERMISSION['warranty.book']!,
    writes: true,
    params: z.object({ dmsWcNo: z.string().min(1).max(60) }).strict(),
    run: (c, p) => bookWarranty(c.db, c.engine, { key: c.commandId, branchId: c.branchId, dmsWcNo: p.dmsWcNo, userId: c.userId, actor: c.actor }),
  }),
} as const;
export type AgentKind = keyof typeof AGENT_KINDS;

export function listKinds() {
  return Object.entries(AGENT_KINDS).map(([k, d]) => ({ kind: k, title: d.title, permission: d.permission, needsApproval: d.writes }));
}

const def = (k: string) => {
  const d = (AGENT_KINDS as Record<string, KindDef<z.ZodTypeAny>>)[k];
  if (!d) throw new DomainError('AGENT_KIND_UNKNOWN', `Trợ lý chưa biết làm "${k}".`);
  return d;
};

async function execute(c: Ctx, k: string, params: unknown) {
  try {
    const result = await def(k).run(c, params);
    await c.db.update(agentCommands).set({ status: 'executed', result: JSON.parse(JSON.stringify(result ?? null)) }).where(eq(agentCommands.id, c.commandId));
  } catch (e) {
    // W14: lỗi hạ tầng (mất kết nối CSDL...) không khóa lệnh: để duyệt lại được ngay (lệnh chạy theo khóa = id lệnh, không ghi hai lần).
    // W17: GIỮ người duyệt (chứng từ có thể đã ghi): lệnh thành "kẹt" ngay — người có quyền bấm duyệt lại; người xin không rút / từ chối được nữa.
    if (!(e instanceof DomainError)) {
      // W20: lỗi lặp lại lần thứ hai (lỗi trong chính lệnh, không phải chập mạng) → dừng hẳn "lỗi", không treo duyệt lại mãi.
      const [cur] = await c.db.select({ error: agentCommands.error }).from(agentCommands).where(eq(agentCommands.id, c.commandId));
      if (cur?.error?.startsWith('Lỗi khi chạy lệnh')) {
        await c.db
          .update(agentCommands)
          .set({ status: 'failed', error: `Lỗi khi chạy lệnh hai lần liền: ${e instanceof Error ? e.message.slice(0, 200) : String(e)}. Kiểm tra sổ (lệnh chạy theo khóa = id lệnh) rồi báo kỹ thuật.` })
          .where(eq(agentCommands.id, c.commandId));
        return;
      }
      await c.db
        .update(agentCommands)
        .set({ decidedAt: new Date(c.now.getTime() - STUCK_MS - 1000), error: 'Lỗi khi chạy lệnh (mạng / máy chủ): bấm duyệt lại.' })
        .where(eq(agentCommands.id, c.commandId));
      return;
    }
    await c.db.update(agentCommands).set({ status: 'failed', error: `${e.code}: ${e.message}` }).where(eq(agentCommands.id, c.commandId));
  }
}

const sortKeys = (v: unknown): unknown =>
  Array.isArray(v) ? v.map(sortKeys) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)).map(([k, x]) => [k, sortKeys(x)])) : v;

export async function submitCommand(
  db: Db,
  engine: PostingEngine,
  auth: AuthService,
  p: { key: string; branchId: string; userId: string; actor: string; kind: string; params: unknown; source: 'user' | 'ai'; prompt?: string; now: Date },
) {
  const [old] = await db.select().from(agentCommands).where(eq(agentCommands.id, p.key));
  if (old) {
    // Kiểm tra 13/12 (vòng 5, lỗi 4): khóa trùng lệnh của NGƯỜI KHÁC thì không trả lệnh (kèm kết quả) đó ra.
    if (old.branchId !== p.branchId || old.kind !== p.kind || old.requestedBy !== p.userId) throw new DomainError('IDEMPOTENCY_CONFLICT', 'Khóa gửi trùng đã dùng cho lệnh khác', 409);
    // QA 14/12 vòng 4 (lỗi 9): cùng khóa mà tham số khác (VD đổi ngày của đợt claim) → báo, không trả lệnh cũ như lệnh theo tham số mới.
    const now = def(p.kind).params.safeParse(p.params ?? {});
    if (now.success && JSON.stringify(sortKeys(now.data)) !== JSON.stringify(sortKeys(old.params))) throw new DomainError('IDEMPOTENCY_CONFLICT', 'Lần bấm trước đã gửi lệnh này với tham số khác. Tải lại để xem lệnh đã gửi.', 409);
    return { command: old, duplicate: true };
  }
  const d = def(p.kind);
  const parsed = d.params.safeParse(p.params ?? {});
  if (!parsed.success) throw new DomainError('AGENT_PARAMS_INVALID', `Tham số lệnh không đúng: ${parsed.error.issues.map((i) => i.message).join('; ')}`);
  // W23: lệnh ghi cũng phải có quyền làm việc đó (vd claims.manage), không chỉ agent.use: tránh đẩy lệnh ghi lên hộp duyệt khi không thuộc bộ phận.
  if (!(await auth.can(p.userId, p.branchId, d.permission))) throw new DomainError('FORBIDDEN', d.writes ? 'Bạn không có quyền làm việc này.' : 'Bạn không có quyền xem việc này.', 403);
  // W16: hai lần gửi cùng khóa đến cùng lúc: lần sau trả lại lệnh đã có (không báo lỗi trùng khóa).
  const [ins] = await db
    .insert(agentCommands)
    .values({ id: p.key, branchId: p.branchId, kind: p.kind, params: parsed.data, source: p.source, prompt: p.prompt ?? null, requestedBy: p.userId })
    .onConflictDoNothing()
    .returning({ id: agentCommands.id });
  if (!ins) {
    const [dup] = await db.select().from(agentCommands).where(eq(agentCommands.id, p.key));
    if (!dup || dup.branchId !== p.branchId || dup.kind !== p.kind || dup.requestedBy !== p.userId) throw new DomainError('IDEMPOTENCY_CONFLICT', 'Khóa gửi trùng đã dùng cho lệnh khác', 409);
    return { command: dup, duplicate: true };
  }
  await db.transaction((tx) => audit(tx, { actor: p.actor, action: 'agent_submit', entity: 'agent_commands', entityId: p.key, after: { kind: p.kind, params: parsed.data, source: p.source } }));
  if (!d.writes) await execute({ db, engine, branchId: p.branchId, commandId: p.key, userId: p.userId, actor: p.actor, now: p.now }, p.kind, parsed.data);
  const [c] = await db.select().from(agentCommands).where(eq(agentCommands.id, p.key));
  return { command: c!, duplicate: false };
}

/** Lệnh đã bấm duyệt nhưng máy chủ dừng giữa chừng (mất điện, khởi động lại) quá 2 phút: cho duyệt lại (W12). */
const STUCK_MS = 2 * 60_000;
const isStuck = (c: { status: string; decidedBy: string | null; decidedAt: Date | null }, now: Date) => c.status === 'pending' && !!c.decidedBy && !!c.decidedAt && now.getTime() - c.decidedAt.getTime() > STUCK_MS;

async function pendingFor(db: Db, branchId: string, id: string, now: Date, allowStuck: boolean) {
  const [c] = await db.select().from(agentCommands).where(eq(agentCommands.id, id));
  if (!c || c.branchId !== branchId) throw new DomainError('AGENT_COMMAND_NOT_FOUND', 'Không tìm thấy lệnh.', 404);
  if (c.status === 'pending' && c.decidedBy && !isStuck(c, now)) throw new DomainError('AGENT_COMMAND_RUNNING', 'Lệnh này đang chạy. Chờ 2 phút rồi xem lại.');
  if (c.status !== 'pending' || (c.decidedBy && !allowStuck)) throw new DomainError('AGENT_COMMAND_DECIDED', 'Lệnh này đã được duyệt / từ chối.');
  return c;
}

/**
 * Duyệt rồi chạy. Người duyệt khác người xin, có quyền của chính việc đó.
 * Lệnh chạy theo khóa = id lệnh (gửi lại không ghi hai lần), nên lệnh kẹt (máy chủ dừng giữa chừng) duyệt lại được an toàn.
 */
export async function approveCommand(db: Db, engine: PostingEngine, auth: AuthService, p: { branchId: string; id: string; userId: string; actor: string; now: Date }) {
  const c = await pendingFor(db, p.branchId, p.id, p.now, true);
  const d = def(c.kind);
  if (c.requestedBy === p.userId) throw new DomainError('AGENT_SELF_APPROVE', 'Người xin lệnh không tự duyệt được. Nhờ người khác duyệt.', 403);
  if (!(await auth.can(p.userId, p.branchId, d.permission))) throw new DomainError('FORBIDDEN', 'Bạn không có quyền duyệt việc này.', 403);
  // Lệnh kẹt: chỉ một người chiếm lại được (lần chiếm ghi decidedAt = bây giờ, người thứ hai không còn thấy "quá 2 phút").
  const claim = c.decidedBy ? sql`${agentCommands.decidedAt} < ${new Date(p.now.getTime() - STUCK_MS)}` : isNull(agentCommands.decidedBy);
  const [won] = await db.update(agentCommands).set({ decidedBy: p.userId, decidedAt: p.now }).where(and(eq(agentCommands.id, c.id), eq(agentCommands.status, 'pending'), claim)).returning();
  if (!won) throw new DomainError('AGENT_COMMAND_DECIDED', 'Lệnh này đã được duyệt / từ chối.');
  await db.transaction((tx) => audit(tx, { actor: p.actor, action: c.decidedBy ? 'agent_approve_retry' : 'agent_approve', entity: 'agent_commands', entityId: c.id, after: { kind: c.kind } }));
  // W14: chứng từ đứng tên NGƯỜI DUYỆT (người có quyền của việc); người xin ghi ở lệnh và nhật ký.
  await execute({ db, engine, branchId: p.branchId, commandId: c.id, userId: p.userId, actor: p.actor, now: p.now }, c.kind, c.params);
  const [r] = await db.select().from(agentCommands).where(eq(agentCommands.id, c.id));
  return r!;
}

/** Từ chối: người xin tự rút lệnh của mình, hoặc người có quyền của chính việc đó (W12). */
export async function rejectCommand(db: Db, auth: AuthService, p: { branchId: string; id: string; userId: string; actor: string; reason: string; now: Date }) {
  const c = await pendingFor(db, p.branchId, p.id, p.now, false);
  if (c.requestedBy !== p.userId && !(await auth.can(p.userId, p.branchId, def(c.kind).permission))) throw new DomainError('FORBIDDEN', 'Bạn không có quyền từ chối việc này.', 403);
  const [r] = await db.update(agentCommands).set({ status: 'rejected', decidedBy: p.userId, decidedAt: p.now, reason: p.reason }).where(and(eq(agentCommands.id, c.id), eq(agentCommands.status, 'pending'), isNull(agentCommands.decidedBy))).returning();
  if (!r) throw new DomainError('AGENT_COMMAND_DECIDED', 'Lệnh này đã được duyệt / từ chối.');
  await db.transaction((tx) => audit(tx, { actor: p.actor, action: 'agent_reject', entity: 'agent_commands', entityId: c.id, after: { reason: p.reason } }));
  return r;
}

/**
 * Kiểm tra 13/12 (vòng 1, lỗi 8): kết quả và tham số của lệnh chỉ trả cho người gửi lệnh hoặc người có quyền của chính việc đó
 * (trước: ai dùng được trợ lý cũng đọc được kết quả lệnh của người khác, VD sổ tiền, công nợ).
 */
export async function listCommands(db: Db, branchId: string, status: string | undefined, viewer: { userId: string; can: (perm: string) => Promise<boolean> }) {
  const where = [eq(agentCommands.branchId, branchId)];
  if (status === 'pending' || status === 'executed' || status === 'rejected' || status === 'failed') where.push(eq(agentCommands.status, status));
  const rows = await db.select().from(agentCommands).where(and(...where)).orderBy(desc(agentCommands.createdAt)).limit(200);
  const allowed = new Map<string, boolean>();
  const out = [];
  for (const c of rows) {
    let ok = c.requestedBy === viewer.userId;
    if (!ok) {
      let perm: string | null = null;
      try {
        perm = def(c.kind).permission;
      } catch {
        perm = null;
      }
      if (perm) {
        if (!allowed.has(perm)) allowed.set(perm, await viewer.can(perm));
        ok = allowed.get(perm)!;
      }
    }
    out.push(ok ? c : { ...c, result: null, params: {}, prompt: null, hidden: true });
  }
  return out;
}
