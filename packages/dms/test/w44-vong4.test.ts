import { describe, expect, it } from 'vitest';
import { money } from '../src/normalize.js';
import { parseCsv } from '../src/parse.js';

// W44 vòng 4 (Gemini): CSV ngăn bằng chấm phẩy; dấu gạch giữa số tiền không bị bỏ qua.
describe('W44 vòng 4: đọc file DMS', () => {
  it('CSV dấu chấm phẩy (Excel vùng Việt Nam)', () => {
    const g = parseCsv('Ma don;Tong tien;Ghi chu\nSO01;1.000.000;xe giao, sơn đỏ\n');
    expect(g[0]).toEqual(['Ma don', 'Tong tien', 'Ghi chu']);
    expect(g[1]).toEqual(['SO01', '1.000.000', 'xe giao, sơn đỏ']);
  });
  it('CSV dấu phẩy vẫn đọc như cũ', () => {
    expect(parseCsv('a,b\n1,2\n')[1]).toEqual(['1', '2']);
  });
  it('tiền: âm ở đầu / trong ngoặc nhận; gạch giữa số báo lỗi', () => {
    expect(money('-1.000').toString()).toBe('-1000');
    expect(money('(2.000)').toString()).toBe('-2000');
    expect(() => money('100-200')).toThrow();
    expect(() => money('2026-12-01')).toThrow();
  });
});
