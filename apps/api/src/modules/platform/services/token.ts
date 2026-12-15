/**
 * Phiên đăng nhập: token ký HMAC-SHA256, sống ngắn (15 phút); máy tự lấy token mới bằng mã làm mới trong cookie HttpOnly (W51, tiêu chí 1.4).
 * Phiên (user_sessions) tối đa 12 giờ kể từ lúc đăng nhập, và tự hết khi không dùng quá SESSION_IDLE_MINUTES (mặc định 120 phút).
 */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

export interface TokenClaims {
  sub: string; // user id
  usr: string; // username
  exp: number; // giây
  /** W21: dấu của mật khẩu lúc đăng nhập; đổi / đặt lại mật khẩu → token cũ hết hiệu lực ngay. */
  pv: string;
  /** W41: phiên đăng nhập (user_sessions.id): đăng xuất / thu hồi thiết bị → token hết hiệu lực ngay. Token cũ không có. */
  sid?: string;
}

export const passwordStamp = (passwordHash: string) => createHash('sha256').update(passwordHash).digest('base64url').slice(0, 16);

export const TOKEN_TTL_SECONDS = 15 * 60;
/** Phiên dài nhất kể từ lúc đăng nhập (giờ). */
export const SESSION_MAX_MS = 12 * 3600_000;
/** Không thao tác quá chừng này thì phiên tự hết (máy bỏ quên ở quầy). */
export const sessionIdleMs = () => Math.max(5, Number(process.env.SESSION_IDLE_MINUTES) || 120) * 60_000;

export function signToken(claims: Omit<TokenClaims, 'exp'>, secret: string, now = Date.now()): string {
  const body = Buffer.from(JSON.stringify({ ...claims, exp: Math.floor(now / 1000) + TOKEN_TTL_SECONDS })).toString('base64url');
  const sig = createHmac('sha256', secret).update(body).digest('base64url');
  return `${body}.${sig}`;
}

export function verifyToken(token: string, secret: string, now = Date.now()): TokenClaims | null {
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  const want = createHmac('sha256', secret).update(body).digest();
  const got = Buffer.from(sig, 'base64url');
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  try {
    const c = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as TokenClaims;
    if (typeof c.exp !== 'number' || c.exp * 1000 < now || typeof c.pv !== 'string') return null;
    return c;
  } catch {
    return null;
  }
}

export function authSecret(): string {
  const s = process.env.AUTH_SECRET;
  if (!s || s.length < 32) throw new Error('Thiếu AUTH_SECRET (ít nhất 32 ký tự) trong biến môi trường');
  return s;
}

/** W51: vé tạm sau bước mật khẩu, chờ mã 2 bước (5 phút). Ký với ngữ cảnh khác: không dùng làm token đăng nhập được. */
export function signMfaTicket(c: { sub: string; pv: string }, secret: string, now = Date.now()): string {
  const body = Buffer.from(JSON.stringify({ ...c, exp: Math.floor(now / 1000) + 300 })).toString('base64url');
  return `${body}.${createHmac('sha256', secret).update('mfa.' + body).digest('base64url')}`;
}

export function verifyMfaTicket(t: string, secret: string, now = Date.now()): { sub: string; pv: string } | null {
  const [body, sig] = t.split('.');
  if (!body || !sig) return null;
  const want = createHmac('sha256', secret).update('mfa.' + body).digest();
  const got = Buffer.from(sig, 'base64url');
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  try {
    const c = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as { sub: string; pv: string; exp: number };
    return typeof c.exp === 'number' && c.exp * 1000 >= now && typeof c.sub === 'string' ? { sub: c.sub, pv: c.pv } : null;
  } catch {
    return null;
  }
}

export const sha256 = (s: string) => createHash('sha256').update(s).digest('base64url');
