/**
 * W51 vòng 4 (tiêu chí 1.19, 1.27): giới hạn tần suất cho mọi API + header bảo mật do chính API gửi (không trông vào Caddy).
 * Đếm theo địa chỉ người gọi trong cửa sổ 1 phút (bộ nhớ trong máy, đủ cho một máy chủ cửa hàng).
 * Mặc định 600 lần / phút / địa chỉ (quầy đông người dùng chung một mạng vẫn thoải mái); đổi bằng RATE_LIMIT_PER_MIN.
 * /health không tính (giám sát gọi thường xuyên). Vượt ngưỡng: 429 câu tiếng Việt + Retry-After.
 */
import { clientIp } from './request-context.js';

type Headers = Record<string, string | string[] | undefined>;
interface Res {
  setHeader(k: string, v: string): void;
  status(code: number): Res;
  json(b: unknown): void;
}

const WINDOW_MS = 60_000;
const hits = new Map<string, { start: number; n: number }>();
let lastSweep = 0;

export const SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'same-origin',
  'Cache-Control': 'no-store',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
};

export function rateLimitMiddleware(req: { ip?: string; socket?: { remoteAddress?: string }; headers: Headers; originalUrl?: string; url?: string }, res: Res, next: () => void) {
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);
  const url = req.originalUrl ?? req.url ?? '';
  if (url.startsWith('/api/v1/health')) return next();
  const limit = Number(process.env.RATE_LIMIT_PER_MIN) || 600;
  const now = Date.now();
  if (now - lastSweep > WINDOW_MS) {
    for (const [k, v] of hits) if (now - v.start >= WINDOW_MS) hits.delete(k);
    lastSweep = now;
  }
  const ip = clientIp(req);
  let h = hits.get(ip);
  if (!h || now - h.start >= WINDOW_MS) hits.set(ip, (h = { start: now, n: 0 }));
  h.n++;
  if (h.n > limit) {
    const wait = Math.ceil((h.start + WINDOW_MS - now) / 1000);
    res.setHeader('Retry-After', String(wait));
    return res.status(429).json({ code: 'TOO_MANY_REQUESTS', message: `Máy này gửi quá nhiều yêu cầu trong một phút. Đợi ${wait} giây rồi thử lại.` });
  }
  next();
}

/** Cho test: xóa bộ đếm. */
export const resetRateLimit = () => hits.clear();
