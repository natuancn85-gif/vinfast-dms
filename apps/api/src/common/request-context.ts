/**
 * W41: ngữ cảnh của từng yêu cầu (ai, chi nhánh đang làm việc, IP, trình duyệt) để Lịch sử thao tác tự ghi đủ
 * mà không phải truyền tay qua mọi service. Middleware mở ngữ cảnh; AuthGuard điền người dùng, chi nhánh.
 */
import { AsyncLocalStorage } from 'node:async_hooks';

export interface RequestContext {
  ip?: string;
  userAgent?: string;
  userId?: string;
  username?: string;
  branchId?: string;
  sessionId?: string;
  /** W51 vòng 4: mã yêu cầu (X-Request-Id), ghi kèm nhật ký và lỗi. */
  requestId?: string;
}

export const requestContext = new AsyncLocalStorage<RequestContext>();

export const currentRequest = (): RequestContext | undefined => requestContext.getStore();

type Headers = Record<string, string | string[] | undefined>;

/**
 * Máy đứng ngay trước API có phải máy trung gian của mình không? Chỉ khi đó mới tin header chuyển tiếp.
 * Kiểm tra 13/12 (vòng 5, lỗi 3): trước đây tin cả dải mạng nội bộ (10., 192.168., 172.16–31.) → máy nhân viên trong cửa hàng gọi thẳng
 * cổng API vẫn tự gõ được `x-forwarded-for`. Nay chỉ tin chính máy này (127.0.0.1, ::1) và các địa chỉ khai trong
 * `TRUSTED_PROXIES` (danh sách đầu địa chỉ, cách nhau dấu phẩy; bản Docker đặt sẵn `172.` = mạng docker của Caddy).
 */
const LOOPBACK = /^(::ffff:)?127\.|^::1$/i;
function trustedPeer(peer: string) {
  if (LOOPBACK.test(peer)) return true;
  const ip = peer.replace(/^::ffff:/i, '');
  return (process.env.TRUSTED_PROXIES ?? '').split(',').map((x) => x.trim()).filter(Boolean).some((p) => ip === p || (/[.:]$/.test(p) && ip.startsWith(p)));
}

/**
 * Địa chỉ thật của người gọi. Kiểm tra bảo mật 13/12/2026 (vòng 1, lỗi 1): trước đây tin thẳng header `cf-connecting-ip` /
 * `x-forwarded-for` do người gọi tự gửi → đổi header mỗi lần là lách giới hạn đăng nhập sai, giả IP trong Lịch sử thao tác.
 * Nay: chỉ đọc header khi kết nối đến từ máy trung gian nội bộ (Caddy, vite, cloudflared);
 *  - `cf-connecting-ip` chỉ tin khi đặt TRUST_CF_CONNECTING_IP=1 (máy chủ thật sự đứng sau Cloudflare Tunnel);
 *  - `x-forwarded-for` lấy địa chỉ CUỐI (do máy trung gian của mình ghi), không lấy địa chỉ đầu (người gọi tự gõ được).
 */
export function clientIp(req: { ip?: string; socket?: { remoteAddress?: string }; headers: Headers }): string {
  const peer = req.socket?.remoteAddress ?? req.ip ?? '?';
  if (!trustedPeer(peer)) return peer;
  const h = (k: string) => {
    const v = req.headers[k];
    return (Array.isArray(v) ? v.join(',') : v)?.split(',').map((x) => x.trim()).filter(Boolean) ?? [];
  };
  if (process.env.TRUST_CF_CONNECTING_IP === '1') {
    const cf = h('cf-connecting-ip')[0];
    if (cf) return cf;
  }
  return h('x-forwarded-for').at(-1) ?? peer;
}

export function requestContextMiddleware(req: { ip?: string; socket?: { remoteAddress?: string }; headers: Headers }, _res: unknown, next: () => void) {
  const ua = req.headers['user-agent'];
  requestContext.run({ ip: clientIp(req), userAgent: (Array.isArray(ua) ? ua[0] : ua)?.slice(0, 300) }, next);
}
