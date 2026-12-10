/** W44 vòng 5 (Gemini): ô số lượng dòng lệnh xưởng chỉ một dấu chấm, tối đa 3 số lẻ. */
import { describe, expect, it } from 'vitest';
import { oneDot } from '../screens/Workshop';

describe('W44 vòng 5: số lượng dòng lệnh xưởng', () => {
  it('nhiều dấu chấm gộp về một, tối đa 3 số lẻ, dấu phẩy là dấu chấm', () => {
    expect(oneDot('1.2.3')).toBe('1.23');
    expect(oneDot('1,5')).toBe('1.5');
    expect(oneDot('2.12345')).toBe('2.123');
    expect(oneDot('3a')).toBe('3');
    expect(Number.isNaN(Number(oneDot('1.2.3')))).toBe(false);
  });
});
