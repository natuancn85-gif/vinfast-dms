/**
 * W51 vòng 7 (tiêu chí 2.19): mọi đường dẫn ghi sổ (dùng bộ ghi sổ) phải đọc `Idempotency-Key` và chuyển làm mã chứng từ.
 * Bộ ghi sổ nhận cùng mã lần hai thì trả chứng từ cũ (`duplicate: true`, test `ledger/__tests__/posting.int.test.ts`),
 * nên đường dẫn nào qua được test này thì gửi hai lần cùng khóa chỉ ra một chứng từ.
 * Ngoại lệ: lệnh chuyển trạng thái có khóa dòng + kiểm trạng thái (lần hai bị từ chối hoặc trả "đã làm"), ghi rõ lý do.
 * Thêm đường dẫn ghi sổ mới mà quên khóa chống trùng thì test đỏ.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const MODULES = join(import.meta.dirname, '../../modules');

const STATE_GUARDED: Record<string, string> = {
  'POST cash/shifts/close': 'chỉ đóng được ca đang mở của chính người đó (khóa dòng ca); lần hai: không còn ca mở',
  'POST cash/shifts/:id/approve': 'ca phải đang chờ duyệt; người duyệt bấm lại trả duplicate (cash.service approveShift)',
  'POST inventory/counts/:id/decision': 'phiên kiểm kho phải đang chờ duyệt (khóa dòng); lần hai bị từ chối',
  'POST agent/commands/:id/approve': 'lệnh trợ lý phải đang chờ duyệt; duyệt xong đổi trạng thái, lần hai bị từ chối',
  'POST agent/ask': 'chỉ hỏi đáp; lệnh ghi trợ lý đề xuất phải qua bước duyệt riêng ở trên',
};

function engineRoutes() {
  const out: { route: string; keyed: boolean }[] = [];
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
        out.push({ route: `${x[1]!.toUpperCase()} ${[base, x[2] ?? ''].filter(Boolean).join('/')}`, keyed: /idempotencyKey\(/.test(seg) });
      }
    }
  }
  return out;
}

describe('chống ghi trùng ở mọi lệnh ghi sổ', () => {
  it('mọi đường dẫn ghi sổ đọc Idempotency-Key, trừ lệnh chuyển trạng thái có lý do', () => {
    const rs = engineRoutes();
    expect(rs.length).toBeGreaterThan(40);
    expect(rs.filter((r) => !r.keyed && !STATE_GUARDED[r.route]).map((r) => r.route)).toEqual([]);
    // Danh sách ngoại lệ không được thừa (đường dẫn đã đổi tên / đã có khóa thì bỏ khỏi danh sách).
    const unkeyed = new Set(rs.filter((r) => !r.keyed).map((r) => r.route));
    expect(Object.keys(STATE_GUARDED).filter((k) => !unkeyed.has(k))).toEqual([]);
  });
});
