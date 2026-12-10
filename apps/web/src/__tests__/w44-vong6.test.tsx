// W44 vòng 6 (phần 9–11, Gemini): ô số lượng xuất kho / nhận chuyển kho dùng chung oneDot.
import { describe, expect, it } from 'vitest';
import { oneDot } from '../lib/format';
import { oneDot as fromWorkshop } from '../screens/Workshop';

describe('W44 vòng 6: số lượng một dấu chấm', () => {
  it('xuất kho / nhận chuyển kho: "1..2" và "0,5" thành số hợp lệ', () => {
    expect(oneDot('1..2')).toBe('1.2');
    expect(oneDot('0,5')).toBe('0.5');
    expect(/^\d+(\.\d{1,3})?$/.test(oneDot('1.5'))).toBe(true);
  });
  it('màn xưởng dùng cùng một hàm', () => {
    expect(fromWorkshop).toBe(oneDot);
  });
});
