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
import { and, desc, eq, isNull } from 'drizzle-orm';
import { agentCommands, type Db } from '@vin/db';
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
    permission: 'alerts.view',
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
    permission: 'money.view',
    writes: false,
    params: none,
    run: async (c) => {
      const [dms, open, pending] = await Promise.all([loadReceivables(c.db, c.branchId, c.now), openItems(c.db, c.branchId, c.now), pendingBookings(c.db, c.branchId)]);
      return { byDms: dms.grand.toFixed(0), totals: dms.totals.map((t) => ({ kind: t.kind, owed: t.owed.toFixed(0) })), openItems: open, pending };
    },
  }),
  'claims.batch.create': kind({
    title: 'Mở đợt claim hỗ trợ bán xe tuần',
    permission: 'claims.manage',
    writes: true,
    params: z.object({ upTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), note: z.string().max(300).optional() }).strict(),
    run: (c, p) => createClaimBatch(c.db, { key: c.commandId, branchId: c.branchId, userId: c.userId, actor: c.actor, dto: p, now: c.now }),
  }),
  'gsm.book': kind({
    title: 'Ghi sổ GSM VinFast đã duyệt',
    permission: 'claims.manage',
    writes: true,
    params: z.object({ dmsGsmNo: z.string().min(1).max(60) }).strict(),
    run: (c, p) => bookGsm(c.db, c.engine, { key: c.commandId, branchId: c.branchId, dmsGsmNo: p.dmsGsmNo, userId: c.userId, actor: c.actor }),
  }),
  'warranty.book': kind({
    title: 'Ghi sổ bảo hành VinFast đã duyệt',
    permission: 'vf.ledger.manage',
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
    const msg = e instanceof DomainError ? `${e.code}: ${e.message}` : 'Lỗi khi chạy lệnh';
    await c.db.update(agentCommands).set({ status: 'failed', error: msg }).where(eq(agentCommands.id, c.commandId));
  }
}

export async function submitCommand(
  db: Db,
  engine: PostingEngine,
  auth: AuthService,
  p: { key: string; branchId: string; userId: string; actor: string; kind: string; params: unknown; source: 'user' | 'ai'; prompt?: string; now: Date },
) {
  const [old] = await db.select().from(agentCommands).where(eq(agentCommands.id, p.key));
  if (old) {
    if (old.branchId !== p.branchId || old.kind !== p.kind) throw new DomainError('IDEMPOTENCY_CONFLICT', 'Khóa gửi trùng đã dùng cho lệnh khác', 409);
    return { command: old, duplicate: true };
  }
  const d = def(p.kind);
  const parsed = d.params.safeParse(p.params ?? {});
  if (!parsed.success) throw new DomainError('AGENT_PARAMS_INVALID', `Tham số lệnh không đúng: ${parsed.error.issues.map((i) => i.message).join('; ')}`);
  if (!d.writes && !(await auth.can(p.userId, p.branchId, d.permission))) throw new DomainError('FORBIDDEN', 'Bạn không có quyền xem việc này.', 403);
  await db.insert(agentCommands).values({ id: p.key, branchId: p.branchId, kind: p.kind, params: parsed.data, source: p.source, prompt: p.prompt ?? null, requestedBy: p.userId });
  await db.transaction((tx) => audit(tx, { actor: p.actor, action: 'agent_submit', entity: 'agent_commands', entityId: p.key, after: { kind: p.kind, params: parsed.data, source: p.source } }));
  if (!d.writes) await execute({ db, engine, branchId: p.branchId, commandId: p.key, userId: p.userId, actor: p.actor, now: p.now }, p.kind, parsed.data);
  const [c] = await db.select().from(agentCommands).where(eq(agentCommands.id, p.key));
  return { command: c!, duplicate: false };
}

async function pendingFor(db: Db, branchId: string, id: string) {
  const [c] = await db.select().from(agentCommands).where(eq(agentCommands.id, id));
  if (!c || c.branchId !== branchId) throw new DomainError('AGENT_COMMAND_NOT_FOUND', 'Không tìm thấy lệnh.', 404);
  if (c.status !== 'pending' || c.decidedBy) throw new DomainError('AGENT_COMMAND_DECIDED', 'Lệnh này đã được duyệt / từ chối.');
  return c;
}

/** Duyệt rồi chạy. Người duyệt khác người xin, có quyền của chính việc đó. */
export async function approveCommand(db: Db, engine: PostingEngine, auth: AuthService, p: { branchId: string; id: string; userId: string; actor: string; now: Date }) {
  const c = await pendingFor(db, p.branchId, p.id);
  const d = def(c.kind);
  if (c.requestedBy === p.userId) throw new DomainError('AGENT_SELF_APPROVE', 'Người xin lệnh không tự duyệt được. Nhờ người khác duyệt.', 403);
  if (!(await auth.can(p.userId, p.branchId, d.permission))) throw new DomainError('FORBIDDEN', 'Bạn không có quyền duyệt việc này.', 403);
  const [won] = await db.update(agentCommands).set({ decidedBy: p.userId, decidedAt: p.now }).where(and(eq(agentCommands.id, c.id), eq(agentCommands.status, 'pending'), isNull(agentCommands.decidedBy))).returning();
  if (!won) throw new DomainError('AGENT_COMMAND_DECIDED', 'Lệnh này đã được duyệt / từ chối.');
  await db.transaction((tx) => audit(tx, { actor: p.actor, action: 'agent_approve', entity: 'agent_commands', entityId: c.id, after: { kind: c.kind } }));
  await execute({ db, engine, branchId: p.branchId, commandId: c.id, userId: c.requestedBy ?? p.userId, actor: p.actor, now: p.now }, c.kind, c.params);
  const [r] = await db.select().from(agentCommands).where(eq(agentCommands.id, c.id));
  return r!;
}

export async function rejectCommand(db: Db, p: { branchId: string; id: string; userId: string; actor: string; reason: string; now: Date }) {
  const c = await pendingFor(db, p.branchId, p.id);
  const [r] = await db.update(agentCommands).set({ status: 'rejected', decidedBy: p.userId, decidedAt: p.now, reason: p.reason }).where(and(eq(agentCommands.id, c.id), eq(agentCommands.status, 'pending'), isNull(agentCommands.decidedBy))).returning();
  if (!r) throw new DomainError('AGENT_COMMAND_DECIDED', 'Lệnh này đã được duyệt / từ chối.');
  await db.transaction((tx) => audit(tx, { actor: p.actor, action: 'agent_reject', entity: 'agent_commands', entityId: c.id, after: { reason: p.reason } }));
  return r;
}

export async function listCommands(db: Db, branchId: string, status?: string) {
  const where = [eq(agentCommands.branchId, branchId)];
  if (status === 'pending' || status === 'executed' || status === 'rejected' || status === 'failed') where.push(eq(agentCommands.status, status));
  return db.select().from(agentCommands).where(and(...where)).orderBy(desc(agentCommands.createdAt)).limit(200);
}
