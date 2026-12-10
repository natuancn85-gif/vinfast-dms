// W44 vòng 3 (Gemini): Khách mới từ ô tìm — 12 số là CCCD, không điền vào ô Điện thoại.
import { describe, expect, it } from 'vitest';
import { newFromQuery } from '../components/CustomerPicker';

describe('W44 vòng 3', () => {
  it('newFromQuery tách CCCD / SĐT / tên', () => {
    expect(newFromQuery('001090001234')).toEqual({ idNo: '001090001234' });
    expect(newFromQuery(' 0912345678 ')).toEqual({ phone: '0912345678' });
    expect(newFromQuery('12345')).toEqual({});
    expect(newFromQuery('Nguyễn Văn Giả')).toEqual({ name: 'Nguyễn Văn Giả' });
  });
});
