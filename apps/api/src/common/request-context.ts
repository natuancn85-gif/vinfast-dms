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
}

export const requestContext = new AsyncLocalStorage<RequestContext>();

export const currentRequest = (): RequestContext | undefined => requestContext.getStore();

type Headers = Record<string, string | string[] | undefined>;

/** Địa chỉ thật: qua Cloudflare Tunnel nằm ở cf-connecting-ip; qua máy chủ web (vite) ở x-forwarded-for. */
export function clientIp(req: { ip?: string; headers: Headers }): string {
  const h = (k: string) => {
    const v = req.headers[k];
    return (Array.isArray(v) ? v[0] : v)?.split(',')[0]?.trim() || undefined;
  };
  return h('cf-connecting-ip') ?? h('x-forwarded-for') ?? req.ip ?? '?';
}

export function requestContextMiddleware(req: { ip?: string; headers: Headers }, _res: unknown, next: () => void) {
  const ua = req.headers['user-agent'];
  requestContext.run({ ip: clientIp(req), userAgent: (Array.isArray(ua) ? ua[0] : ua)?.slice(0, 300) }, next);
}
