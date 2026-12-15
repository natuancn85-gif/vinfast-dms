import { and, eq, isNull, ne, sql } from 'drizzle-orm';
import { branchPermissions, branches, roles, userBranchRoles, userSessions, users, type Db } from '@vin/db';
import { ALL, hasPermission } from '@vin/shared';
import { DomainError } from '../../../common/domain-error.js';
import { currentRequest } from '../../../common/request-context.js';
import { inAccessHours } from './access-hours.js';
import { audit } from './audit.service.js';
import { hashPassword, MIN_PASSWORD_LENGTH, verifyPassword } from './password.js';
import { passwordStamp, signToken } from './token.js';
import { LoginLimiter } from './login-limit.js';

export interface CurrentUser {
  id: string;
  username: string;
}

let dummy: Promise<string> | null = null;
const dummyHash = () => (dummy ??= hashPassword('không-có-tài-khoản-này'));

export class AuthService {
  constructor(
    private readonly db: Db,
    private readonly secret: string,
  ) {}

  readonly limiter = new LoginLimiter();

  async login(username: string, password: string, ip = '?') {
    const name = username.trim().toLowerCase();
    const wait = this.limiter.waitMinutes(name, ip);
    if (wait > 0) throw new DomainError('LOGIN_LOCKED', `Đăng nhập sai nhiều lần. Thử lại sau ${wait} phút.`, 429);
    const u = await this.db.query.users.findFirst({ where: eq(users.username, name) });
    // Cùng một câu cho sai tên và sai mật khẩu.
    // Kiểm tra 13/12 (vòng 1, lỗi 4): tên không có thật vẫn tính một lần băm mật khẩu, thời gian trả lời như tên có thật.
    const passOk = await verifyPassword(password, u?.passwordHash ?? (await dummyHash()));
    if (!u || !u.active || !passOk) {
      this.limiter.fail(name, ip, !!u);
      throw new DomainError('AUTH_FAILED', 'Sai tên đăng nhập hoặc mật khẩu', 401);
    }
    this.limiter.ok(name, ip);
    // W41: ngoài khung giờ được phép thì không đăng nhập được (chủ đại lý không bị giới hạn).
    if (u.accessHours?.length && !(await this.isOwner(u.id)) && !inAccessHours(u.accessHours, new Date()))
      throw new DomainError('OUTSIDE_ACCESS_HOURS', 'Ngoài khung giờ được phép làm việc của tài khoản này. Liên hệ quản lý nếu cần.', 403);
    const ua = currentRequest()?.userAgent ?? null;
    const sid = await this.db.transaction(async (tx) => {
      const [sess] = await tx.insert(userSessions).values({ userId: u.id, ip, userAgent: ua }).returning({ id: userSessions.id });
      await audit(tx, { actor: u.username, action: 'login', entity: 'users', entityId: u.id, userId: u.id, ip });
      return sess!.id;
    });
    return {
      token: signToken({ sub: u.id, usr: u.username, pv: passwordStamp(u.passwordHash), sid }, this.secret),
      mustChangePassword: u.mustChangePassword,
      branches: await this.branchesOf(u.id),
    };
  }

  /** W20: còn dùng mật khẩu tạm (phải đổi trước khi làm việc khác). */
  async mustChange(userId: string) {
    const [u] = await this.db.select({ m: users.mustChangePassword }).from(users).where(eq(users.id, userId));
    return !!u?.m;
  }

  async changePassword(userId: string, oldPw: string, newPw: string) {
    const u = await this.db.query.users.findFirst({ where: eq(users.id, userId) });
    // Kiểm tra 13/12 (vòng 1, lỗi 9): gõ sai mật khẩu cũ cũng bị giới hạn 5 lần / 15 phút (máy đang mở sẵn không dò được mật khẩu).
    const key = `đổi-mật-khẩu:${userId}`;
    const ip = currentRequest()?.ip ?? '?';
    const wait = this.limiter.waitMinutes(key, ip);
    if (wait > 0) throw new DomainError('LOGIN_LOCKED', `Gõ sai mật khẩu cũ nhiều lần. Thử lại sau ${wait} phút.`, 429);
    if (!u || !(await verifyPassword(oldPw, u.passwordHash))) {
      this.limiter.fail(key, ip, false);
      throw new DomainError('AUTH_FAILED', 'Mật khẩu cũ không đúng', 401);
    }
    this.limiter.ok(key, ip);
    // Kiểm tra 13/12 (vòng 8, lỗi 3): mật khẩu mới phải khác mật khẩu cũ (không thì "đổi mật khẩu tạm" giữ nguyên mật khẩu quản lý đã gõ).
    if (newPw === oldPw) throw new DomainError('VALIDATION_FAILED', 'Mật khẩu mới phải khác mật khẩu đang dùng.');
    if (newPw.length < MIN_PASSWORD_LENGTH) throw new DomainError('VALIDATION_FAILED', `Mật khẩu mới cần ít nhất ${MIN_PASSWORD_LENGTH} ký tự`);
    const passwordHash = await hashPassword(newPw);
    const sid = currentRequest()?.sessionId;
    await this.db.transaction(async (tx) => {
      await tx.update(users).set({ passwordHash, mustChangePassword: false }).where(eq(users.id, userId));
      // W41: máy khác đăng nhập bằng mật khẩu cũ hiện là đã đăng xuất trong Thiết bị đăng nhập.
      await tx
        .update(userSessions)
        .set({ revokedAt: new Date(), revokedBy: 'đổi mật khẩu' })
        .where(and(eq(userSessions.userId, userId), isNull(userSessions.revokedAt), sid ? ne(userSessions.id, sid) : sql`true`));
      await audit(tx, { actor: u.username, action: 'password_change', entity: 'users', entityId: u.id });
    });
    // W21: token cũ (máy khác) hết hiệu lực; máy đang đổi nhận token mới.
    return { token: signToken({ sub: u.id, usr: u.username, pv: passwordStamp(passwordHash), sid }, this.secret) };
  }

  /** W41: đăng xuất: phiên này hết hiệu lực ngay (token bị lộ cũng không dùng lại được), ghi lịch sử. */
  async logout(user: CurrentUser) {
    const sid = currentRequest()?.sessionId;
    await this.db.transaction(async (tx) => {
      if (sid) await tx.update(userSessions).set({ revokedAt: new Date(), revokedBy: 'đăng xuất' }).where(and(eq(userSessions.id, sid), isNull(userSessions.revokedAt)));
      await audit(tx, { actor: user.username, action: 'logout', entity: 'users', entityId: user.id });
    });
    return { ok: true };
  }

  /**
   * W41: cờ dữ liệu của người dùng ở chi nhánh: xem giao dịch / khách hàng của nhân viên khác.
   * Chủ đại lý ở chi nhánh đó luôn xem hết.
   */
  async dataScope(userId: string, branchId: string) {
    const [u] = await this.db.select({ t: users.viewOthersTrans, c: users.viewOthersCustomers }).from(users).where(eq(users.id, userId));
    if (u?.t && u.c) return { othersTrans: true, othersCustomers: true };
    const owner = await this.can(userId, branchId, ALL);
    return { othersTrans: owner || !!u?.t, othersCustomers: owner || !!u?.c };
  }

  /** W41: chủ đại lý (toàn quyền ở ít nhất một chi nhánh): không bị giới hạn khung giờ. */
  async isOwner(userId: string) {
    const rows = await this.db
      .select({ perms: branchPermissions })
      .from(userBranchRoles)
      .innerJoin(roles, eq(roles.id, userBranchRoles.roleId))
      .where(eq(userBranchRoles.userId, userId));
    return rows.some((r) => r.perms.includes(ALL));
  }

  /** Chi nhánh và quyền của người dùng. */
  async branchesOf(userId: string) {
    const rows = await this.db
      .select({ branchId: branches.id, dealerCode: branches.dmsDealerCode, name: branches.name, perms: branchPermissions })
      .from(userBranchRoles)
      .innerJoin(branches, eq(branches.id, userBranchRoles.branchId))
      .innerJoin(roles, eq(roles.id, userBranchRoles.roleId))
      .where(eq(userBranchRoles.userId, userId));
    const m = new Map<string, { branchId: string; dealerCode: string; name: string; permissions: string[] }>();
    for (const r of rows) {
      const cur = m.get(r.branchId) ?? { branchId: r.branchId, dealerCode: r.dealerCode, name: r.name, permissions: [] };
      cur.permissions = [...new Set([...cur.permissions, ...r.perms])];
      m.set(r.branchId, cur);
    }
    return [...m.values()];
  }

  async can(userId: string, branchId: string, permission: string): Promise<boolean> {
    const rows = await this.db
      .select({ perms: branchPermissions })
      .from(userBranchRoles)
      .innerJoin(roles, eq(roles.id, userBranchRoles.roleId))
      .where(and(eq(userBranchRoles.userId, userId), eq(userBranchRoles.branchId, branchId)));
    return rows.some((r) => hasPermission(r.perms, permission));
  }

  /** W42: mọi quyền của người dùng ở một chi nhánh (gộp các vai trò; quyền cũ giữ nguyên, hasPermission tự quy đổi). */
  async permsAt(userId: string, branchId: string): Promise<string[]> {
    const rows = await this.db
      .select({ perms: branchPermissions })
      .from(userBranchRoles)
      .innerJoin(roles, eq(roles.id, userBranchRoles.roleId))
      .where(and(eq(userBranchRoles.userId, userId), eq(userBranchRoles.branchId, branchId)));
    return [...new Set(rows.flatMap((r) => r.perms))];
  }

  /** W42: có một trong các quyền (route mở cho nhiều thẻ, VD xem số khung: tồn kho hoặc lệnh sửa chữa). */
  async canAny(userId: string, branchId: string, perms: string[]): Promise<boolean> {
    const rows = await this.db
      .select({ perms: branchPermissions })
      .from(userBranchRoles)
      .innerJoin(roles, eq(roles.id, userBranchRoles.roleId))
      .where(and(eq(userBranchRoles.userId, userId), eq(userBranchRoles.branchId, branchId)));
    return rows.some((r) => perms.some((p) => hasPermission(r.perms, p)));
  }
}
