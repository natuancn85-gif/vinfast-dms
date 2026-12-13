/**
 * T14 — Bảng lệch tập trung: mọi cảnh báo của chi nhánh, theo nhóm / mức; ghi chú, giao việc, tạm ẩn, đóng tay;
 * "Việc của tôi" theo vai trò + việc được giao + hộp duyệt; số liệu cho báo sáng.
 * Cảnh báo vẫn do từng module mở / đóng qua `syncAlerts`; ở đây chỉ đọc và thêm thao tác của người.
 */
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { branchPermissions, agentCommands, alertNotes, alerts, cashShifts, roles, stockCountLines, stockCounts, userBranchRoles, users, vehicleSales, type Db, type Tx } from '@vin/db';
import { AGENT_APPROVE_PERMISSION, ALERT_AREAS, ALERT_CATALOG, alertDef, Decimal, hasPermission, needsOwner, vnDay, type AlertArea } from '@vin/shared';
import { APPROVAL_DOMAIN_PERMISSION, hasBranchPermission, pendingApprovalRequests } from '../../approvals/index.js';
import { countDiffValue } from '../../inventory/index.js';
import { DomainError } from '../../../common/domain-error.js';

type Q = Db | Tx;

export interface BoardFilter {
  area?: string;
  severity?: string;
  code?: string;
  /** Gồm cả cảnh báo đang tạm ẩn. */
  includeSnoozed?: boolean;
  status?: 'open' | 'resolved';
}

const days = (from: Date, now: Date) => Math.max(0, Math.round((Date.parse(vnDay(now)) - Date.parse(vnDay(from))) / 86_400_000));

function decorate<T extends { code: string; openedAt: Date }>(a: T, now: Date) {
  const d = alertDef(a.code);
  return { ...a, title: d.title, area: d.area, areaName: ALERT_AREAS[d.area], severity: d.severity, owners: d.owners, todo: d.todo, manual: !!d.manual, ageDays: days(a.openedAt, now) };
}

/** Đỏ trước, rồi lâu nhất trước. */
const order = (a: { severity: string; ageDays: number }, b: { severity: string; ageDays: number }) => (a.severity === b.severity ? b.ageDays - a.ageDays : a.severity === 'red' ? -1 : 1);

/** Số dòng tối đa trả về một lần (W14: cắt SAU khi lọc và xếp đỏ trước, lâu nhất trước — cảnh báo đỏ cũ không bị đẩy ra ngoài). */
export const BOARD_LIMIT = 2000;
const RED_CODES = Object.entries(ALERT_CATALOG)
  .filter(([, d]) => d.severity === 'red')
  .map(([c]) => c);

export async function board(q: Q, branchId: string, f: BoardFilter, now: Date) {
  const where = [eq(alerts.branchId, branchId), f.status === 'resolved' ? isNotNull(alerts.resolvedAt) : isNull(alerts.resolvedAt)];
  if (f.code) where.push(eq(alerts.code, f.code));
  if (f.status === 'resolved') where.push(gte(alerts.resolvedAt, new Date(now.getTime() - 30 * 86_400_000)));
  if (f.area || f.severity) {
    const codes = Object.keys(ALERT_CATALOG).filter((c) => {
      const d = alertDef(c);
      return (!f.area || d.area === f.area) && (!f.severity || d.severity === f.severity);
    });
    if (!codes.length) return { items: [], summary: summarize([]), truncated: false };
    where.push(inArray(alerts.code, codes));
  }
  if (!f.includeSnoozed && f.status !== 'resolved') where.push(sql`(${alerts.snoozedUntil} is null or ${alerts.snoozedUntil} <= ${now})`);
  const rows = await q
    .select({ a: alerts, assignee: users.username })
    .from(alerts)
    .leftJoin(users, eq(users.id, alerts.assignedTo))
    .where(and(...where))
    .orderBy(sql`case when ${inArray(alerts.code, RED_CODES)} then 0 else 1 end`, asc(alerts.openedAt))
    .limit(BOARD_LIMIT + 1);
  const items = rows
    .slice(0, BOARD_LIMIT)
    .map((r) => ({ ...decorate(r.a, now), assignee: r.assignee, snoozed: !!r.a.snoozedUntil && r.a.snoozedUntil > now }))
    .sort(order);
  // Đếm tổng bằng SQL (không bị giới hạn số dòng).
  const counts = await q
    .select({ code: alerts.code, n: sql<number>`count(*) filter (where ${alerts.snoozedUntil} is null or ${alerts.snoozedUntil} <= ${now})::int` })
    .from(alerts)
    .where(and(...where))
    .groupBy(alerts.code);
  return { items, summary: summarizeCounts(counts), truncated: rows.length > BOARD_LIMIT };
}

function summarizeCounts(counts: readonly { code: string; n: number }[]) {
  const by = new Map<AlertArea, { red: number; yellow: number }>();
  for (const c of counts) {
    if (!c.n) continue;
    const d = alertDef(c.code);
    const x = by.get(d.area) ?? { red: 0, yellow: 0 };
    if (d.severity === 'red') x.red += c.n;
    else x.yellow += c.n;
    by.set(d.area, x);
  }
  const areas = [...by.entries()].map(([area, c]) => ({ area, name: ALERT_AREAS[area], ...c })).sort((a, b) => b.red - a.red || b.yellow - a.yellow);
  return { red: areas.reduce((s, a) => s + a.red, 0), yellow: areas.reduce((s, a) => s + a.yellow, 0), areas };
}

export function summarize(items: { area: AlertArea; severity: string; snoozed?: boolean }[]) {
  const by = new Map<AlertArea, { red: number; yellow: number }>();
  for (const a of items) {
    if (a.snoozed) continue;
    const x = by.get(a.area) ?? { red: 0, yellow: 0 };
    a.severity === 'red' ? x.red++ : x.yellow++;
    by.set(a.area, x);
  }
  const areas = [...by.entries()].map(([area, c]) => ({ area, name: ALERT_AREAS[area], ...c })).sort((a, b) => b.red - a.red || b.yellow - a.yellow);
  return { red: areas.reduce((s, a) => s + a.red, 0), yellow: areas.reduce((s, a) => s + a.yellow, 0), areas };
}

async function openAlert(tx: Tx, branchId: string, id: string) {
  const [a] = await tx.select().from(alerts).where(eq(alerts.id, id)).for('update');
  if (!a || a.branchId !== branchId) throw new DomainError('ALERT_NOT_FOUND', 'Không tìm thấy cảnh báo.', 404);
  if (a.resolvedAt) throw new DomainError('ALERT_RESOLVED', 'Cảnh báo này đã đóng.');
  return a;
}

export async function alertView(q: Q, branchId: string, id: string, now: Date) {
  const [a] = await q.select().from(alerts).where(eq(alerts.id, id));
  if (!a || a.branchId !== branchId) throw new DomainError('ALERT_NOT_FOUND', 'Không tìm thấy cảnh báo.', 404);
  const to = alias(users, 'assignee');
  const notes = await q
    .select({ n: alertNotes, by: users.username, to: to.username })
    .from(alertNotes)
    .leftJoin(users, eq(users.id, alertNotes.createdBy))
    .leftJoin(to, eq(to.id, alertNotes.assignedTo))
    .where(eq(alertNotes.alertId, id))
    .orderBy(asc(alertNotes.createdAt));
  const [who] = a.assignedTo ? await q.select({ u: users.username }).from(users).where(eq(users.id, a.assignedTo)) : [];
  return { alert: { ...decorate(a, now), assignee: who?.u ?? null }, notes: notes.map((x) => ({ ...x.n, by: x.by, assignee: x.to })) };
}

export async function noteAlert(db: Db, p: { branchId: string; id: string; userId: string; text: string; now: Date }) {
  return db.transaction(async (tx) => {
    const a = await openAlert(tx, p.branchId, p.id);
    await tx.insert(alertNotes).values({ alertId: a.id, kind: 'note', text: p.text, createdBy: p.userId });
    return alertView(tx, p.branchId, a.id, p.now);
  });
}

export async function assignAlert(db: Db, p: { branchId: string; id: string; userId: string; assignee: string; text?: string; now: Date }) {
  return db.transaction(async (tx) => {
    const a = await openAlert(tx, p.branchId, p.id);
    // W16: chỉ giao cho người đang làm (tài khoản chưa khóa) ở chi nhánh này.
    const [ok] = await tx
      .select({ u: userBranchRoles.userId })
      .from(userBranchRoles)
      .innerJoin(users, eq(users.id, userBranchRoles.userId))
      .where(and(eq(userBranchRoles.userId, p.assignee), eq(userBranchRoles.branchId, p.branchId), eq(users.active, true)));
    if (!ok) throw new DomainError('ALERT_ASSIGNEE_INVALID', 'Người được giao không làm ở chi nhánh này hoặc tài khoản đã khóa.');
    await tx.update(alerts).set({ assignedTo: p.assignee }).where(eq(alerts.id, a.id));
    await tx.insert(alertNotes).values({ alertId: a.id, kind: 'assign', assignedTo: p.assignee, text: p.text ?? null, createdBy: p.userId });
    return alertView(tx, p.branchId, a.id, p.now);
  });
}

/** Tạm ẩn tối đa 7 ngày, phải ghi lý do (đang chờ VinFast, khách hẹn...). */
/** W17 (TẠM): số lần tạm ẩn tối đa của cảnh báo vàng khi không phải chủ đại lý. */
export const YELLOW_SNOOZE_MAX = 3;

/**
 * Kiểm tra 13/12 (vòng 11, lỗi 1): đếm số lần tạm ẩn theo VIỆC bị cảnh báo (cùng chi nhánh, mã, chứng từ), trong 30 ngày, không theo
 * từng dòng cảnh báo. Trước: bấm "Đã xử lý" một cảnh báo tự kiểm, lần kiểm sau mở lại thành dòng mới, số lần ẩn về 0, ẩn tiếp được mãi.
 */
async function snoozeCount(tx: Tx, a: { id: string; branchId: string | null; code: string; refId: string | null; dmsRef: string | null }) {
  const r = await tx.execute<{ n: number }>(sql`
    select count(*)::int n from alert_notes n join alerts x on x.id = n.alert_id
    where n.kind = 'snooze' and (x.id = ${a.id} or (x.branch_id is not distinct from ${a.branchId} and x.code = ${a.code}
      and x.ref_id is not distinct from ${a.refId} and x.dms_ref is not distinct from ${a.dmsRef} and n.created_at > now() - interval '30 days'))`);
  return r.rows[0]!.n;
}

export async function snoozeAlert(db: Db, p: { branchId: string; id: string; userId: string; days: number; text: string; now: Date }) {
  if (p.days < 1 || p.days > 7) throw new DomainError('ALERT_SNOOZE_DAYS', 'Tạm ẩn từ 1 đến 7 ngày.');
  return db.transaction(async (tx) => {
    const a = await openAlert(tx, p.branchId, p.id);
    if (alertDef(a.code).severity === 'red' && p.days > 3) throw new DomainError('ALERT_SNOOZE_DAYS', 'Cảnh báo đỏ chỉ tạm ẩn tối đa 3 ngày.');
    // W15: cảnh báo đỏ chỉ tạm ẩn MỘT lần; ẩn tiếp phải là chủ đại lý (không giấu mãi bằng cách ẩn lặp lại).
    if (alertDef(a.code).severity === 'red' && !(await hasBranchPermission(tx, p.userId, p.branchId, 'approve.owner'))) {
      const n = { n: await snoozeCount(tx, a) };
      if (n!.n > 0) throw new DomainError('ALERT_SNOOZE_AGAIN', 'Cảnh báo đỏ này đã tạm ẩn một lần. Xử lý hoặc nhờ chủ đại lý cho ẩn tiếp.', 403);
    }
    // W17 (TẠM, chờ anh chốt): cảnh báo vàng tạm ẩn tối đa 3 lần; lần thứ 4 phải chủ đại lý.
    if (alertDef(a.code).severity !== 'red' && !(await hasBranchPermission(tx, p.userId, p.branchId, 'approve.owner'))) {
      const n = { n: await snoozeCount(tx, a) };
      if (n!.n >= YELLOW_SNOOZE_MAX) throw new DomainError('ALERT_SNOOZE_AGAIN', `Cảnh báo này đã tạm ẩn ${n!.n} lần. Xử lý hoặc nhờ chủ đại lý cho ẩn tiếp.`, 403);
    }
    const until = new Date(p.now.getTime() + p.days * 86_400_000);
    await tx.update(alerts).set({ snoozedUntil: until }).where(eq(alerts.id, a.id));
    await tx.insert(alertNotes).values({ alertId: a.id, kind: 'snooze', until, text: p.text, createdBy: p.userId });
    return alertView(tx, p.branchId, a.id, p.now);
  });
}

/**
 * Đóng tay. Mã tự kiểm (manual = false) cũng đóng được, nhưng lần kiểm sau còn lệch thì mở lại — trả `willReopen` để màn hình báo.
 */
/** W16: cảnh báo về chính quyết định của quản lý (cho đếm lại ca lệch): chỉ chủ đại lý đóng. */
/** W21: tiền mặt sửa thành chuyển khoản là việc của quản lý (docs.cancel) → quản lý không tự đóng cảnh báo về việc mình làm. */
// W43 (Gemini H1): mở ca lệch tiền — người duyệt (quản lý) không tự đóng cảnh báo của chính việc mình duyệt.
const OWNER_CLOSES = new Set(['SHIFT_REOPENED', 'PAYMENT_FIXED_TO_BANK', 'SHIFT_OPENING_GAP']);

export async function resolveAlert(db: Db, p: { branchId: string; id: string; userId: string; username: string; text: string; now: Date }) {
  return db.transaction(async (tx) => {
    const a = await openAlert(tx, p.branchId, p.id);
    if (OWNER_CLOSES.has(a.code) && !(await hasBranchPermission(tx, p.userId, p.branchId, 'approve.owner')))
      throw new DomainError('ALERT_OWNER_CLOSES', 'Cảnh báo này chỉ chủ đại lý đóng.', 403);
    await tx.update(alerts).set({ resolvedAt: p.now, resolvedBy: p.username }).where(eq(alerts.id, a.id));
    await tx.insert(alertNotes).values({ alertId: a.id, kind: 'resolve', text: p.text, createdBy: p.userId });
    return { ...(await alertView(tx, p.branchId, a.id, p.now)), willReopen: !alertDef(a.code).manual };
  });
}

// ---------------------------------------------------------------- hộp duyệt, việc của tôi

const levelFor = (kind: string, amount: Decimal | null) => (needsOwner(kind, amount) ? ('owner' as const) : ('manager' as const));

/** Việc chờ duyệt ở chi nhánh: ca lệch tiền, ưu đãi bán xe vượt ngưỡng, kiểm kê lệch, phiếu xin duyệt. `level` = ai phải duyệt (chặn ở máy chủ, W10). */
export async function approvalsInbox(q: Q, branchId: string, now: Date) {
  const shifts = await q
    .select({ s: cashShifts, who: users.username })
    .from(cashShifts)
    .innerJoin(users, eq(users.id, cashShifts.userId))
    .where(and(eq(cashShifts.branchId, branchId), eq(cashShifts.status, 'pending_approval')));
  const sales = await q
    .select()
    .from(vehicleSales)
    .where(and(eq(vehicleSales.branchId, branchId), eq(vehicleSales.needsApproval, true), isNull(vehicleSales.approvedBy), sql`${vehicleSales.status} <> 'cancelled'`));
  const counts = await q
    .select({ c: stockCounts, diffLines: sql<number>`count(${stockCountLines.id}) filter (where ${stockCountLines.countedQty} is distinct from ${stockCountLines.expectedQty})::int` })
    .from(stockCounts)
    .leftJoin(stockCountLines, eq(stockCountLines.countId, stockCounts.id))
    .where(and(eq(stockCounts.branchId, branchId), eq(stockCounts.status, 'submitted')))
    .groupBy(stockCounts.id);
  const items = [
    ...shifts.map(({ s, who }) => ({ kind: 'shift_cash_diff' as const, id: s.id, title: `Ca của ${who} lệch tiền mặt ${new Decimal(s.diff ?? 0).toFixed(0)}đ`, amount: s.diff, level: levelFor('shift_cash_diff', new Decimal(s.diff ?? 0)), since: s.closedAt ?? s.openedAt, action: `POST /cash/shifts/${s.id}/approve` })),
    // W40 (Gemini vòng 5): ưu đãi gồm cả giảm giá dòng bán kèm (cùng cách tính với nút Duyệt) để hộp duyệt chỉ đúng cấp.
    ...sales.map((s) => {
      // W43 (Gemini G3): cả giá trị quà tặng / bán dưới giá (hidden), như extrasOffer ở đơn xe.
      const d = new Decimal(s.discount).plus(((s.extras ?? []) as { discount?: string; hidden?: string }[]).reduce((a, e) => a.plus(e.discount ?? '0').plus(e.hidden ?? '0'), new Decimal(0)));
      return { kind: 'vehicle_discount' as const, id: s.id, title: `Ưu đãi ${d.toFixed(0)}đ đơn xe ${s.model}`, amount: d.toFixed(0), level: levelFor('vehicle_discount', d), since: s.createdAt, action: `POST /vehicle-sales/${s.id}/approve` };
    }),
    ...(await pendingApprovalRequests(q, branchId)).map(({ a, who }) => ({ kind: 'request' as const, approvalKind: a.kind, id: a.id, title: `${who} xin duyệt: ${a.summary}`, amount: a.amount, level: levelFor(a.kind, a.amount ? new Decimal(a.amount) : null), since: a.createdAt, action: `POST /approvals/requests/${a.id}/decision` })),
    ...(await Promise.all(
      counts.map(async ({ c, diffLines }) => {
        const v = await countDiffValue(q, c);
        return { kind: 'count_diff' as const, id: c.id, title: `Kiểm kê lệch ${diffLines} dòng, ${v.toFixed(0)}đ theo giá vốn`, amount: v.toFixed(0), level: levelFor('count_diff', v), since: c.submittedAt ?? c.createdAt, action: `POST /inventory/counts/${c.id}/decision` };
      }),
    )),
  ];
  return items.map((i) => ({ ...i, ageDays: days(i.since, now) })).sort((a, b) => b.ageDays - a.ageDays);
}

/** Người làm ở chi nhánh (để giao cảnh báo). Chỉ tên đăng nhập, họ tên, vai trò. */
export async function branchUsers(q: Q, branchId: string) {
  const r = await q
    .select({ id: users.id, username: users.username, fullName: users.fullName, role: roles.name })
    .from(userBranchRoles)
    .innerJoin(users, eq(users.id, userBranchRoles.userId))
    .innerJoin(roles, eq(roles.id, userBranchRoles.roleId))
    .where(and(eq(userBranchRoles.branchId, branchId), eq(users.active, true)))
    .orderBy(asc(users.username));
  const m = new Map<string, { id: string; username: string; fullName: string; roles: string[] }>();
  for (const x of r) {
    const cur = m.get(x.id) ?? { id: x.id, username: x.username, fullName: x.fullName, roles: [] };
    cur.roles.push(x.role);
    m.set(x.id, cur);
  }
  return [...m.values()];
}

export async function rolesOf(q: Q, userId: string, branchId: string) {
  const r = await q.select({ code: roles.code, perms: branchPermissions }).from(userBranchRoles).innerJoin(roles, eq(roles.id, userBranchRoles.roleId)).where(and(eq(userBranchRoles.userId, userId), eq(userBranchRoles.branchId, branchId)));
  return { codes: r.map((x) => x.code), perms: [...new Set(r.flatMap((x) => x.perms))] };
}

/** Việc của tôi: cảnh báo đúng vai trò mình (chủ đại lý: tất cả), cảnh báo được giao cho mình, việc chờ mình duyệt. */
export async function myWork(q: Q, p: { branchId: string; userId: string; now: Date }) {
  const { codes, perms } = await rolesOf(q, p.userId, p.branchId);
  const all = (await board(q, p.branchId, {}, p.now)).items;
  const isOwner = codes.includes('owner') || perms.includes('*');
  const mine = all.filter((a) => a.assignedTo === p.userId || (!a.assignedTo && (isOwner || a.owners.some((o) => codes.includes(o)))));
  // W17: duyệt mức chủ theo QUYỀN approve.owner (vai trò tự đặt như "Phó giám đốc"), không chỉ theo mã vai trò 'owner'.
  const canOwner = isOwner || hasPermission(perms, 'approve.owner');
  const canApprove = canOwner || hasPermission(perms, 'approve.manager');
  // W15: chỉ việc thuộc phần mình phụ trách (quyền chuyên môn của loại việc).
  const inArea = (kind: string) => isOwner || !APPROVAL_DOMAIN_PERMISSION[kind] || hasPermission(perms, APPROVAL_DOMAIN_PERMISSION[kind]!);
  const approvals = canApprove ? (await approvalsInbox(q, p.branchId, p.now)).filter((x) => (canOwner || x.level === 'manager') && inArea(('approvalKind' in x ? x.approvalKind : undefined) ?? x.kind)) : [];
  // W12: lệnh trợ lý chờ duyệt (ghi sổ bảo hành, GSM, đợt claim) — người khác xin.
  // W17: theo quyền của chính loại lệnh (kế toán có claims.manage thấy, quản lý không có thì không), kể cả lệnh chạy dở chờ duyệt lại.
  const agent = (
    await q
      .select({ id: agentCommands.id, kind: agentCommands.kind, prompt: agentCommands.prompt, createdAt: agentCommands.createdAt, decidedBy: agentCommands.decidedBy, decidedAt: agentCommands.decidedAt })
      .from(agentCommands)
      .where(
        and(
          eq(agentCommands.branchId, p.branchId),
          eq(agentCommands.status, 'pending'),
          sql`(${agentCommands.decidedBy} is null or ${agentCommands.decidedAt} < ${new Date(p.now.getTime() - 2 * 60_000)})`,
          sql`${agentCommands.requestedBy} is distinct from ${p.userId}`,
        ),
      )
      .orderBy(asc(agentCommands.createdAt))
  )
    .filter((c) => isOwner || (AGENT_APPROVE_PERMISSION[c.kind] ? hasPermission(perms, AGENT_APPROVE_PERMISSION[c.kind]!) : hasPermission(perms, 'approve.manager')))
    .map((c) => ({ id: c.id, kind: c.kind, prompt: c.prompt, createdAt: c.createdAt, retry: !!c.decidedBy }));
  return { roles: codes, alerts: mine, summary: summarize(mine), approvals, agentCommands: agent };
}

/** Thống kê cho báo sáng / báo cáo quản lý: mới mở trong 24 giờ, đã đóng trong 24 giờ, đang mở theo nhóm, đóng trung bình mất bao lâu (30 ngày). */
export async function alertStats(q: Q, branchId: string, now: Date) {
  const since = new Date(now.getTime() - 86_400_000);
  const open = await board(q, branchId, { includeSnoozed: true }, now);
  const [r] = (await q.execute(sql`
    select count(*) filter (where created_at >= ${since})::int "opened24h",
           count(*) filter (where resolved_at >= ${since})::int "resolved24h",
           coalesce(round(avg(extract(epoch from resolved_at - created_at) / 86400) filter (where resolved_at >= ${new Date(now.getTime() - 30 * 86_400_000)}), 1), 0)::text "avgDaysToResolve"
    from alerts where branch_id = ${branchId}`)).rows as { opened24h: number; resolved24h: number; avgDaysToResolve: string }[];
  const newRed = open.items.filter((a) => a.severity === 'red' && a.openedAt >= since).slice(0, 10);
  // W12: cảnh báo đỏ TỰ KIỂM bị bấm "Đã xử lý" bằng tay trong 24 giờ: lệch có thể chưa hết (chỉ mở lại ở lần kiểm sau) → báo chủ đại lý.
  const hand = (await q.execute(sql`
    select a.id, a.code, a.message, a.resolved_by "by", n.text "note"
    from alerts a join alert_notes n on n.alert_id = a.id and n.kind = 'resolve'
    where a.branch_id = ${branchId} and a.resolved_at >= ${since}
    order by a.resolved_at desc`)).rows as { id: string; code: string; message: string; by: string; note: string | null }[];
  const handClosedRed = hand
    // W15: cảnh báo đỏ về tiền (đóng tay theo thiết kế: mở ca thiếu, cho đếm lại) cũng báo chủ khi bị đóng.
    .filter((a) => alertDef(a.code).severity === 'red' && (!alertDef(a.code).manual || alertDef(a.code).area === 'cash'))
    .slice(0, 10)
    .map((a) => ({ id: a.id, code: a.code, title: alertDef(a.code).title, message: a.message, by: a.by, note: a.note }));
  // W15: cảnh báo đỏ đang tạm ẩn cũng lên báo sáng (ai ẩn, tới bao giờ).
  const snoozedRed = open.items
    .filter((a) => a.severity === 'red' && a.snoozed)
    .slice(0, 10)
    .map((a) => ({ id: a.id, code: a.code, title: a.title, message: a.message, until: a.snoozedUntil }));
  // W17: cảnh báo vàng đang tạm ẩn cũng lên báo sáng (đếm + vài dòng), để không giấu mãi lệch kho / nợ xưởng.
  const snoozedOther = open.items.filter((a) => a.severity !== 'red' && a.snoozed);
  return {
    ...r!,
    open: open.summary,
    newRed: newRed.map((a) => ({ id: a.id, code: a.code, title: a.title, message: a.message })),
    handClosedRed,
    snoozedRed,
    snoozedYellowCount: snoozedOther.length,
    snoozedYellow: snoozedOther.slice(0, 10).map((a) => ({ id: a.id, code: a.code, title: a.title, message: a.message, until: a.snoozedUntil })),
  };
}

