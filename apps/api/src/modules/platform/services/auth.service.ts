import { randomBytes, timingSafeEqual } from 'node:crypto';
import { and, eq, isNull, lt, ne, or, sql } from 'drizzle-orm';
import { branchPermissions, branches, roles, trustedDevices, userBranchRoles, userSessions, users, type Db } from '@vin/db';
import { ALL, hasPermission } from '@vin/shared';
import { DomainError } from '../../../common/domain-error.js';
import { currentRequest } from '../../../common/request-context.js';
import { inAccessHours } from './access-hours.js';
import { audit } from './audit.service.js';
import { hashPassword, needsRehash, passwordProblem, verifyPassword } from './password.js';
import { passwordStamp, sessionIdleMs, SESSION_MAX_MS, sha256, signMfaTicket, signToken, verifyMfaTicket } from './token.js';
import { newTotpSecret, openSecret, otpauthUrl, sealSecret, verifyTotp } from './totp.js';
import { LoginLimiter } from './login-limit.js';
import { deviceLabel, isNewDevice, securityAlert } from './security-alerts.js';

export interface CurrentUser {
  id: string;
  username: string;
}

/** W51 (tiêu chí 1.5): vai trò bắt buộc xác thực 2 bước. Tắt cả hệ thống (chỉ máy thử, test): REQUIRE_2FA=0. */
export const TOTP_ROLES = ['owner', 'manager', 'accountant'];
export const requireTotp = () => process.env.REQUIRE_2FA !== '0';
/** W51 (tiêu chí 1.3): sai PIN bấy nhiêu lần thì máy bỏ ghi nhớ, phải đăng nhập lại bằng mật khẩu. */
export const PIN_MAX_FAILS = 5;
const WEAK_PINS = /^(\d)\1+$|^(0123|1234|2345|3456|4567|5678|6789|01234|12345|23456|34567|45678|56789|012345|123456|234567|345678|456789|9876|98765|987654|4321|54321|654321)$/;

type UserRow = typeof users.$inferSelect;
export type LoginResult = { mfaRequired: true; ticket: string } | { token: string; refresh: string; mustChangePassword: boolean; mustSetupTotp: boolean; branches: Awaited<ReturnType<AuthService['branchesOf']>> };

let dummy: Promise<string> | null = null;
const dummyHash = () => (dummy ??= hashPassword('không-có-tài-khoản-này'));

export class AuthService {
  constructor(
    private readonly db: Db,
    private readonly secret: string,
  ) {}

  readonly limiter = new LoginLimiter();

  async login(username: string, password: string, ip = '?'): Promise<LoginResult> {
    const name = username.trim().toLowerCase();
    const wait = this.limiter.waitMinutes(name, ip);
    if (wait > 0) throw new DomainError('LOGIN_LOCKED', `Đăng nhập sai nhiều lần. Thử lại sau ${wait} phút.`, 429);
    const u = await this.db.query.users.findFirst({ where: eq(users.username, name) });
    // Cùng một câu cho sai tên và sai mật khẩu.
    // Kiểm tra 13/12 (vòng 1, lỗi 4): tên không có thật vẫn tính một lần băm mật khẩu, thời gian trả lời như tên có thật.
    const passOk = await verifyPassword(password, u?.passwordHash ?? (await dummyHash()));
    if (!u || !u.active || !passOk) {
      this.limiter.fail(name, ip, !!u);
      if (u && this.limiter.waitMinutes(name, ip) > 0) await this.lockedAlert(u.id, u.username, ip, 'mật khẩu');
      throw new DomainError('AUTH_FAILED', 'Sai tên đăng nhập hoặc mật khẩu', 401);
    }
    this.limiter.ok(name, ip);
    const user = await this.upgradeHash(u, password);
    // W41: ngoài khung giờ được phép thì không đăng nhập được (chủ đại lý không bị giới hạn).
    if (user.accessHours?.length && !(await this.isOwner(user.id)) && !inAccessHours(user.accessHours, new Date()))
      throw new DomainError('OUTSIDE_ACCESS_HOURS', 'Ngoài khung giờ được phép làm việc của tài khoản này. Liên hệ quản lý nếu cần.', 403);
    // W51: có xác thực 2 bước → chưa mở phiên, trả vé tạm 5 phút chờ mã 6 số.
    if (user.totpEnabledAt && user.totpSecret) return { mfaRequired: true as const, ticket: signMfaTicket({ sub: user.id, pv: passwordStamp(user.passwordHash) }, this.secret) };
    return this.issue(user, ip, 'login');
  }

  /**
   * W51 vòng 7 (tiêu chí 1.32): mật khẩu đúng nhưng băm theo tham số cũ → băm lại theo tham số mới. Mật khẩu không đổi nên
   * máy đã ghi nhớ (PIN) giữ nguyên (dời dấu mật khẩu theo); phiên khác tự lấy mã mới qua /auth/refresh ở lần gọi sau.
   */
  private async upgradeHash(u: UserRow, password: string): Promise<UserRow> {
    if (!needsRehash(u.passwordHash)) return u;
    const fresh = await hashPassword(password);
    await this.db.transaction(async (tx) => {
      const [x] = await tx.update(users).set({ passwordHash: fresh }).where(and(eq(users.id, u.id), eq(users.passwordHash, u.passwordHash))).returning({ id: users.id });
      if (!x) return;
      await tx.update(trustedDevices).set({ passwordStamp: passwordStamp(fresh) }).where(and(eq(trustedDevices.userId, u.id), eq(trustedDevices.passwordStamp, passwordStamp(u.passwordHash))));
      await audit(tx, { actor: u.username, userId: u.id, action: 'password_rehash', entity: 'users', entityId: u.id });
    });
    return { ...u, passwordHash: fresh };
  }

  /** W51 vòng 5 (tiêu chí 1.24): báo chủ khi tài khoản bị khóa tạm (một cảnh báo mỗi giờ mỗi người). */
  private async lockedAlert(userId: string, username: string, ip: string, what: string) {
    const hour = new Date().toISOString().slice(0, 13);
    await securityAlert(this.db, { code: 'SEC_LOGIN_LOCKED', userId, refId: `${userId}|${hour}`, message: `${username} bị khóa đăng nhập 15 phút vì sai ${what} nhiều lần (địa chỉ ${ip}).` });
  }

  /** Mở phiên: token ngắn hạn + mã làm mới (chỉ lưu băm). */
  private async issue(u: UserRow, ip: string, action: string, deviceId?: string): Promise<LoginResult> {
    const ua = currentRequest()?.userAgent ?? null;
    const refresh = randomBytes(32).toString('base64url');
    const fresh = await isNewDevice(this.db, u.id, ua);
    const sid = await this.db.transaction(async (tx) => {
      const [sess] = await tx.insert(userSessions).values({ userId: u.id, ip, userAgent: ua, refreshHash: sha256(refresh), deviceId: deviceId ?? null }).returning({ id: userSessions.id });
      await audit(tx, { actor: u.username, action, entity: 'users', entityId: u.id, userId: u.id, ip, ...(deviceId ? { after: { deviceId } } : {}) });
      if (fresh) await securityAlert(tx, { code: 'SEC_NEW_DEVICE', userId: u.id, refId: sess!.id, message: `${u.username} đăng nhập từ máy lạ (${deviceLabel(ua)}, địa chỉ ${ip}).` });
      return sess!.id;
    });
    return {
      token: signToken({ sub: u.id, usr: u.username, pv: passwordStamp(u.passwordHash), sid }, this.secret),
      refresh,
      mustChangePassword: u.mustChangePassword,
      mustSetupTotp: await this.mustSetupTotp(u),
      branches: await this.branchesOf(u.id),
    };
  }

  /** W51: vai trò chủ / quản lý / kế toán (hoặc toàn quyền) mà chưa bật 2 bước. */
  async mustSetupTotp(u: Pick<UserRow, 'id' | 'totpEnabledAt'>) {
    if (!requireTotp() || u.totpEnabledAt) return false;
    const rows = await this.db
      .select({ code: roles.code, perms: branchPermissions })
      .from(userBranchRoles)
      .innerJoin(roles, eq(roles.id, userBranchRoles.roleId))
      .where(eq(userBranchRoles.userId, u.id));
    return rows.some((r) => TOTP_ROLES.includes(r.code) || r.perms.includes(ALL));
  }

  /** W51: bước 2 của đăng nhập: vé tạm + mã 6 số. Sai 5 lần / 15 phút thì khóa như sai mật khẩu. */
  async loginTotp(ticket: string, code: string, ip = '?') {
    const t = verifyMfaTicket(ticket, this.secret);
    if (!t) throw new DomainError('MFA_TICKET_EXPIRED', 'Quá 5 phút chưa nhập mã: đăng nhập lại từ đầu.', 401);
    const key = `2-bước:${t.sub}`;
    const wait = this.limiter.waitMinutes(key, ip);
    if (wait > 0) throw new DomainError('LOGIN_LOCKED', `Nhập sai mã nhiều lần. Thử lại sau ${wait} phút.`, 429);
    const u = await this.db.query.users.findFirst({ where: eq(users.id, t.sub) });
    if (!u?.active || passwordStamp(u.passwordHash) !== t.pv || !u.totpSecret) throw new DomainError('AUTH_FAILED', 'Đăng nhập lại từ đầu.', 401);
    const step = verifyTotp(openSecret(u.totpSecret, this.secret), code, Date.now(), u.totpLastStep);
    if (step === null) {
      this.limiter.fail(key, ip, false);
      if (this.limiter.waitMinutes(key, ip) > 0) await this.lockedAlert(u.id, u.username, ip, 'mã 2 bước');
      throw new DomainError('TOTP_WRONG', 'Mã 6 số không đúng hoặc đã dùng. Xem mã mới trên app Authenticator.', 401);
    }
    // Chặn dùng lại cùng một mã (hai máy gửi cùng lúc: chỉ một máy được).
    const used = await this.db.update(users).set({ totpLastStep: step }).where(and(eq(users.id, u.id), or(isNull(users.totpLastStep), lt(users.totpLastStep, step)))).returning({ id: users.id });
    if (!used.length) throw new DomainError('TOTP_WRONG', 'Mã này vừa được dùng. Chờ mã mới trên app Authenticator.', 401);
    this.limiter.ok(key, ip);
    return this.issue(u, ip, 'login');
  }

  /** W51: tạo khóa 2 bước (chưa bật tới khi nhập đúng một mã). */
  async totpSetup(userId: string) {
    const u = await this.db.query.users.findFirst({ where: eq(users.id, userId) });
    if (!u) throw new DomainError('AUTH_REQUIRED', 'Cần đăng nhập', 401);
    if (u.totpEnabledAt) throw new DomainError('TOTP_ALREADY_ON', 'Tài khoản đã bật xác thực 2 bước.');
    const secret = newTotpSecret();
    await this.db.update(users).set({ totpSecret: sealSecret(secret, this.secret), totpLastStep: null }).where(eq(users.id, u.id));
    return { secret, otpauth: otpauthUrl(secret, u.username) };
  }

  /** W51: bật 2 bước sau khi nhập đúng mã đầu tiên. */
  async totpEnable(userId: string, code: string) {
    const u = await this.db.query.users.findFirst({ where: eq(users.id, userId) });
    if (!u?.totpSecret) throw new DomainError('TOTP_NOT_SETUP', 'Bấm "Tạo mã" trước.');
    if (u.totpEnabledAt) return { ok: true };
    const key = `2-bước:${u.id}`;
    const ip = currentRequest()?.ip ?? '?';
    if (this.limiter.waitMinutes(key, ip) > 0) throw new DomainError('LOGIN_LOCKED', 'Nhập sai mã nhiều lần. Thử lại sau ít phút.', 429);
    const step = verifyTotp(openSecret(u.totpSecret, this.secret), code);
    if (step === null) {
      this.limiter.fail(key, ip, false);
      throw new DomainError('TOTP_WRONG', 'Mã 6 số chưa đúng. Kiểm tra giờ trên điện thoại và nhập mã đang hiện.');
    }
    await this.db.transaction(async (tx) => {
      await tx.update(users).set({ totpEnabledAt: new Date(), totpLastStep: step }).where(eq(users.id, u.id));
      await audit(tx, { actor: u.username, action: 'totp_enable', entity: 'users', entityId: u.id });
    });
    return { ok: true };
  }

  /**
   * W51 (tiêu chí 1.4): đổi mã làm mới lấy token mới. Phiên quá 12 giờ, bỏ không dùng quá SESSION_IDLE_MINUTES, đã đăng xuất,
   * thiết bị đã bỏ ghi nhớ, tài khoản bị khóa, đổi mật khẩu → không làm mới được, phải đăng nhập lại.
   */
  async refresh(refreshToken: string) {
    const h = sha256(refreshToken);
    const [sess] = await this.db.select().from(userSessions).where(eq(userSessions.refreshHash, h));
    const expired = (why: string) => new DomainError('SESSION_EXPIRED', why, 401);
    if (!sess || sess.revokedAt) throw expired('Phiên đăng nhập đã kết thúc: đăng nhập lại.');
    const now = Date.now();
    if (now - sess.createdAt.getTime() > SESSION_MAX_MS || now - sess.lastSeenAt.getTime() > sessionIdleMs()) {
      await this.db.update(userSessions).set({ revokedAt: new Date(), revokedBy: 'hết thời gian' }).where(and(eq(userSessions.id, sess.id), isNull(userSessions.revokedAt)));
      throw expired('Phiên đăng nhập đã hết hạn (lâu không dùng): đăng nhập lại.');
    }
    const u = await this.db.query.users.findFirst({ where: eq(users.id, sess.userId) });
    if (!u?.active) throw expired('Tài khoản đã ngừng hoạt động.');
    if (sess.deviceId) {
      const [d] = await this.db.select({ r: trustedDevices.revokedAt }).from(trustedDevices).where(eq(trustedDevices.id, sess.deviceId));
      if (!d || d.r) throw expired('Máy này đã bỏ ghi nhớ: đăng nhập lại.');
    }
    const next = randomBytes(32).toString('base64url');
    // Đổi mã làm mới theo điều kiện mã cũ: hai lần làm mới cùng lúc bằng một mã thì chỉ một lần được.
    const done = await this.db.update(userSessions).set({ refreshHash: sha256(next), lastSeenAt: new Date() }).where(and(eq(userSessions.id, sess.id), eq(userSessions.refreshHash, h))).returning({ id: userSessions.id });
    if (!done.length) throw expired('Phiên đăng nhập đã kết thúc: đăng nhập lại.');
    return { token: signToken({ sub: u.id, usr: u.username, pv: passwordStamp(u.passwordHash), sid: sess.id }, this.secret), refresh: next };
  }

  /** W51 (tiêu chí 1.2): ghi nhớ máy này cho người đang đăng nhập (bằng mật khẩu đầy đủ), đặt PIN. */
  async rememberDevice(userId: string, pin: string) {
    if (WEAK_PINS.test(pin)) throw new DomainError('PIN_WEAK', 'PIN quá dễ đoán (số lặp hoặc liên tiếp). Chọn PIN khác.');
    const u = await this.db.query.users.findFirst({ where: eq(users.id, userId) });
    if (!u?.active) throw new DomainError('AUTH_REQUIRED', 'Cần đăng nhập', 401);
    const sid = currentRequest()?.sessionId;
    if (sid) {
      const [s] = await this.db.select({ d: userSessions.deviceId }).from(userSessions).where(eq(userSessions.id, sid));
      if (s?.d) throw new DomainError('PIN_NEEDS_PASSWORD', 'Đặt PIN mới cần đăng nhập bằng mật khẩu đầy đủ.', 403);
    }
    const secret = randomBytes(32).toString('base64url');
    const id = await this.db.transaction(async (tx) => {
      const [d] = await tx
        .insert(trustedDevices)
        .values({ userId: u.id, secretHash: sha256(secret), pinHash: await hashPassword(pin), passwordStamp: passwordStamp(u.passwordHash), userAgent: currentRequest()?.userAgent ?? null })
        .returning({ id: trustedDevices.id });
      await audit(tx, { actor: u.username, action: 'device_remember', entity: 'trusted_devices', entityId: d!.id });
      return d!.id;
    });
    return { deviceId: id, deviceSecret: secret };
  }

  /** W51 (tiêu chí 1.2, 1.3): đăng nhập bằng PIN trên máy đã ghi nhớ. Sai 5 lần → máy bỏ ghi nhớ, quay về mật khẩu. */
  async pinLogin(deviceId: string, deviceSecret: string, pin: string, ip = '?') {
    const key = `pin:${deviceId}`;
    const wait = this.limiter.waitMinutes(key, ip);
    if (wait > 0) throw new DomainError('LOGIN_LOCKED', `Sai nhiều lần. Thử lại sau ${wait} phút.`, 429);
    const notTrusted = () => new DomainError('DEVICE_NOT_TRUSTED', 'Máy này chưa ghi nhớ hoặc đã bỏ ghi nhớ: đăng nhập bằng mật khẩu.', 401);
    const [d] = await this.db.select().from(trustedDevices).where(eq(trustedDevices.id, deviceId));
    const a = Buffer.from(sha256(deviceSecret));
    const b = Buffer.from(d?.secretHash ?? sha256('x'));
    if (!d || d.revokedAt || a.length !== b.length || !timingSafeEqual(a, b)) {
      this.limiter.fail(key, ip, false);
      throw notTrusted();
    }
    const u = await this.db.query.users.findFirst({ where: eq(users.id, d.userId) });
    if (!u?.active || passwordStamp(u.passwordHash) !== d.passwordStamp) {
      await this.forget(d.id, u?.username ?? '?', !u?.active ? 'tài khoản bị khóa' : 'đã đổi mật khẩu');
      throw notTrusted();
    }
    if (!(await verifyPassword(pin, d.pinHash))) {
      const [x] = await this.db.update(trustedDevices).set({ failedPins: sql`${trustedDevices.failedPins} + 1` }).where(eq(trustedDevices.id, d.id)).returning({ n: trustedDevices.failedPins });
      const n = x?.n ?? PIN_MAX_FAILS;
      if (n >= PIN_MAX_FAILS) {
        await this.forget(d.id, u.username, `sai PIN ${PIN_MAX_FAILS} lần`);
        throw new DomainError('PIN_LOCKED', `Sai PIN ${PIN_MAX_FAILS} lần: máy đã bỏ ghi nhớ. Đăng nhập bằng mật khẩu đầy đủ.`, 401);
      }
      throw new DomainError('PIN_WRONG', `PIN không đúng (còn ${PIN_MAX_FAILS - n} lần thử).`, 401);
    }
    // W51 vòng 7 (1.32): PIN băm theo tham số cũ thì băm lại.
    if (needsRehash(d.pinHash)) await this.db.update(trustedDevices).set({ pinHash: await hashPassword(pin) }).where(eq(trustedDevices.id, d.id));
    if (u.accessHours?.length && !(await this.isOwner(u.id)) && !inAccessHours(u.accessHours, new Date()))
      throw new DomainError('OUTSIDE_ACCESS_HOURS', 'Ngoài khung giờ được phép làm việc của tài khoản này. Liên hệ quản lý nếu cần.', 403);
    await this.db.update(trustedDevices).set({ failedPins: 0, lastUsedAt: new Date() }).where(eq(trustedDevices.id, d.id));
    this.limiter.ok(key, ip);
    return this.issue(u, ip, 'login_pin', d.id);
  }

  /** Bỏ ghi nhớ một máy: phiên mở bằng PIN trên máy đó cũng hết. */
  async forget(deviceId: string, actor: string, why: string, userId?: string) {
    await this.db.transaction(async (tx) => {
      const done = await tx
        .update(trustedDevices)
        .set({ revokedAt: new Date(), revokedBy: why })
        .where(and(eq(trustedDevices.id, deviceId), isNull(trustedDevices.revokedAt), userId ? eq(trustedDevices.userId, userId) : undefined))
        .returning({ id: trustedDevices.id });
      if (!done.length) return;
      await tx.update(userSessions).set({ revokedAt: new Date(), revokedBy: why }).where(and(eq(userSessions.deviceId, deviceId), isNull(userSessions.revokedAt)));
      await audit(tx, { actor, action: 'device_forget', entity: 'trusted_devices', entityId: deviceId, after: { why } });
    });
    return { ok: true };
  }

  /** W51: trạng thái 2 bước cho /auth/me. */
  async totpState(userId: string) {
    const u = await this.db.query.users.findFirst({ where: eq(users.id, userId) });
    return { totpEnabled: !!u?.totpEnabledAt, mustSetupTotp: u ? await this.mustSetupTotp(u) : false };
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
    const bad = passwordProblem(newPw, u.username);
    if (bad) throw new DomainError('PASSWORD_WEAK', bad);
    const passwordHash = await hashPassword(newPw);
    const sid = currentRequest()?.sessionId;
    await this.db.transaction(async (tx) => {
      await tx.update(users).set({ passwordHash, mustChangePassword: false }).where(eq(users.id, userId));
      // W41: máy khác đăng nhập bằng mật khẩu cũ hiện là đã đăng xuất trong Thiết bị đăng nhập.
      await tx
        .update(userSessions)
        .set({ revokedAt: new Date(), revokedBy: 'đổi mật khẩu' })
        .where(and(eq(userSessions.userId, userId), isNull(userSessions.revokedAt), sid ? ne(userSessions.id, sid) : sql`true`));
      await tx.update(trustedDevices).set({ revokedAt: new Date(), revokedBy: 'đổi mật khẩu' }).where(and(eq(trustedDevices.userId, userId), isNull(trustedDevices.revokedAt)));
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
      .innerJoin(branches, and(eq(branches.id, userBranchRoles.branchId), eq(branches.active, true)))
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
      // W51: chi nhánh đã ngừng hoạt động thì không ai làm việc ở đó được.
      .innerJoin(branches, and(eq(branches.id, userBranchRoles.branchId), eq(branches.active, true)))
      .where(and(eq(userBranchRoles.userId, userId), eq(userBranchRoles.branchId, branchId)));
    return rows.some((r) => hasPermission(r.perms, permission));
  }

  /** W42: mọi quyền của người dùng ở một chi nhánh (gộp các vai trò; quyền cũ giữ nguyên, hasPermission tự quy đổi). */
  async permsAt(userId: string, branchId: string): Promise<string[]> {
    const rows = await this.db
      .select({ perms: branchPermissions })
      .from(userBranchRoles)
      .innerJoin(roles, eq(roles.id, userBranchRoles.roleId))
      // W51: chi nhánh đã ngừng hoạt động thì không ai làm việc ở đó được.
      .innerJoin(branches, and(eq(branches.id, userBranchRoles.branchId), eq(branches.active, true)))
      .where(and(eq(userBranchRoles.userId, userId), eq(userBranchRoles.branchId, branchId)));
    return [...new Set(rows.flatMap((r) => r.perms))];
  }

  /** W42: có một trong các quyền (route mở cho nhiều thẻ, VD xem số khung: tồn kho hoặc lệnh sửa chữa). */
  async canAny(userId: string, branchId: string, perms: string[]): Promise<boolean> {
    const rows = await this.db
      .select({ perms: branchPermissions })
      .from(userBranchRoles)
      .innerJoin(roles, eq(roles.id, userBranchRoles.roleId))
      // W51: chi nhánh đã ngừng hoạt động thì không ai làm việc ở đó được.
      .innerJoin(branches, and(eq(branches.id, userBranchRoles.branchId), eq(branches.active, true)))
      .where(and(eq(userBranchRoles.userId, userId), eq(userBranchRoles.branchId, branchId)));
    return rows.some((r) => perms.some((p) => hasPermission(r.perms, p)));
  }
}
