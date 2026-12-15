/**
 * W51 vòng 4 (tiêu chí 4.10, 6.5): mỗi yêu cầu một mã (X-Request-Id), một dòng nhật ký JSON (không ghi nội dung gửi lên, không SĐT / CCCD),
 * và bộ đếm theo đường dẫn: số lần, số lỗi, thời gian phản hồi (đọc ở GET /api/v1/metrics, chỉ từ chính máy chủ).
 * Tắt dòng nhật ký từng yêu cầu: LOG_REQUESTS=0 (test tự tắt).
 */
import { randomUUID } from 'node:crypto';
import { requestContext } from './request-context.js';

type Headers = Record<string, string | string[] | undefined>;
interface Req {
  method?: string;
  originalUrl?: string;
  url?: string;
  headers: Headers;
  route?: { path?: string };
  baseUrl?: string;
}
interface Res {
  statusCode: number;
  setHeader(k: string, v: string): void;
  on(ev: 'finish', cb: () => void): void;
}

const BUCKETS = [25, 50, 100, 250, 500, 1000, 2500, 5000];
interface Stat {
  count: number;
  errors: number;
  sumMs: number;
  buckets: number[];
}
const stats = new Map<string, Stat>();
const started = Date.now();

/** W51 vòng 7 (tiêu chí 6.11): mẫu gần đây (thời điểm, mã trạng thái, ms) để tính tỉ lệ lỗi và p95 trong cửa sổ trượt. */
const RECENT_MAX = 5000;
const recent: { at: number; status: number; ms: number }[] = [];

export function recordSample(status: number, ms: number, at = Date.now()) {
  recent.push({ at, status, ms });
  if (recent.length > RECENT_MAX) recent.splice(0, recent.length - RECENT_MAX);
}

/** Số yêu cầu, lỗi 5xx, tỉ lệ lỗi, p95 (ms) trong `minutes` phút gần nhất. */
export function windowStats(minutes = 5, now = Date.now()) {
  const from = now - minutes * 60_000;
  const xs = recent.filter((r) => r.at >= from);
  const errors = xs.filter((r) => r.status >= 500).length;
  const sorted = xs.map((r) => r.ms).sort((a, b) => a - b);
  const p95 = sorted.length ? sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)]! : 0;
  return { minutes, count: xs.length, errors, errorRate: xs.length ? errors / xs.length : 0, p95Ms: Math.round(p95) };
}

export interface Thresholds {
  /** Tỉ lệ lỗi 5xx tối đa (0..1), mặc định 0,05. */
  maxErrorRate: number;
  /** p95 tối đa (ms), mặc định 2000. */
  maxP95Ms: number;
  /** Ít yêu cầu hơn số này thì không kết luận (tránh báo nhầm lúc vắng khách). */
  minCount: number;
}

export function thresholdsFromEnv(env: Record<string, string | undefined> = process.env): Thresholds {
  const num = (v: string | undefined, d: number) => (v !== undefined && v !== '' && Number.isFinite(Number(v)) ? Number(v) : d);
  return { maxErrorRate: num(env.ALERT_MAX_ERROR_RATE, 0.05), maxP95Ms: num(env.ALERT_MAX_P95_MS, 2000), minCount: num(env.ALERT_MIN_REQUESTS, 20) };
}

/** Câu báo (tiếng Việt) khi vượt ngưỡng; rỗng = ổn. */
export function thresholdProblems(w: ReturnType<typeof windowStats>, t: Thresholds): string[] {
  if (w.count < t.minCount) return [];
  const out: string[] = [];
  if (w.errorRate > t.maxErrorRate) out.push(`Lỗi máy chủ ${(w.errorRate * 100).toFixed(1)}% yêu cầu trong ${w.minutes} phút (${w.errors}/${w.count}, ngưỡng ${(t.maxErrorRate * 100).toFixed(1)}%).`);
  if (w.p95Ms > t.maxP95Ms) out.push(`Phần mềm chậm: 95% yêu cầu trong ${w.minutes} phút xong dưới ${w.p95Ms} ms (ngưỡng ${t.maxP95Ms} ms).`);
  return out;
}

export function resetSamplesForTest() {
  recent.length = 0;
}

/** Đường dẫn gọn: bỏ mã (uuid, số) để gộp cùng một API. */
export function routeKey(method: string, url: string) {
  const path = url.split('?')[0]!.replace(/\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?=\/|$)/gi, '/:id').replace(/\/\d+(?=\/|$)/g, '/:n');
  return `${method} ${path}`;
}

/** Mã yêu cầu hiện tại (để ghi kèm lỗi, trả cho người dùng tra cứu). */
export const currentRequestId = () => requestContext.getStore()?.requestId;

export function observabilityMiddleware(req: Req, res: Res, next: () => void) {
  const id = randomUUID();
  res.setHeader('X-Request-Id', id);
  const store = requestContext.getStore();
  if (store) store.requestId = id;
  const t0 = process.hrtime.bigint();
  res.on('finish', () => {
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    const key = routeKey(req.method ?? '?', req.originalUrl ?? req.url ?? '');
    const s = stats.get(key) ?? { count: 0, errors: 0, sumMs: 0, buckets: BUCKETS.map(() => 0) };
    s.count++;
    if (res.statusCode >= 500) s.errors++;
    s.sumMs += ms;
    BUCKETS.forEach((b, i) => ms <= b && s.buckets[i]!++);
    stats.set(key, s);
    // /health tự gọi mỗi 30 giây: không tính vào cửa sổ cảnh báo.
    if (!key.includes('/health')) recordSample(res.statusCode, ms);
    if (process.env.LOG_REQUESTS !== '0') {
      const ctx = requestContext.getStore();
      console.log(JSON.stringify({ t: new Date().toISOString(), id, route: key, status: res.statusCode, ms: Math.round(ms), user: ctx?.username, branch: ctx?.branchId }));
    }
  });
  next();
}

/** Chỉ số dạng Prometheus (đọc bằng curl trên máy chủ, hoặc nối Grafana / Uptime Kuma). */
export function metricsText(): string {
  const out = [
    '# HELP vin_uptime_seconds Thời gian máy chủ đã chạy',
    `vin_uptime_seconds ${Math.round((Date.now() - started) / 1000)}`,
    '# HELP vin_http_requests_total Số yêu cầu theo đường dẫn',
    '# TYPE vin_http_requests_total counter',
  ];
  const lab = (k: string) => k.replace(/["\\]/g, '_');
  for (const [k, s] of stats) out.push(`vin_http_requests_total{route="${lab(k)}"} ${s.count}`, `vin_http_errors_total{route="${lab(k)}"} ${s.errors}`);
  out.push('# TYPE vin_http_duration_ms histogram');
  for (const [k, s] of stats) {
    BUCKETS.forEach((b, i) => out.push(`vin_http_duration_ms_bucket{route="${lab(k)}",le="${b}"} ${s.buckets[i]}`));
    out.push(`vin_http_duration_ms_bucket{route="${lab(k)}",le="+Inf"} ${s.count}`, `vin_http_duration_ms_sum{route="${lab(k)}"} ${Math.round(s.sumMs)}`, `vin_http_duration_ms_count{route="${lab(k)}"} ${s.count}`);
  }
  return out.join('\n') + '\n';
}
