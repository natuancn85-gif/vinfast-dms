/** W44 vòng 4 (Gemini): che tên khách theo thêm tên trường, và bản ghi chỉ có địa chỉ / email. Dữ liệu giả. */
import { describe, expect, it } from 'vitest';
import { maskPii } from '../services/pii-mask.js';

describe('W44 vòng 4: maskPii', () => {
  it('che full_name, client_name, ho_ten', () => {
    const r = JSON.stringify(maskPii({ full_name: 'Lê Giả Một', client_name: 'Trần Giả Hai', ho_ten: 'Phạm Giả Ba', customer_name: 'Võ Giả Bốn' }));
    for (const n of ['Lê Giả Một', 'Trần Giả Hai', 'Phạm Giả Ba', 'Võ Giả Bốn']) expect(r).not.toContain(n);
  });
  it('bản ghi có name + địa chỉ (không SĐT) vẫn che name', () => {
    const r = JSON.stringify(maskPii({ rows: [{ name: 'Đỗ Giả Năm', address: '1 Đường Giả' }, { name: 'Ngô Giả Sáu', email: 'gia@example.com' }] }));
    expect(r).not.toContain('Đỗ Giả Năm');
    expect(r).not.toContain('Ngô Giả Sáu');
  });
  it('mã hàng có name không địa chỉ / SĐT giữ nguyên', () => {
    expect(JSON.stringify(maskPii({ name: 'Mũ bảo hiểm', productCode: 'MU01' }))).toContain('Mũ bảo hiểm');
  });
});
