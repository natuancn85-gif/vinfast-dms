import { describe, expect, it } from 'vitest';
import { dateTime, vnDay } from '../src/normalize.js';

// W44 (kiểm Gemini 10/12): ngày không có thật phải báo lỗi, không lặng lẽ nhảy sang ngày khác.
describe('W44 dateTime: ngày không có thật', () => {
  it('năm-tháng-ngày sai tháng / ngày thì báo lỗi', () => {
    expect(() => dateTime('2026-13-05')).toThrow(/ngày sai/);
    expect(() => dateTime('2026-12-45')).toThrow(/ngày sai/);
    expect(() => dateTime('2026-02-30')).toThrow(/ngày sai/);
    expect(() => dateTime('2026-12-06 25:00')).toThrow(/ngày sai/);
  });
  it('ngày/tháng/năm: 31/02, 31/04 là sai', () => {
    expect(() => dateTime('31/02/2026')).toThrow(/ngày sai/);
    expect(() => dateTime('31/04/2026')).toThrow(/ngày sai/);
  });
  it('ngày đúng vẫn đọc như cũ (kể cả 29/02 năm nhuận)', () => {
    expect(vnDay(dateTime('2026-12-06')!)).toBe('2026-12-06');
    expect(vnDay(dateTime('2026-12-06 23:30')!)).toBe('2026-12-06');
    expect(vnDay(dateTime('29/02/2028')!)).toBe('2028-02-29');
    expect(vnDay(dateTime('31/12/2026')!)).toBe('2026-12-31');
  });
});
