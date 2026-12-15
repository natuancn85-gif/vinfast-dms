// @vitest-environment node
/** W51 vòng 7 (tiêu chí 1.31): CSP của máy thật không cho mã / kiểu chèn thẳng, và CI trình duyệt chạy đúng chuỗi đó. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import config, { CSP } from '../../vite.config';

describe('CSP chặt', () => {
  const caddy = readFileSync(new URL('../../../../deploy/Caddyfile', import.meta.url), 'utf8');

  it("Caddyfile: không 'unsafe-inline' / 'unsafe-eval', script và style chỉ từ chính trang", () => {
    expect(CSP).not.toBe('');
    expect(caddy).toContain(CSP);
    expect(CSP).not.toMatch(/unsafe-inline|'unsafe-eval'/);
    expect(CSP).toMatch(/script-src 'self'/);
    expect(CSP).toMatch(/style-src 'self';/);
    expect(CSP).toMatch(/frame-ancestors 'none'/);
  });

  it('vite preview (kịch bản trình duyệt trong CI) gửi đúng CSP đó', () => {
    const headers = (config as { preview?: { headers?: Record<string, string> } }).preview?.headers;
    expect(headers?.['Content-Security-Policy']).toBe(CSP);
  });
});
