/**
 * W51 vòng 8 (tiêu chí 2.19): danh sách đường dẫn ghi sổ (controller gọi bộ ghi sổ `this.engine`) dò từ mã nguồn,
 * dùng chung cho: test tĩnh (mọi đường dẫn đọc Idempotency-Key), bộ gửi lại (`gui-lai.setup.ts`) và kiểm phủ (`kiem-gui-lai.ts`).
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const MODULES = join(import.meta.dirname, '../modules');

/** Lệnh chuyển trạng thái có khóa dòng + kiểm trạng thái: lần hai bị từ chối hoặc trả "đã làm" (không dùng khóa chống trùng). */
export const STATE_GUARDED: Record<string, string> = {
  'POST cash/shifts/close': 'chỉ đóng được ca đang mở của chính người đó (khóa dòng ca); lần hai: không còn ca mở',
  'POST cash/shifts/:id/approve': 'ca phải đang chờ duyệt; người duyệt bấm lại trả duplicate (cash.service approveShift)',
  'POST inventory/counts/:id/decision': 'phiên kiểm kho phải đang chờ duyệt (khóa dòng); lần hai bị từ chối',
  'POST agent/commands/:id/approve': 'lệnh trợ lý phải đang chờ duyệt; duyệt xong đổi trạng thái, lần hai bị từ chối',
  'POST agent/ask': 'chỉ hỏi đáp; lệnh ghi trợ lý đề xuất phải qua bước duyệt riêng ở trên',
};

export interface EngineRoute {
  route: string;
  keyed: boolean;
  /** Khớp đường dẫn thật (sau /api/v1/). */
  re: RegExp;
}

export function engineRoutes(): EngineRoute[] {
  const out: EngineRoute[] = [];
  for (const m of readdirSync(MODULES)) {
    let files: string[] = [];
    try {
      files = readdirSync(join(MODULES, m, 'controllers'));
    } catch {
      continue;
    }
    for (const f of files) {
      const src = readFileSync(join(MODULES, m, 'controllers', f), 'utf8');
      const base = /@Controller\('([^']*)'\)/.exec(src)?.[1] ?? '';
      const re = /@(Post|Put|Patch|Delete)\((?:'([^']*)')?\)/g;
      for (let x = re.exec(src); x; x = re.exec(src)) {
        const rest = src.slice(x.index + 1);
        const n = rest.search(/@(Get|Post|Put|Patch|Delete)\(/);
        const seg = n < 0 ? rest : rest.slice(0, n);
        if (!/\bthis\.engine\b/.test(seg)) continue;
        const path = [base, x[2] ?? ''].filter(Boolean).join('/');
        const pattern = path
          .split('/')
          .map((p) => (p.startsWith(':') ? '[^/]+' : p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
          .join('/');
        out.push({ route: `${x[1]!.toUpperCase()} ${path}`, keyed: /idempotencyKey\(/.test(seg), re: new RegExp(`^${pattern}$`) });
      }
    }
  }
  return out;
}

/** Đường dẫn thật → đường dẫn khai trong controller (ưu tiên khớp không tham số, vd `counts/due` trước `counts/:id`). */
export function routeOf(method: string, path: string, routes = engineRoutes()): EngineRoute | undefined {
  const hits = routes.filter((r) => r.route.startsWith(`${method} `) && r.re.test(path));
  return hits.sort((a, b) => (a.route.match(/:/g)?.length ?? 0) - (b.route.match(/:/g)?.length ?? 0))[0];
}
