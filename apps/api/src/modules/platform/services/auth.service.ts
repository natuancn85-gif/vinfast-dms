import { and, eq } from 'drizzle-orm';
import { branches, roles, userBranchRoles, users, type Db } from '@vin/db';
import { hasPermission } from '@vin/shared';
import { DomainError } from '../../../common/domain-error.js';
import { hashPassword, MIN_PASSWORD_LENGTH, verifyPassword } from './password.js';
import { passwordStamp, signToken } from './token.js';
import { LoginLimiter } from './login-limit.js';

export interface CurrentUser {
  id: string;
  username: string;
}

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
    if (!u || !u.active || !(await verifyPassword(password, u.passwordHash))) {
      this.limiter.fail(name, ip, !!u);
      throw new DomainError('AUTH_FAILED', 'Sai tên đăng nhập hoặc mật khẩu', 401);
    }
    this.limiter.ok(name);
    return {
      token: signToken({ sub: u.id, usr: u.username, pv: passwordStamp(u.passwordHash) }, this.secret),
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
    if (!u || !(await verifyPassword(oldPw, u.passwordHash))) throw new DomainError('AUTH_FAILED', 'Mật khẩu cũ không đúng', 401);
    if (newPw.length < MIN_PASSWORD_LENGTH) throw new DomainError('VALIDATION_FAILED', `Mật khẩu mới cần ít nhất ${MIN_PASSWORD_LENGTH} ký tự`);
    const passwordHash = await hashPassword(newPw);
    await this.db.update(users).set({ passwordHash, mustChangePassword: false }).where(eq(users.id, userId));
    // W21: token cũ (máy khác) hết hiệu lực; máy đang đổi nhận token mới.
    return { token: signToken({ sub: u.id, usr: u.username, pv: passwordStamp(passwordHash) }, this.secret) };
  }

  /** Chi nhánh và quyền của người dùng. */
  async branchesOf(userId: string) {
    const rows = await this.db
      .select({ branchId: branches.id, dealerCode: branches.dmsDealerCode, name: branches.name, perms: roles.permissions })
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
      .select({ perms: roles.permissions })
      .from(userBranchRoles)
      .innerJoin(roles, eq(roles.id, userBranchRoles.roleId))
      .where(and(eq(userBranchRoles.userId, userId), eq(userBranchRoles.branchId, branchId)));
    return rows.some((r) => hasPermission(r.perms, permission));
  }
}
