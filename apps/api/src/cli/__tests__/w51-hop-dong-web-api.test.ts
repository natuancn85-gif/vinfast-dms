/**
 * W51 vòng 7 (tiêu chí 7.9): hợp đồng web ↔ API. Dò mọi chỗ giao diện gọi API (api, useApi, useCommand, download, fetch,
 * get của trang bán hàng) cùng phương thức, mỗi chỗ phải có đường dẫn tương ứng ở máy chủ (đọc từ controller, như docs/api.md).
 * Đổi tên / xóa đường dẫn ở máy chủ mà giao diện còn gọi, hay gõ sai đường dẫn ở giao diện, thì test này đỏ.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { collectRoutes } from '../tai-lieu-api.js';

const ROOT = join(import.meta.dirname, '../../../../..');
const WEB = join(ROOT, 'apps/web/src');

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return f === '__tests__' ? [] : files(p);
    return /\.(ts|tsx)$/.test(f) && !/\.test\./.test(f) ? [p] : [];
  });
}

/** Phần trong ngoặc của lời gọi bắt đầu ở `open` (vị trí dấu "("). */
function args(src: string, open: number) {
  let depth = 0;
  for (let i = open; i < src.length && i < open + 4000; i++) {
    if (src[i] === '(') depth++;
    else if (src[i] === ')' && --depth === 0) return src.slice(open + 1, i);
  }
  return src.slice(open + 1, open + 400);
}

export interface WebCall {
  method: string;
  path: string;
  where: string;
}

export function webCalls(): WebCall[] {
  const out: WebCall[] = [];
  const re = /\b(api|useApi|useCommand|download|get|fetch)\b(?:<(?:[^<>()]|<[^<>()]*>)*>)?\(\s*(['`])(\/[^'`]*)\2/g;
  for (const f of files(WEB)) {
    const src = readFileSync(f, 'utf8');
    for (let m = re.exec(src); m; m = re.exec(src)) {
      const [, fn, , raw] = m;
      let path = raw!;
      if (fn === 'fetch') {
        if (!path.startsWith('/api/v1/')) continue;
        path = path.slice('/api/v1'.length);
      }
      if (fn === 'get' && !f.includes('/shop/')) continue;
      const a = args(src, src.indexOf('(', m.index + fn!.length));
      const explicit = /\bmethod:\s*'(GET|POST|PUT|PATCH|DELETE)'/.exec(a)?.[1];
      const method =
        fn === 'useCommand' ? 'POST'
        : fn === 'useApi' || fn === 'get' ? 'GET'
        : fn === 'download' ? (/,\s*'POST'\s*$/.test(a) ? 'POST' : 'GET')
        : (explicit ?? (/\bbody\b/.test(a) ? 'POST' : 'GET'));
      const clean = path.split('?')[0]!.replace(/\$\{[^}]*\}/g, ':p').replace(/\/+$/, '');
      const line = src.slice(0, m.index).split('\n').length;
      out.push({ method, path: clean, where: `${relative(ROOT, f)}:${line}` });
    }
  }
  return out;
}

/** Đường dẫn web (đoạn `:p` = giá trị gắn lúc chạy) khớp đường dẫn API (đoạn `:id` = tham số). */
export function matches(web: string, api: string) {
  // `/x/${id}${path}`: phần đuôi do hàm phụ ghép (vd. post('/quote')) → chỉ so phần đầu.
  const prefix = web.endsWith(':p:p');
  const w = (prefix ? web.slice(0, -2) : web).split('/').filter(Boolean);
  const a = api.replace(/^\/api\/v1/, '').split('/').filter(Boolean);
  if (prefix ? a.length <= w.length : w.length !== a.length) return false;
  return w.every((s, i) => s === a[i] || a[i]!.startsWith(':') || s.includes(':p'));
}

describe('hợp đồng web ↔ API', () => {
  const routes = collectRoutes();

  it('so khớp đoạn tham số', () => {
    expect(matches('/customers/:p', '/api/v1/customers/:id')).toBe(true);
    expect(matches('/customers/:p/history', '/api/v1/customers/:id')).toBe(false);
    expect(matches('/reports/invoices/:p/:p/print', '/api/v1/reports/invoices/:kind/:id/print')).toBe(true);
    expect(matches('/catalog/itemz', '/api/v1/catalog/items')).toBe(false);
    expect(matches('/workshop/repair-orders/:p:p', '/api/v1/workshop/repair-orders/:id/quote')).toBe(true);
    expect(matches('/workshop/repair-orders/:p:p', '/api/v1/workshop/repair-orders/:id')).toBe(false);
  });

  it('mọi lời gọi của giao diện có đường dẫn và phương thức ở máy chủ', () => {
    const calls = webCalls();
    expect(calls.length).toBeGreaterThan(200);
    const missing = calls.filter((c) => !routes.some((r) => r.method === c.method && matches(c.path, r.path))).map((c) => `${c.method} ${c.path} (${c.where})`);
    expect(missing).toEqual([]);
  });
});
