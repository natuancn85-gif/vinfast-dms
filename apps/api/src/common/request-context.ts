/**
 * W41: ngữ cảnh của từng yêu cầu (ai, chi nhánh đang làm việc, IP, trình duyệt) để Lịch sử thao tác tự ghi đủ
 * mà không phải truyền tay qua mọi service. Middleware mở ngữ cảnh; AuthGuard điền người dùng, chi nhánh.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { BlockList, isIP } from 'node:net';

export interface RequestContext {
  ip?: string;
  userAgent?: string;
  userId?: string;
  username?: string;
  branchId?: string;
  sessionId?: string;
}

export const requestContext = new AsyncLocalStorage<RequestContext>();

export const currentRequest = (): RequestContext | undefined => requestContext.getStore();

type Headers = Record<string, string | string[] | undefined>;

/**
 * W44 (kiểm Gemini 10/12): địa chỉ thật của máy gọi.
 * Trước đây tin luôn header `cf-connecting-ip` / ô ĐẦU của `x-forwarded-for` mà máy gọi tự ghi: máy trong mạng cửa hàng
 * gọi thẳng API (API_BIND=0.0.0.0) hoặc qua Caddy / vite có thể khai địa chỉ giả → né giới hạn đăng nhập sai theo địa chỉ,
 * hoặc khai đúng địa chỉ chủ đã đăng nhập để né ngưỡng 30 lần của tài khoản.
 * Nay chỉ tin header khi máy nối vào là máy chuyển tiếp của mình (127.0.0.1 hoặc TRUSTED_PROXIES, VD mạng Docker của Caddy):
 * - `x-forwarded-for`: lấy ô CUỐI (do máy chuyển tiếp của mình ghi), không lấy ô đầu (máy gọi tự ghi được).
 * - `cf-connecting-ip` (Cloudflare Tunnel): chỉ khi chặng trước cũng là máy của mình (cloudflared chạy trên máy chủ).
 */
export function clientIp(req: { ip?: string; headers: Headers }): string {
  const one = (k: string) => {
    const v = req.headers[k];
    return (Array.isArray(v) ? v.join(',') : v)?.trim() || undefined;
  };
  const peer = plainIp(req.ip);
  if (!peer) return '?';
  if (!isTrustedProxy(peer)) return peer;
  const hops = (one('x-forwarded-for') ?? '').split(',').map((x) => plainIp(x.trim())).filter((x): x is string => !!x);
  // W44 vòng 1 (Gemini): đi từ CUỐI về đầu, bỏ qua các chặng là máy chuyển tiếp của mình (VD cloudflared → Caddy → API
  // có hai chặng nội bộ): ô đầu tiên không phải máy của mình mới là máy gọi. Không lấy xa hơn: các ô trước đó máy gọi tự ghi được.
  for (let i = hops.length - 1; i >= 0; i--) if (!isTrustedProxy(hops[i]!)) return hops[i]!;
  return plainIp(one('cf-connecting-ip')?.split(',')[0]?.trim()) ?? hops[0] ?? peer;
}

/** "::ffff:1.2.3.4" → "1.2.3.4"; bỏ chuỗi không phải địa chỉ IP. */
function plainIp(v: string | undefined): string | undefined {
  if (!v) return undefined;
  const s = v.startsWith('::ffff:') && isIP(v.slice(7)) === 4 ? v.slice(7) : v;
  return isIP(s) ? s : undefined;
}

let trusted: { raw: string; list: BlockList } | undefined;
/** Máy chuyển tiếp tin được: 127.0.0.1, ::1 và TRUSTED_PROXIES (cách nhau dấu phẩy: địa chỉ hoặc dải, VD 172.16.0.0/12). */
export function isTrustedProxy(ip: string): boolean {
  const raw = process.env.TRUSTED_PROXIES ?? '';
  if (trusted?.raw !== raw) {
    const list = new BlockList();
    list.addSubnet('127.0.0.0', 8, 'ipv4');
    list.addAddress('::1', 'ipv6');
    for (const x of raw.split(',').map((s) => s.trim()).filter(Boolean)) {
      const [addr, bits] = x.split('/');
      const fam = isIP(addr ?? '') === 6 ? 'ipv6' : isIP(addr ?? '') === 4 ? 'ipv4' : null;
      if (!fam) continue;
      if (bits !== undefined && /^\d+$/.test(bits)) list.addSubnet(addr!, Number(bits), fam);
      else list.addAddress(addr!, fam);
    }
    trusted = { raw, list };
  }
  const fam = isIP(ip) === 6 ? 'ipv6' : 'ipv4';
  return trusted.list.check(ip, fam);
}

export function requestContextMiddleware(req: { ip?: string; headers: Headers }, _res: unknown, next: () => void) {
  const ua = req.headers['user-agent'];
  requestContext.run({ ip: clientIp(req), userAgent: (Array.isArray(ua) ? ua[0] : ua)?.slice(0, 300) }, next);
}
