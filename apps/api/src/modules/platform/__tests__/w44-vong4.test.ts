/** W44 vòng 4 (Gemini): lịch sử thao tác che SĐT cả trong mảng / đối tượng lồng. Dữ liệu giả. */
import { describe, expect, it } from 'vitest';
import { maskPhoneKeys } from '../services/history.service.js';

describe('W44 vòng 4: maskPhoneKeys', () => {
  it('che lớp ngoài, trong mảng và đối tượng lồng', () => {
    const r = maskPhoneKeys({ phone: '0912345678', lines: [{ customerPhone: '0987654321' }], buyer: { subPhone: '0900000001', name: 'Khách giả' } }) as Record<string, unknown>;
    const s = JSON.stringify(r);
    expect(s).not.toContain('0912345678');
    expect(s).not.toContain('0987654321');
    expect(s).not.toContain('0900000001');
    expect(s).toContain('Khách giả');
  });
});
