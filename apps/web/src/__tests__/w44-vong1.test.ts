// W44 vòng 1 (Gemini): ô CSV không thành công thức Excel; tiền dòng sửa chữa tính số lượng lẻ đúng như máy chủ.
import { describe, expect, it } from 'vitest';
import { csvCell } from '../lib/csv';
import { grossOf } from '../screens/VehicleSales';

describe('W44 vòng 1', () => {
  it('csvCell chặn công thức, giữ số âm', () => {
    expect(csvCell('=1+1')).toBe("'=1+1");
    expect(csvCell('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(csvCell('-500000')).toBe('-500000');
    expect(csvCell('a,b')).toBe('"a,b"');
  });
  it('grossOf: 1,5 × 100.001 làm tròn nửa lên', () => {
    expect(grossOf('100001', '1.5')).toBe(150002n);
    expect(grossOf('80000', '2')).toBe(160000n);
  });
});
