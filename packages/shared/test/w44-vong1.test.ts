import { describe, expect, it } from 'vitest';
import { bookLockDto, isRealYmd } from '../src/dto.js';
import { parseVnMoney } from '../src/paste.js';

// W44 vòng 1 (kiểm Gemini 3 vòng): ngày phải có trên lịch; ký hiệu tiền chỉ bỏ ở đầu / cuối ô.
describe('W44 vòng 1: ngày, tiền dán', () => {
  it('ngày không có trên lịch bị chặn', () => {
    expect(isRealYmd('2026-02-28')).toBe(true);
    expect(isRealYmd('2028-02-29')).toBe(true);
    expect(isRealYmd('2026-02-30')).toBe(false);
    expect(isRealYmd('2026-13-01')).toBe(false);
    expect(bookLockDto.safeParse({ lockedUntil: '2026-04-31' }).success).toBe(false);
    expect(bookLockDto.safeParse({ lockedUntil: '2026-04-30' }).success).toBe(true);
  });

  it('ký hiệu tiền ở giữa ô thì không ghép số', () => {
    expect(parseVnMoney('1.000đ')).toBe('1000');
    expect(parseVnMoney('VND 1.500.000')).toBe('1500000');
    expect(parseVnMoney('1 000 000 ₫')).toBe('1000000');
    expect(parseVnMoney('1000đ500')).toBeNull();
  });
});
