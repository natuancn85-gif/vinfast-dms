/** W51 vòng 4 (tiêu chí 4.9): docs/api.md phải khớp mã controller (quên sinh lại thì đỏ). */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { collectRoutes, renderApiDoc } from '../tai-lieu-api.js';

describe('tài liệu API', () => {
  it('mọi đường dẫn có quyền hoặc công khai; docs/api.md đúng với mã (chạy: pnpm --filter @vin/api tai-lieu-api)', () => {
    const routes = collectRoutes();
    expect(routes.length).toBeGreaterThan(150);
    // Không @Can chỉ được ở việc tự lo cho chính tài khoản mình (/auth/...); đường dẫn nghiệp vụ mới quên @Can thì đỏ.
    const loginOnly = routes.filter((r) => r.perms === 'chỉ cần đăng nhập').map((r) => r.path);
    expect(loginOnly.filter((p) => !p.startsWith('/api/v1/auth/'))).toEqual([]);
    expect(readFileSync(join(import.meta.dirname, '..', '..', '..', '..', '..', 'docs', 'api.md'), 'utf8')).toBe(renderApiDoc(routes));
  });
});
