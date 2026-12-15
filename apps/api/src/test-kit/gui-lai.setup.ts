/**
 * W51 vòng 8 (tiêu chí 2.19, chấm lại khắt khe): mọi test gọi API thật qua HTTP mà trúng đường dẫn ghi sổ có Idempotency-Key
 * thì bộ này GỬI LẠI y hệt (cùng khóa, cùng nội dung) ngay sau lần đầu thành công, rồi kiểm:
 *   - lần hai trả 2xx (không báo lỗi người dùng);
 *   - số chứng từ, dòng sổ kho, dòng sổ tiền, dòng thanh toán KHÔNG tăng (đúng một chứng từ).
 * Sai thì test đang chạy đỏ, kèm tên đường dẫn. Đường dẫn đã gửi lại ghi vào GUI_LAI_LOG (nếu đặt) để `kiem-gui-lai.ts`
 * kiểm mọi đường dẫn ghi sổ đều đã được thử hai lần.
 */
import { appendFileSync } from 'node:fs';
import pg from 'pg';
import { engineRoutes, routeOf, STATE_GUARDED } from './chong-trung.js';

const ROUTES = engineRoutes();
const real = globalThis.fetch;
let pool: pg.Pool | null = null;
let poolUrl = '';

async function counts(): Promise<string> {
  const url = process.env.DATABASE_URL ?? process.env.TEST_DATABASE_URL;
  if (!url) return '';
  if (!pool || poolUrl !== url) {
    await pool?.end().catch(() => undefined);
    pool = new pg.Pool({ connectionString: url, max: 1 });
    poolUrl = url;
  }
  const r = await pool.query(
    `select (select count(*) from documents) d, (select count(*) from stock_ledger) s, (select count(*) from money_ledger) m, (select count(*) from payments) p`,
  );
  const x = r.rows[0] as Record<string, string>;
  return `chứng từ ${x.d}, sổ kho ${x.s}, sổ tiền ${x.m}, thanh toán ${x.p}`;
}

function header(init: RequestInit | undefined, name: string): string | null {
  const h = init?.headers;
  if (!h) return null;
  if (h instanceof Headers) return h.get(name);
  if (Array.isArray(h)) return h.find(([k]) => k.toLowerCase() === name)?.[1] ?? null;
  const k = Object.keys(h).find((x) => x.toLowerCase() === name);
  return k ? (h as Record<string, string>)[k]! : null;
}

globalThis.fetch = async (input: string | URL | Request, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const method = (init?.method ?? 'GET').toUpperCase();
  const m = /\/api\/v1\/([^?#]+)/.exec(url);
  const key = header(init, 'idempotency-key');
  const route = m && key && method !== 'GET' ? routeOf(method, m[1]!, ROUTES) : undefined;
  if (!route || !route.keyed || STATE_GUARDED[route.route] || init?.body instanceof ReadableStream) return real(input, init);
  const first = await real(input, init);
  if (!first.ok) return first;
  const before = await counts();
  const again = await real(input, init);
  const text = await again.text();
  const after = await counts();
  if (!again.ok) throw new Error(`Gửi lại cùng Idempotency-Key ${route.route} bị lỗi ${again.status}: ${text.slice(0, 200)}`);
  if (before !== after) throw new Error(`Gửi lại cùng Idempotency-Key ${route.route} ghi thêm: trước [${before}], sau [${after}]`);
  if (process.env.GUI_LAI_LOG) appendFileSync(process.env.GUI_LAI_LOG, `${route.route}\n`);
  return first;
};
