/**
 * W33 — Phân quyền nhân viên (anh dặn): danh sách nhân viên, vai trò (Quản lý, Kế toán, Bán hàng, Kỹ thuật, Kho…),
 * tick bật / tắt từng quyền của vai trò. Luật kiểm ở máy chủ (gọi thẳng API vẫn bị chặn):
 *  1. Không tự sửa quyền, tự khóa, tự đặt lại mật khẩu của chính mình.
 *  2. Không cấp quyền mình không có; quyền quản lý người dùng, công ty, duyệt của chủ chỉ chủ đại lý cấp; toàn quyền chỉ chủ đại lý.
 *  3. Không sửa người có quyền cao hơn / ngang mình (người chưa toàn quyền không sửa người có quyền quản lý người dùng).
 *  4. Quyền đi kèm phải đủ (đủ điều kiện mới mở): PERMISSION_REQUIRES.
 *  5. Vai trò Chủ đại lý không sửa được; vai trò mình đang giữ thì chỉ chủ đại lý sửa.
 *  6. Mỗi chi nhánh luôn còn ít nhất một chủ đại lý đang hoạt động.
 *  7. Chỉ sửa vai trò ở chi nhánh mình có quyền quản lý người dùng; vai trò ở chi nhánh khác giữ nguyên.
 *  8. Mọi thay đổi ghi nhật ký (trước, sau).
 */
import { securityAlert } from './security-alerts.js';
import { and, desc, eq, inArray, isNull, notInArray, sql } from 'drizzle-orm';
import { branchPermissions, branches, roles, staffProfiles, userBranchRoles, trustedDevices, userSessions, users, type Db, type Tx } from '@vin/db';
import { ALL, beyondActor, DEFAULT_ROLES, effectivePermissions, hasPermission, isLegacyPermission, isPermission, withRequires, missingRequires, OWNER_ONLY_PERMISSIONS, permLabel, type Permission } from '@vin/shared';
import { DomainError } from '../../../common/domain-error.js';
import { audit, snapshot } from './audit.service.js';
import { hashPassword, passwordProblem } from './password.js';

type Q = Db | Tx;
export interface Actor {
  id: string;
  username: string;
  branchId: string;
}

const BUILT_IN = new Set(DEFAULT_ROLES.map((r) => r.code));

/** Quyền của một người ở từng chi nhánh (gộp các vai trò). */
async function permsByBranch(q: Q, userId: string) {
  const rows = await q
    .select({ branchId: userBranchRoles.branchId, perms: branchPermissions })
    .from(userBranchRoles)
    .innerJoin(roles, eq(roles.id, userBranchRoles.roleId))
    .where(eq(userBranchRoles.userId, userId));
  const m = new Map<string, Set<string>>();
  for (const r of rows) {
    const s = m.get(r.branchId) ?? new Set<string>();
    for (const p of r.perms) s.add(p);
    m.set(r.branchId, s);
  }
  return m;
}

/** Bối cảnh người làm: quyền ở chi nhánh đang chọn, các chi nhánh được quản lý người dùng. */
async function actorCtx(q: Q, a: Actor, write?: 'user.create' | 'user.update') {
  const by = await permsByBranch(q, a.id);
  const here = [...(by.get(a.branchId) ?? [])];
  // W43 (Gemini G5): thao tác GHI chỉ trong chi nhánh mình có quyền ghi đó (trước: mọi chi nhánh có quyền XEM nhân viên →
  // quản lý chỉ được xem ở chi nhánh B vẫn gán / gỡ vai trò ở B; đặt lại vai trò còn xóa vai trò ở B).
  const scope = [...by.entries()].filter(([, s]) => hasPermission([...s], write ?? 'user.view')).map(([b]) => b);
  if (!hasPermission(here, 'user.view')) throw new DomainError('FORBIDDEN', 'Bạn không có quyền quản lý nhân viên ở chi nhánh này.', 403);
  return { perms: here, owner: here.includes(ALL), scope, by };
}
type Ctx = Awaited<ReturnType<typeof actorCtx>>;

const permList = (xs: readonly string[]) => xs.map(permLabel).join(', ');

/**
 * Người làm có sửa được người này không (trả lý do nếu không). So từng chi nhánh: ở chi nhánh nào người này có quyền
 * cao hơn / ngang người làm (ở chính chi nhánh đó) thì không sửa được.
 */
function editBlock(ctx: Ctx, a: Actor, target: { id: string; by: Map<string, Set<string>> }): string | null {
  if (target.id === a.id) return 'Không tự sửa quyền của chính mình: nhờ người quản lý khác hoặc chủ đại lý.';
  for (const b of ctx.scope) {
    const t = [...(target.by.get(b) ?? [])];
    const mine = [...(ctx.by.get(b) ?? [])];
    if (!t.length || mine.includes(ALL)) continue;
    if (t.includes(ALL)) return 'Người này là chủ đại lý: chỉ chủ đại lý khác sửa được.';
    if (hasPermission(t, 'user.update')) return 'Người này cũng quản lý nhân viên (ngang quyền bạn): chỉ chủ đại lý sửa được.';
    const over = beyondActor(mine, t);
    if (over.length) return `Người này có quyền bạn không có (${permList(over)}): chỉ người có quyền cao hơn sửa được.`;
  }
  return null;
}

/** Mỗi chi nhánh còn ít nhất một chủ đại lý đang hoạt động (gọi trong giao dịch, sau khi đổi). */
async function assertOwnersLeft(tx: Tx, branchIds: string[]) {
  for (const b of new Set(branchIds)) {
    const [r] = await tx.execute<{ n: number; name: string }>(sql`
      select (select count(distinct u.id)::int from user_branch_roles ubr join roles r on r.id = ubr.role_id join users u on u.id = ubr.user_id
        where ubr.branch_id = ${b} and u.active and '*' = any(r.permissions)) n, (select name from branches where id = ${b}) name`).then((x) => x.rows);
    if (!r || r.n < 1) throw new DomainError('LAST_OWNER', `Chi nhánh ${r?.name ?? ''} phải còn ít nhất một chủ đại lý đang hoạt động.`);
  }
}

// ---------------------------------------------------------------- đọc

/** Danh sách quyền, nhóm, quyền đi kèm và quyền của người đang xem (để màn tick khóa ô không được bật). */
export async function staffMeta(q: Q, a: Actor) {
  const ctx = await actorCtx(q, a);
  const bs = ctx.scope.length ? await q.select({ id: branches.id, name: branches.name, dealerCode: branches.dmsDealerCode }).from(branches).where(inArray(branches.id, ctx.scope)) : [];
  return { myPerms: ctx.perms, owner: ctx.owner, branches: bs, ownerOnly: OWNER_ONLY_PERMISSIONS };
}

export async function listRoles(q: Q, a: Actor) {
  const ctx = await actorCtx(q, a);
  const rows = await q.execute<{ id: string; code: string; name: string; description: string | null; permissions: string[]; users: number }>(sql`
    select r.id, r.code, r.name, r.description, r.permissions, (select count(distinct ubr.user_id)::int from user_branch_roles ubr join users u on u.id = ubr.user_id where ubr.role_id = r.id and u.active) users
    from roles r order by case when '*' = any(r.permissions) then 0 else 1 end, r.created_at`);
  const mine = new Set((await q.select({ r: userBranchRoles.roleId }).from(userBranchRoles).where(eq(userBranchRoles.userId, a.id))).map((x) => x.r));
  return rows.rows.map((r) => {
    let block: string | null = null;
    if (r.permissions.includes(ALL)) block = 'Vai trò chủ đại lý luôn toàn quyền, không sửa.';
    else if (!ctx.owner && mine.has(r.id)) block = 'Bạn đang giữ vai trò này: không tự sửa quyền của mình, nhờ chủ đại lý.';
    else if (!ctx.owner && beyondActor(ctx.perms, r.permissions).length) block = `Vai trò có quyền bạn không có (${permList(beyondActor(ctx.perms, r.permissions))}).`;
    return {
      ...r,
      builtIn: BUILT_IN.has(r.code),
      editBlock: block,
      assignable: !beyondActor(ctx.perms, r.permissions).length,
      missing: missingRequires(r.permissions),
    };
  });
}

export async function listStaff(q: Q, a: Actor) {
  const ctx = await actorCtx(q, a);
  if (!ctx.scope.length) return [];
  // W38: tài khoản tạo ngoài màn Nhân viên (lệnh tạo chủ, nhập tay) chưa có hồ sơ: cấp mã NV ngay để mọi người đều có mã.
  await q.execute(sql`insert into staff_profiles (user_id) select u.id from users u where not exists (select 1 from staff_profiles p where p.user_id = u.id) order by u.created_at on conflict do nothing`);
  const rows = await q.execute<{
    id: string;
    username: string;
    full_name: string;
    active: boolean;
    must_change_password: boolean;
    created_at: string;
    view_others_trans: boolean;
    view_others_customers: boolean;
    access_hours: { day: number; from: string; to: string }[] | null;
    last_seen: string | null;
    roles: { branchId: string; branchName: string; roleId: string; roleName: string; extra: string[] }[];
    profile: Record<string, string | null> | null;
  }>(sql`
    select u.id, u.username, u.full_name, u.active, u.must_change_password, u.created_at, u.view_others_trans, u.view_others_customers, u.access_hours,
      (select max(s.last_seen_at) from user_sessions s where s.user_id = u.id) last_seen,
      (select json_build_object('code', p.code, 'phone', p.phone, 'email', p.email, 'birthDate', p.birth_date, 'gender', p.gender, 'address', p.address, 'title', p.title, 'startDate', p.start_date, 'note', p.note)
        from staff_profiles p where p.user_id = u.id) profile,
      coalesce(json_agg(json_build_object('branchId', b.id, 'branchName', b.name, 'roleId', r.id, 'roleName', r.name, 'extra', ubr.extra_permissions) order by b.name, r.name) filter (where r.id is not null), '[]') roles
    from users u
    join user_branch_roles ubr on ubr.user_id = u.id
    join branches b on b.id = ubr.branch_id
    join roles r on r.id = ubr.role_id
    where u.id in (select user_id from user_branch_roles where branch_id in (${sql.join(
      ctx.scope.map((b) => sql`${b}`),
      sql`, `,
    )}))
    group by u.id order by u.active desc, u.full_name`);
  const out = [];
  for (const u of rows.rows) {
    const by = await permsByBranch(q, u.id);
    const perms = [...new Set([...by.values()].flatMap((s) => [...s]))];
    out.push({
      id: u.id,
      username: u.username,
      fullName: u.full_name,
      active: u.active,
      mustChangePassword: u.must_change_password,
      createdAt: new Date(u.created_at).toISOString(),
      viewOthersTrans: u.view_others_trans,
      viewOthersCustomers: u.view_others_customers,
      accessHours: u.access_hours ?? [],
      lastSeenAt: u.last_seen ? new Date(u.last_seen).toISOString() : null,
      roles: u.roles,
      profile: u.profile ?? {},
      perms,
      isMe: u.id === a.id,
      editBlock: editBlock(ctx, a, { id: u.id, by }),
    });
  }
  return out;
}

// ---------------------------------------------------------------- ghi

type Assign = { branchId: string; roleId: string; extra?: string[] };

async function checkAssignments(tx: Tx, ctx: Ctx, want: Assign[]) {
  const outside = want.filter((x) => !ctx.scope.includes(x.branchId));
  if (outside.length) throw new DomainError('FORBIDDEN', 'Chỉ gán vai trò ở chi nhánh bạn quản lý nhân viên.', 403);
  const ids = [...new Set(want.map((x) => x.roleId))];
  const rs = ids.length ? await tx.select().from(roles).where(inArray(roles.id, ids)) : [];
  if (rs.length !== ids.length) throw new DomainError('NOT_FOUND', 'Không thấy vai trò.', 404);
  // Gán ở chi nhánh nào thì so với quyền của người làm ở chính chi nhánh đó.
  for (const x of want) {
    const r = rs.find((y) => y.id === x.roleId)!;
    const over = beyondActor([...(ctx.by.get(x.branchId) ?? [])], r.permissions);
    if (over.length) throw new DomainError('ROLE_ABOVE_YOU', `Không gán được vai trò «${r.name}»: có quyền bạn không được cấp (${permList(over)}).`, 403);
    x.extra = extraOf(r.permissions, x.extra ?? []);
    const overX = beyondActor([...(ctx.by.get(x.branchId) ?? [])], x.extra);
    if (overX.length) throw new DomainError('ROLE_ABOVE_YOU', `Không tick thêm được quyền bạn không được cấp: ${permList(overX)}.`, 403);
  }
  return rs;
}

/** W43: quyền tick riêng hợp lệ, kèm ô bắt buộc (VD tick "sửa" thì kèm "xem"), bỏ những ô vai trò đã có. */
function extraOf(rolePerms: readonly string[], extra: readonly string[]): string[] {
  const bad = extra.filter((p) => !isPermission(p));
  if (bad.length) throw new DomainError('VALIDATION_FAILED', `Quyền không có trong danh sách: ${bad.join(', ')}.`);
  if (!extra.length || rolePerms.includes(ALL)) return [];
  const have = new Set(effectivePermissions(rolePerms));
  return withRequires(extra as Permission[]).filter((p) => !have.has(p)).sort();
}

export interface StaffProfileIn {
  fullName?: string;
  phone?: string;
  email?: string;
  birthDate?: string;
  gender?: string;
  address?: string;
  title?: string;
  startDate?: string;
  note?: string;
}

/** W38: ghi hồ sơ nhân viên (trường không gửi giữ nguyên; chuỗi rỗng = xóa). Số điện thoại không trùng. */
async function saveProfile(tx: Tx, userId: string, p: StaffProfileIn) {
  const v = (x: string | undefined) => (x === undefined ? undefined : x.trim() || null);
  const phone = v(p.phone)?.replace(/^\+?84/, '0') ?? v(p.phone);
  if (phone) {
    const dup = await tx.execute<{ full_name: string }>(sql`select u.full_name from staff_profiles s join users u on u.id = s.user_id where s.phone = ${phone} and s.user_id <> ${userId}`);
    if (dup.rows[0]) throw new DomainError('STAFF_PHONE_TAKEN', `Số điện thoại ${phone} đã là của ${dup.rows[0].full_name}.`, 409);
  }
  const set = { phone, email: v(p.email), birthDate: v(p.birthDate), gender: v(p.gender), address: v(p.address), title: v(p.title), startDate: v(p.startDate), note: v(p.note) };
  const clean = Object.fromEntries(Object.entries(set).filter(([, x]) => x !== undefined));
  await tx.insert(staffProfiles).values({ userId, ...clean }).onConflictDoUpdate({ target: staffProfiles.userId, set: { ...clean, updatedAt: new Date() } });
  if (p.fullName) await tx.update(users).set({ fullName: p.fullName.trim() }).where(eq(users.id, userId));
}

/** W38: sửa hồ sơ (người quản lý được sửa nhân viên mình; ai cũng sửa được hồ sơ của chính mình). Không đổi quyền. */
export async function updateStaffProfile(db: Db, a: Actor, userId: string, p: StaffProfileIn) {
  return db.transaction(async (tx) => {
    if (userId !== a.id) {
      const ctx = await actorCtx(tx, a, 'user.update');
      await targetOf(tx, ctx, a, userId, true);
    }
    const [old] = await tx.select().from(staffProfiles).where(eq(staffProfiles.userId, userId));
    const [oldU] = await tx.select({ fullName: users.fullName }).from(users).where(eq(users.id, userId));
    await saveProfile(tx, userId, p);
    const before = { ...snapshot(old), fullName: oldU?.fullName };
    // Chỉ ghi các trường có gửi lên (so được trước / sau).
    const after = Object.fromEntries(Object.entries({ ...p, phone: p.phone ? `${p.phone.slice(0, 4)}***${p.phone.slice(-3)}` : p.phone }).filter(([, v]) => v !== undefined));
    await audit(tx, { actor: a.username, action: 'staff_profile', entity: 'users', entityId: userId, before: Object.fromEntries(Object.keys(after).map((k) => [k, (before as Record<string, unknown>)[k] ?? null])), after });
    return { ok: true };
  });
}

export async function createStaff(db: Db, a: Actor, dto: { username: string; fullName: string; tempPassword: string; roles: Assign[]; profile?: StaffProfileIn }) {
  const bad = passwordProblem(dto.tempPassword, dto.username);
  if (bad) throw new DomainError('PASSWORD_WEAK', bad);
  return db.transaction(async (tx) => {
    const ctx = await actorCtx(tx, a, 'user.create');
    const want = dedupe(dto.roles);
    const rs = await checkAssignments(tx, ctx, want);
    const [old] = await tx.select({ id: users.id }).from(users).where(eq(users.username, dto.username));
    if (old) throw new DomainError('USERNAME_TAKEN', `Tên đăng nhập ${dto.username} đã có. Chọn tên khác.`, 409);
    const [u] = await tx.insert(users).values({ username: dto.username, fullName: dto.fullName, passwordHash: await hashPassword(dto.tempPassword), mustChangePassword: true }).returning();
    for (const x of want) await tx.insert(userBranchRoles).values({ userId: u!.id, branchId: x.branchId, roleId: x.roleId, extraPermissions: x.extra ?? [] });
    await saveProfile(tx, u!.id, { ...(dto.profile ?? {}), fullName: undefined });
    await audit(tx, { actor: a.username, action: 'staff_create', entity: 'users', entityId: u!.id, after: { username: u!.username, fullName: u!.fullName, roles: want.map((x) => ({ branchId: x.branchId, role: rs.find((r) => r.id === x.roleId)!.code, extra: x.extra ?? [] })) } });
    return { id: u!.id, username: u!.username };
  });
}

/** W42 (R1): mỗi chi nhánh đúng một vai trò; muốn thêm quyền thì sửa vai trò hoặc tạo vai trò mới. */
const dedupe = (xs: Assign[]) => {
  const out = [...new Map(xs.map((x) => [`${x.branchId}|${x.roleId}`, x])).values()];
  const seen = new Set<string>();
  for (const x of out) {
    if (seen.has(x.branchId)) throw new DomainError('ONE_ROLE_PER_BRANCH', 'Mỗi chi nhánh chỉ chọn một vai trò: muốn thêm quyền thì sửa vai trò hoặc tạo vai trò mới.');
    seen.add(x.branchId);
  }
  return out;
};

/**
 * `account`: việc tác động cả TÀI KHOẢN (khóa, đặt lại mật khẩu, khung giờ, phạm vi dữ liệu, thu hồi thiết bị, tên) —
 * W43 (Gemini vòng 11): người này còn làm ở chi nhánh mình không quản lý → chỉ chủ đại lý sửa
 * (trước đây quản lý chi nhánh A đặt lại được mật khẩu người làm quản lý ở chi nhánh B).
 */
async function targetOf(tx: Tx, ctx: Ctx, a: Actor, userId: string, account = false) {
  const [u] = await tx.select().from(users).where(eq(users.id, userId)).for('update');
  if (!u) throw new DomainError('NOT_FOUND', 'Không thấy nhân viên.', 404);
  const by = await permsByBranch(tx, u.id);
  if (![...by.keys()].some((b) => ctx.scope.includes(b))) throw new DomainError('NOT_FOUND', 'Không thấy nhân viên ở chi nhánh bạn quản lý.', 404);
  const block = editBlock(ctx, a, { id: u.id, by });
  if (block) throw new DomainError('STAFF_LOCKED', block, 403);
  if (account && !ctx.owner)
    for (const b of by.keys()) {
      if (!ctx.scope.includes(b))
        throw new DomainError('STAFF_OTHER_BRANCH', 'Người này còn làm ở chi nhánh bạn không quản lý: khóa, mật khẩu, khung giờ là cài đặt chung của tài khoản, nhờ chủ đại lý sửa.', 403);
    }
  return { u, by };
}

/** Đặt lại vai trò của nhân viên ở các chi nhánh mình quản lý (chi nhánh khác giữ nguyên). */
export async function setStaffRoles(db: Db, a: Actor, userId: string, dto: { roles: Assign[] }) {
  return db.transaction(async (tx) => {
    // Đổi quyền lần lượt (hai người cùng sửa một lúc không lách được luật "còn chủ đại lý").
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('staff-roles'))`);
    const ctx = await actorCtx(tx, a, 'user.update');
    const { u } = await targetOf(tx, ctx, a, userId);
    const want = dedupe(dto.roles);
    await checkAssignments(tx, ctx, want);
    const before = await tx.select({ branchId: userBranchRoles.branchId, roleId: userBranchRoles.roleId, extra: userBranchRoles.extraPermissions }).from(userBranchRoles).where(eq(userBranchRoles.userId, u.id));
    const keepOutside = before.filter((x) => !ctx.scope.includes(x.branchId));
    if (!want.length && !keepOutside.length) throw new DomainError('VALIDATION_FAILED', 'Nhân viên phải còn ít nhất một vai trò. Nghỉ việc thì bấm Khóa tài khoản.');
    await tx.delete(userBranchRoles).where(and(eq(userBranchRoles.userId, u.id), inArray(userBranchRoles.branchId, ctx.scope)));
    for (const x of want) await tx.insert(userBranchRoles).values({ userId: u.id, branchId: x.branchId, roleId: x.roleId, extraPermissions: x.extra ?? [] });
    await assertOwnersLeft(tx, ctx.scope);
    await securityAlert(tx, { code: 'SEC_ROLE_CHANGED', userId: u.id, refId: `staff|${u.id}|${Date.now()}`, message: `${a.username} đổi vai trò / quyền của ${u.username}.` });
    await audit(tx, { actor: a.username, action: 'staff_roles', entity: 'users', entityId: u.id, before: { roles: before }, after: { roles: [...keepOutside, ...want] } });
    return { ok: true };
  });
}

export async function setStaffActive(db: Db, a: Actor, userId: string, active: boolean) {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('staff-roles'))`);
    const ctx = await actorCtx(tx, a, 'user.update');
    const { u, by } = await targetOf(tx, ctx, a, userId, true);
    if (u.active === active) return { ok: true };
    await tx.update(users).set({ active }).where(eq(users.id, u.id));
    if (!active) await assertOwnersLeft(tx, [...by.keys()]);
    if (!active) await revokeAll(tx, u.id, `khóa tài khoản (${a.username})`);
    await audit(tx, { actor: a.username, action: active ? 'staff_unlock' : 'staff_lock', entity: 'users', entityId: u.id, before: { active: u.active }, after: { active } });
    return { ok: true };
  });
}

/** Đặt mật khẩu tạm mới (người quản lý tự gõ, nhân viên phải đổi khi đăng nhập). Máy đang đăng nhập bằng mật khẩu cũ bị đăng xuất. */
export async function resetStaffPassword(db: Db, a: Actor, userId: string, tempPassword: string) {
  const bad = passwordProblem(tempPassword);
  if (bad) throw new DomainError('PASSWORD_WEAK', bad);
  return db.transaction(async (tx) => {
    const ctx = await actorCtx(tx, a, 'user.update');
    const { u } = await targetOf(tx, ctx, a, userId, true);
    // W51: đặt lại mật khẩu (mất điện thoại, quên mật khẩu) cũng xóa xác thực 2 bước: người đó bật lại khi đăng nhập.
    await tx.update(users).set({ passwordHash: await hashPassword(tempPassword), mustChangePassword: true, totpSecret: null, totpEnabledAt: null, totpLastStep: null }).where(eq(users.id, u.id));
    await revokeAll(tx, u.id, `đặt mật khẩu tạm (${a.username})`);
    await audit(tx, { actor: a.username, action: 'staff_password_reset', entity: 'users', entityId: u.id });
    return { ok: true };
  });
}

/** W42: quyền gửi lên (có thể còn mã cũ) → mã mới, bỏ trùng. */
function normalizePerms(input: string[]) {
  const bad = input.filter((p) => p !== ALL && !isPermission(p) && !isLegacyPermission(p));
  if (bad.length) throw new DomainError('VALIDATION_FAILED', `Quyền không có: ${bad.join(', ')}.`);
  // Gửi quyền cũ (công cụ cũ, bản sao vai trò cũ): quy đổi rồi tự bật kèm quyền cần có, như bấm tick trên form.
  return input.some(isLegacyPermission) ? [...(input.includes(ALL) ? [ALL] : []), ...withRequires(input)] : effectivePermissions(input);
}

function checkRolePerms(ctx: Ctx, perms: string[]) {
  const bad = perms.filter((p) => p !== ALL && !isPermission(p));
  if (bad.length) throw new DomainError('VALIDATION_FAILED', `Quyền không có: ${bad.join(', ')}.`);
  if (perms.includes(ALL)) throw new DomainError('FORBIDDEN', 'Toàn quyền chỉ có ở vai trò Chủ đại lý.', 403);
  const over = beyondActor(ctx.perms, perms);
  if (over.length) throw new DomainError('ROLE_ABOVE_YOU', `Không bật được quyền bạn không được cấp: ${permList(over)}.`, 403);
  const miss = missingRequires(perms);
  if (miss.length) throw new DomainError('PERMISSION_REQUIRES', `Chưa đủ điều kiện: ${miss.map((m) => `«${permLabel(m.perm)}» cần bật «${m.needs.map(permLabel).join('», «')}»`).join('; ')}.`);
}

export async function createRole(db: Db, a: Actor, dto: { name: string; description?: string; permissions: string[] }) {
  return db.transaction(async (tx) => {
    const ctx = await actorCtx(tx, a);
    const perms = normalizePerms(dto.permissions);
    checkRolePerms(ctx, perms);
    const [dup] = await tx.select({ id: roles.id }).from(roles).where(sql`lower(${roles.name}) = lower(${dto.name})`);
    if (dup) throw new DomainError('ROLE_NAME_TAKEN', `Đã có vai trò «${dto.name}».`, 409);
    const [r] = await tx.insert(roles).values({ code: `custom_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, name: dto.name, description: dto.description || null, permissions: perms }).returning();
    await audit(tx, { actor: a.username, action: 'role_create', entity: 'roles', entityId: r!.id, after: { name: r!.name, description: r!.description, permissions: perms } });
    return r!;
  });
}

export async function updateRole(db: Db, a: Actor, roleId: string, dto: { name: string; description?: string; permissions: string[] }) {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('staff-roles'))`);
    const ctx = await actorCtx(tx, a, 'user.update');
    const [r] = await tx.select().from(roles).where(eq(roles.id, roleId)).for('update');
    if (!r) throw new DomainError('NOT_FOUND', 'Không thấy vai trò.', 404);
    if (r.permissions.includes(ALL)) throw new DomainError('FORBIDDEN', 'Vai trò chủ đại lý luôn toàn quyền, không sửa.', 403);
    if (!ctx.owner) {
      const [held] = await tx.select({ r: userBranchRoles.roleId }).from(userBranchRoles).where(and(eq(userBranchRoles.userId, a.id), eq(userBranchRoles.roleId, r.id)));
      if (held) throw new DomainError('FORBIDDEN', 'Bạn đang giữ vai trò này: không tự sửa quyền của mình, nhờ chủ đại lý.', 403);
      const over = beyondActor(ctx.perms, r.permissions);
      if (over.length) throw new DomainError('ROLE_ABOVE_YOU', `Vai trò có quyền bạn không có (${permList(over)}): không sửa được.`, 403);
      // W43 (Gemini G5): vai trò dùng chung cả công ty: đang gán cho người ở chi nhánh mình không quản lý thì sửa sẽ đổi quyền họ.
      const [elsewhere] = await tx
        .select({ b: userBranchRoles.branchId })
        .from(userBranchRoles)
        .where(and(eq(userBranchRoles.roleId, r.id), ctx.scope.length ? notInArray(userBranchRoles.branchId, ctx.scope) : sql`true`))
        .limit(1);
      if (elsewhere) throw new DomainError('ROLE_USED_ELSEWHERE', `Vai trò «${r.name}» đang dùng ở chi nhánh bạn không quản lý: nhờ chủ đại lý sửa, hoặc sao chép thành vai trò mới.`, 403);
    }
    const perms = normalizePerms(dto.permissions);
    checkRolePerms(ctx, perms);
    if (!ctx.owner) {
      // Kiểm tra 13/12 (vòng 4, lỗi 8): vai trò dùng ở chi nhánh nào thì quyền mới không được vượt quyền của người sửa ở chính chi nhánh đó.
      const used = await tx.selectDistinct({ b: userBranchRoles.branchId }).from(userBranchRoles).where(eq(userBranchRoles.roleId, r.id));
      for (const { b } of used) {
        const over = beyondActor([...(ctx.by.get(b) ?? [])], perms);
        if (over.length) throw new DomainError('ROLE_ABOVE_YOU', `Vai trò đang dùng ở chi nhánh mà bạn không có quyền: ${permList(over)}. Nhờ chủ đại lý sửa.`, 403);
      }
    }
    const [dup] = await tx.select({ id: roles.id }).from(roles).where(and(sql`lower(${roles.name}) = lower(${dto.name})`, sql`${roles.id} <> ${r.id}`));
    if (dup) throw new DomainError('ROLE_NAME_TAKEN', `Đã có vai trò «${dto.name}».`, 409);
    const description = dto.description === undefined ? r.description : dto.description || null;
    await tx.update(roles).set({ name: dto.name, description, permissions: perms }).where(eq(roles.id, r.id));
    if ([...r.permissions].sort().join() !== [...perms].sort().join())
      await securityAlert(tx, { code: 'SEC_ROLE_CHANGED', refId: `role|${r.id}|${Date.now()}`, message: `${a.username} sửa quyền của vai trò «${dto.name}».` });
    await audit(tx, { actor: a.username, action: 'role_update', entity: 'roles', entityId: r.id, before: { name: r.name, description: r.description, permissions: r.permissions }, after: { name: dto.name, description, permissions: perms } });
    return { ok: true };
  });
}

/** Nhật ký đổi quyền gần đây (ai đổi, lúc nào, trước, sau). */
export async function staffLog(q: Q, a: Actor) {
  await actorCtx(q, a);
  const r = await q.execute<{ id: string; at: string; actor: string; action: string; entity: string; entity_id: string | null; before: unknown; after: unknown; target: string | null }>(sql`
    select l.id, l.at, l.actor, l.action, l.entity, l.entity_id, l.before, l.after,
      coalesce((select u.full_name from users u where u.id::text = l.entity_id::text), (select r.name from roles r where r.id::text = l.entity_id::text)) target
    from audit_log l where l.action in ('staff_create','staff_roles','staff_lock','staff_unlock','staff_password_reset','staff_scope','staff_sessions_revoke','role_create','role_update','user_create','user_reset')
    order by l.at desc limit 300`);
  return r.rows.map((x) => ({ id: x.id, at: new Date(x.at).toISOString(), actor: x.actor, action: x.action, entity: x.entity, target: x.target, before: x.before, after: x.after }));
}

/**
 * W34: người bán chọn trên đơn phải là nhân viên đang làm, có vai trò ở chi nhánh này. Trả id người bán (trống = người tạo).
 */
export async function sellerOf(q: Q, branchId: string, userId: string, sellerId?: string | null) {
  if (!sellerId || sellerId === userId) return userId;
  const [r] = await q
    .select({ id: users.id })
    .from(users)
    .innerJoin(userBranchRoles, eq(userBranchRoles.userId, users.id))
    .where(and(eq(users.id, sellerId), eq(users.active, true), eq(userBranchRoles.branchId, branchId)))
    .limit(1);
  if (!r) throw new DomainError('SELLER_INVALID', 'Người bán phải là nhân viên đang làm ở chi nhánh này.');
  return r.id;
}

/** W34: nhân viên đang làm ở chi nhánh (để chọn người bán). */
export async function branchStaff(q: Q, branchId: string, withUsername = false) {
  // Kiểm tra 13/12 (vòng 4, lỗi 10): không trả tên đăng nhập (ai có vai trò cũng gọi được; tên đăng nhập là nửa của cặp đăng nhập).
  const r = await q.execute<{ id: string; name: string; username?: string }>(sql`
    select distinct u.id, u.full_name as name${withUsername ? sql`, u.username` : sql``} from users u join user_branch_roles ubr on ubr.user_id = u.id
    where ubr.branch_id = ${branchId} and u.active order by 2`);
  return r.rows;
}

// ---------------------------------------------------------------- W41: phạm vi dữ liệu, khung giờ, thiết bị đăng nhập

async function revokeAll(tx: Tx, userId: string, by: string) {
  await tx.update(userSessions).set({ revokedAt: new Date(), revokedBy: by }).where(and(eq(userSessions.userId, userId), isNull(userSessions.revokedAt)));
  // W51: máy đã ghi nhớ (đăng nhập PIN) cũng hết hiệu lực.
  await tx.update(trustedDevices).set({ revokedAt: new Date(), revokedBy: by }).where(and(eq(trustedDevices.userId, userId), isNull(trustedDevices.revokedAt)));
}

/** Cờ dữ liệu (xem giao dịch / khách của nhân viên khác) và khung giờ được đăng nhập. Ghi lịch sử trước, sau. */
export async function setStaffScope(db: Db, a: Actor, userId: string, dto: { viewOthersTrans: boolean; viewOthersCustomers: boolean; accessHours: { day: number; from: string; to: string }[] | null }) {
  return db.transaction(async (tx) => {
    const ctx = await actorCtx(tx, a, 'user.update');
    const { u, by } = await targetOf(tx, ctx, a, userId, true);
    if ([...by.values()].some((p) => p.has(ALL)) && dto.accessHours?.length) throw new DomainError('VALIDATION_FAILED', 'Chủ đại lý luôn làm việc toàn thời gian: không đặt khung giờ.');
    const hours = dto.accessHours?.length ? [...dto.accessHours].sort((x, y) => x.day - y.day || x.from.localeCompare(y.from)) : null;
    const before = { viewOthersTrans: u.viewOthersTrans, viewOthersCustomers: u.viewOthersCustomers, accessHours: u.accessHours };
    const after = { viewOthersTrans: dto.viewOthersTrans, viewOthersCustomers: dto.viewOthersCustomers, accessHours: hours };
    await tx.update(users).set(after).where(eq(users.id, u.id));
    await audit(tx, { actor: a.username, action: 'staff_scope', entity: 'users', entityId: u.id, before, after });
    return { ok: true };
  });
}

/** Thiết bị (phiên) đã đăng nhập của nhân viên, mới nhất trước. */
export async function staffSessions(db: Db, a: Actor, userId: string) {
  return db.transaction(async (tx) => {
    if (userId !== a.id) {
      const ctx = await actorCtx(tx, a);
      await targetOf(tx, ctx, a, userId);
    }
    const rows = await tx.select().from(userSessions).where(eq(userSessions.userId, userId)).orderBy(desc(userSessions.createdAt)).limit(50);
    return rows.map((r) => ({ id: r.id, ip: r.ip, userAgent: r.userAgent, createdAt: r.createdAt.toISOString(), lastSeenAt: r.lastSeenAt.toISOString(), revokedAt: r.revokedAt?.toISOString() ?? null, revokedBy: r.revokedBy }));
  });
}

/** Đăng xuất một thiết bị (hoặc mọi thiết bị) của nhân viên: token của phiên đó hết hiệu lực ngay. */
export async function revokeStaffSessions(db: Db, a: Actor, userId: string, sessionId?: string) {
  return db.transaction(async (tx) => {
    if (userId !== a.id) {
      const ctx = await actorCtx(tx, a, 'user.update');
      await targetOf(tx, ctx, a, userId, true);
    }
    const where = and(eq(userSessions.userId, userId), isNull(userSessions.revokedAt), sessionId ? eq(userSessions.id, sessionId) : undefined);
    const done = await tx.update(userSessions).set({ revokedAt: new Date(), revokedBy: a.username }).where(where).returning({ id: userSessions.id });
    // W51: "đăng xuất mọi thiết bị" bỏ luôn ghi nhớ PIN; đăng xuất một phiên PIN thì bỏ ghi nhớ máy đó.
    const devs = sessionId
      ? (await tx.select({ d: userSessions.deviceId }).from(userSessions).where(eq(userSessions.id, sessionId))).map((r) => r.d).filter((d): d is string => !!d)
      : null;
    if (!sessionId || devs?.length)
      await tx
        .update(trustedDevices)
        .set({ revokedAt: new Date(), revokedBy: a.username })
        .where(and(eq(trustedDevices.userId, userId), isNull(trustedDevices.revokedAt), devs ? inArray(trustedDevices.id, devs) : undefined));
    if (sessionId && !done.length) throw new DomainError('NOT_FOUND', 'Thiết bị này đã đăng xuất rồi.', 404);
    await audit(tx, { actor: a.username, action: 'staff_sessions_revoke', entity: 'users', entityId: userId, after: { sessions: done.map((d) => d.id) } });
    return { ok: true, count: done.length };
  });
}
