/**
 * W51 vòng 7 (tiêu chí 2.19): mọi đường dẫn ghi sổ (dùng bộ ghi sổ) phải đọc `Idempotency-Key` và chuyển làm mã chứng từ.
 * Bộ ghi sổ nhận cùng mã lần hai thì trả chứng từ cũ (`duplicate: true`, test `ledger/__tests__/posting.int.test.ts`),
 * nên đường dẫn nào qua được test này thì gửi hai lần cùng khóa chỉ ra một chứng từ.
 * Ngoại lệ: lệnh chuyển trạng thái có khóa dòng + kiểm trạng thái (lần hai bị từ chối hoặc trả "đã làm"), ghi rõ lý do.
 * Thêm đường dẫn ghi sổ mới mà quên khóa chống trùng thì test đỏ.
 * Vòng 8: còn gửi lại THẬT hai lần qua HTTP ở mọi test e2e (`test-kit/gui-lai.setup.ts`), CI kiểm đủ đường dẫn (`test-kit/kiem-gui-lai.ts`).
 */
import { describe, expect, it } from 'vitest';
import { engineRoutes, STATE_GUARDED } from '../../test-kit/chong-trung.js';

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
