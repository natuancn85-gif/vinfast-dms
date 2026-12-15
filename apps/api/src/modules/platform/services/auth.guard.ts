import { Inject, Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { eq } from 'drizzle-orm';
import { trustedDevices, userSessions, users, type Db } from '@vin/db';
import { currentRequest } from '../../../common/request-context.js';
import { inAccessHours } from './access-hours.js';
import { CAN_KEY, PUBLIC_KEY } from '../../../common/can.decorator.js';
import { DomainError } from '../../../common/domain-error.js';
import { DB } from '../../../db.provider.js';
import { AuthService, type CurrentUser } from './auth.service.js';
import { passwordStamp, sessionIdleMs, SESSION_MAX_MS, verifyToken } from './token.js';

export const AUTH_SECRET = Symbol('AUTH_SECRET');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface Req {
  url?: string;
  headers: Record<string, string | string[] | undefined>;
  user?: CurrentUser;
  branchId?: string;
}

/**
 * Mọi route cần đăng nhập, trừ @Public(). Route có @Can('<quyền>') cần header `X-Branch-Id` và quyền ở chi nhánh đó.
 * Quyền chặn ở máy chủ (gọi thẳng API vẫn bị chặn).
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Inject(DB) private readonly db: Db,
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(AUTH_SECRET) private readonly secret: string,
  ) {}

  // eslint-disable-next-line complexity -- nợ kỹ thuật W51 (docs/no-ky-thuat.md)
  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC_KEY, targets)) return true;

    const req = ctx.switchToHttp().getRequest<Req>();
    const h = req.headers.authorization;
    const token = typeof h === 'string' && h.startsWith('Bearer ') ? h.slice(7) : null;
    const claims = token ? verifyToken(token, this.secret) : null;
    if (!claims) throw new DomainError('AUTH_REQUIRED', 'Cần đăng nhập', 401);
    const u = await this.db.query.users.findFirst({ where: eq(users.id, claims.sub) });
    if (!u?.active) throw new DomainError('AUTH_REQUIRED', 'Tài khoản đã ngừng hoạt động', 401);
    if (claims.pv !== passwordStamp(u.passwordHash)) throw new DomainError('AUTH_REQUIRED', 'Mật khẩu đã đổi: đăng nhập lại', 401);
    // W41: phiên đã đăng xuất / bị thu hồi (Thiết bị đăng nhập) → token hết hiệu lực ngay.
    if (claims.sid) {
      const [sess] = await this.db
        .select({ userId: userSessions.userId, revokedAt: userSessions.revokedAt, lastSeenAt: userSessions.lastSeenAt, createdAt: userSessions.createdAt, deviceId: userSessions.deviceId })
        .from(userSessions)
        .where(eq(userSessions.id, claims.sid));
      if (!sess || sess.userId !== u.id || sess.revokedAt) throw new DomainError('AUTH_REQUIRED', 'Phiên đăng nhập đã kết thúc: đăng nhập lại', 401);
      // W51 (tiêu chí 1.4): phiên quá 12 giờ hoặc bỏ không dùng quá lâu thì tự hết (máy bỏ quên ở quầy).
      if (Date.now() - sess.createdAt.getTime() > SESSION_MAX_MS || Date.now() - sess.lastSeenAt.getTime() > sessionIdleMs()) {
        await this.db.update(userSessions).set({ revokedAt: new Date(), revokedBy: 'hết thời gian' }).where(eq(userSessions.id, claims.sid));
        throw new DomainError('SESSION_EXPIRED', 'Phiên đăng nhập đã hết hạn (lâu không dùng): đăng nhập lại', 401);
      }
      // W51: phiên mở bằng PIN: máy đã bỏ ghi nhớ thì phiên hết luôn.
      if (sess.deviceId) {
        const [d] = await this.db.select({ r: trustedDevices.revokedAt }).from(trustedDevices).where(eq(trustedDevices.id, sess.deviceId));
        if (!d || d.r) throw new DomainError('AUTH_REQUIRED', 'Máy này đã bỏ ghi nhớ: đăng nhập lại', 401);
      }
      if (Date.now() - sess.lastSeenAt.getTime() > 60_000) await this.db.update(userSessions).set({ lastSeenAt: new Date() }).where(eq(userSessions.id, claims.sid));
    }
    // W41: hết khung giờ được phép thì phiên đang mở cũng bị đẩy ra (chủ đại lý không bị giới hạn).
    if (u.accessHours?.length && !inAccessHours(u.accessHours, new Date()) && !(await this.auth.isOwner(u.id)))
      throw new DomainError('AUTH_REQUIRED', 'Ngoài khung giờ được phép làm việc: đã đăng xuất', 401);
    req.user = { id: u.id, username: u.username };
    const rc = currentRequest();
    if (rc) Object.assign(rc, { userId: u.id, username: u.username, sessionId: claims.sid });
    // W20: mật khẩu tạm chưa đổi → chỉ được xem mình là ai và đổi mật khẩu (tải lại trang không lách được).
    // Kiểm tra 13/12 (vòng 1, lỗi 3): chỉ xét phần đường dẫn, khớp đến hết (trước: thêm ?x=/auth/me vào đường dẫn bất kỳ là lọt).
    if (u.mustChangePassword && !/\/api\/v1\/auth\/(me|change-password|logout)\/?$/.test((req.url ?? '').split('?')[0]!))
      throw new DomainError('PASSWORD_CHANGE_REQUIRED', 'Đổi mật khẩu tạm trước khi làm việc.', 403);
    // W51 (tiêu chí 1.5): chủ, quản lý, kế toán phải bật xác thực 2 bước trước khi làm việc khác.
    if (!u.totpEnabledAt && !/\/api\/v1\/auth\/(me|change-password|logout|totp\/setup|totp\/enable)\/?$/.test((req.url ?? '').split('?')[0]!) && (await this.auth.mustSetupTotp(u)))
      throw new DomainError('TOTP_SETUP_REQUIRED', 'Tài khoản quản lý cần bật xác thực 2 bước (mã 6 số trên điện thoại) trước khi làm việc.', 403);

    const need = this.reflector.getAllAndOverride<string[] | string>(CAN_KEY, targets);
    if (!need) return true;
    const b = req.headers['x-branch-id'];
    if (typeof b !== 'string' || !UUID.test(b)) throw new DomainError('BRANCH_REQUIRED', 'Chưa chọn chi nhánh', 400);
    if (!(await this.auth.canAny(u.id, b, Array.isArray(need) ? need : [need]))) throw new DomainError('FORBIDDEN', 'Bạn không có quyền làm việc này ở chi nhánh này', 403);
    req.branchId = b;
    if (rc) rc.branchId = b;
    return true;
  }
}
