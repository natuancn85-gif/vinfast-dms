/**
 * W51 vòng 4 (tiêu chí 4.9): sinh tài liệu API `docs/api.md` từ chính mã controller (đường dẫn, phương thức, quyền, kiểu dữ liệu gửi lên).
 *   pnpm --filter @vin/api tai-lieu-api      # ghi lại docs/api.md
 * Test `w51-tai-lieu-api.test.ts` so file với mã: thêm / sửa đường dẫn mà quên chạy lệnh này thì CI đỏ.
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
const MODULES = join(ROOT, 'apps', 'api', 'src', 'modules');

interface Route {
  method: string;
  path: string;
  perms: string;
  body: string;
  doc: string;
  file: string;
}

export function collectRoutes(): Route[] {
  const out: Route[] = [];
  for (const m of readdirSync(MODULES).sort()) {
    let files: string[] = [];
    try {
      // eslint-disable-next-line security/detect-non-literal-fs-filename -- lệnh dựng tài liệu, chỉ đọc thư mục module của repo
      files = readdirSync(join(MODULES, m, 'controllers')).filter((f) => f.endsWith('.ts')).sort();
    } catch {
      continue;
    }
    for (const f of files) {
      const path = join(MODULES, m, 'controllers', f);
      // eslint-disable-next-line security/detect-non-literal-fs-filename -- như trên: tên file lấy từ readdirSync của repo
      const src = readFileSync(path, 'utf8');
      const base = /@Controller\('([^']*)'\)/.exec(src)?.[1] ?? '';
      const re = /@(Get|Post|Put|Patch|Delete)\((?:'([^']*)')?\)/g;
      for (let x = re.exec(src); x; x = re.exec(src)) {
        // Phần mã của đường dẫn này: tới decorator đường dẫn kế tiếp.
        const rest = src.slice(x.index);
        const next = rest.slice(1).search(/@(Get|Post|Put|Patch|Delete)\(/);
        const seg = next < 0 ? rest : rest.slice(0, next + 1);
        const before = src.slice(Math.max(0, x.index - 600), x.index);
        const decos = /(\s*@\w+\((?:[^()]|\([^()]*\))*\))+\s*$/.exec(before)?.[0] ?? '';
        const head = before.slice(0, before.length - decos.length);
        // Phần trước tên hàm (decorator đứng trước hoặc sau @Get/@Post) — không lấn sang hàm kế tiếp.
        const sig = decos + seg.slice(0, Math.max(0, seg.search(/\)\s*(?::[^{]*)?\{/)) + 1 || seg.length);
        const doc = /\/\*\*((?:(?!\*\/)[\s\S])*)\*\/\s*$/.exec(head)?.[1]?.replace(/\n[ \t]*\*[ \t]?/g, ' ').replace(/[ \t]{2,}/g, ' ').trim() ?? '';
        const can = /@Can\(([^)]*)\)/.exec(sig)?.[1]?.replace(/\s+/g, ' ').trim();
        const pub = /@Public\(\)/.test(sig);
        const body = [...seg.matchAll(/parseBody\((\w+)/g)].map((b) => b[1]).join(', ');
        const full = ('/api/v1/' + [base, x[2] ?? ''].filter(Boolean).join('/')).replace(/\/+/g, '/');
        out.push({ method: x[1]!.toUpperCase(), path: full, perms: pub ? 'công khai' : (can ?? 'chỉ cần đăng nhập'), body, doc: doc.replace(/\|/g, '/').slice(0, 200), file: relative(ROOT, path) });
      }
    }
  }
  return out;
}

export function renderApiDoc(routes = collectRoutes()): string {
  const lines = [
    '# Tài liệu API (tự sinh, đừng sửa tay)',
    '',
    'Sinh bằng `pnpm --filter @vin/api tai-lieu-api` từ mã controller. Mọi yêu cầu cần đăng nhập (Bearer) và `X-Branch-Id`, trừ dòng "công khai".',
    'Lệnh tạo chứng từ gửi kèm `Idempotency-Key`. Lỗi trả `{ code, message }` (câu tiếng Việt). Kiểu dữ liệu gửi lên: zod trong `packages/shared/src/dto.ts`.',
    '',
    `Tổng: ${routes.length} đường dẫn.`,
    '',
    '| Phương thức | Đường dẫn | Quyền | Dữ liệu gửi lên | Ghi chú | File |',
    '| --- | --- | --- | --- | --- | --- |',
    ...routes.map((r) => `| ${r.method} | \`${r.path}\` | ${r.perms} | ${r.body} | ${r.doc} | ${r.file.replace('apps/api/src/modules/', '')} |`),
    '',
  ];
  return lines.join('\n');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const file = join(ROOT, 'docs', 'api.md');
  writeFileSync(file, renderApiDoc());
  console.log(`Đã ghi ${relative(ROOT, file)}`);
}
