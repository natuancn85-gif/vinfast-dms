/** W49 (anh dặn): chuyển khoản hiện mã QR có sẵn số tiền (chuẩn VietQR, tạo trên máy). */
import { describe, expect, it } from 'vitest';
import { bankBin, crc16, transferNote, vietQrPayload } from '../lib/vietqr';

describe('W49: VietQR', () => {
  it('CRC16-CCITT đúng chuẩn (chuỗi thử "123456789" = 29B1)', () => {
    expect(crc16('123456789')).toBe('29B1');
  });

  it('dò mã ngân hàng theo tên gõ tự do', () => {
    expect(bankBin('Vietcombank')).toBe('970436');
    expect(bankBin('Ngân hàng TMCP Quân Đội (MB)')).toBe('970422');
    expect(bankBin('BIDV chi nhánh Hòa Bình')).toBe('970418');
    expect(bankBin('Sacombank')).toBe('970403');
    expect(bankBin('Ngân hàng Sài Gòn Thương Tín')).toBe('970403');
    expect(bankBin('Ngân hàng lạ')).toBeNull();
  });

  it('chuỗi QR có tài khoản, số tiền, nội dung không dấu và mã kiểm tra khớp', () => {
    const p = vietQrPayload({ bin: '970436', accountNo: '0123 456 789', amount: '32500000', note: 'Mua xe Nguyễn Văn Giả' });
    expect(p.startsWith('000201010212')).toBe(true);
    expect(p).toContain('0010A000000727');
    expect(p).toContain('0006970436');
    expect(p).toContain('01100123456789');
    expect(p).toContain('540832500000');
    expect(p).toContain('5303704');
    expect(p).toContain('0821MUA XE NGUYEN VAN GIA');
    expect(p.slice(-8, -4)).toBe('6304');
    expect(p.slice(-4)).toBe(crc16(p.slice(0, -4)));
    expect(transferNote('Mua hàng Đặng Thị Giả rất dài quá 25 ký tự')).toHaveLength(25);
  });

  it('QA 14/12 vòng 6 (lỗi 1): số tài khoản có dấu chấm, gạch vẫn ra mã đúng (chỉ còn số)', () => {
    expect(vietQrPayload({ bin: '970436', accountNo: '0123-456.789', amount: '1000' })).toContain('01100123456789');
  });
});
