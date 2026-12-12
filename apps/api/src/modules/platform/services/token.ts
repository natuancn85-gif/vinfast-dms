/** Phiên đăng nhập: token ký HMAC-SHA256 (không trạng thái), hết hạn sau 12 giờ. */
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

export const TOKEN_TTL_SECONDS = 12 * 3600;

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
