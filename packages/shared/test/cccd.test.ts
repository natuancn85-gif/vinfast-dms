import { describe, expect, it } from 'vitest';
import { CccdQrError, parseCccdQr, toTwoLevelAddress } from '../src/cccd.js';

describe('CCCD', () => {
  it('đọc QR CCCD (dữ liệu giả)', () => {
    const r = parseCccdQr('001099000001|123456789|Nguyễn Văn Giả|01021990|Nam|Thôn Một, Xã Hai, Huyện Ba, Tỉnh Bốn|15082021');
    expect(r).toMatchObject({ idNo: '001099000001', oldIdNo: '123456789', name: 'Nguyễn Văn Giả', birthDate: '1990-02-01', gender: 'Nam', issuedAt: '2021-08-15' });
    expect(() => parseCccdQr('abc|def')).toThrow(CccdQrError);
    expect(parseCccdQr('001099000002||Trần Thị Giả|31021990|Nữ|Số 1').birthDate).toBeNull();
  });
  it('địa chỉ 3 cấp → 2 cấp', () => {
    expect(toTwoLevelAddress('Thôn Một, Xã Hai, Huyện Ba, Tỉnh Bốn')).toEqual({ street: 'Thôn Một', ward: 'Xã Hai', province: 'Tỉnh Bốn', full: 'Thôn Một, Xã Hai, Tỉnh Bốn', needsCheck: true });
    expect(toTwoLevelAddress('Số 5 ngõ 6, Phường Bảy, Thành phố Tám').needsCheck).toBe(false);
    // W10b: thẻ ghi gọn không có chữ "Phường/Xã": vẫn bỏ cấp huyện, để cần kiểm.
    expect(toTwoLevelAddress('Tổ 5, Tân Thịnh, Thành phố Chín, Tỉnh Mười')).toEqual({ street: 'Tổ 5', ward: 'Tân Thịnh', province: 'Tỉnh Mười', full: 'Tổ 5, Tân Thịnh, Tỉnh Mười', needsCheck: true });
    expect(toTwoLevelAddress('Số 5').needsCheck).toBe(true);
  });
});
