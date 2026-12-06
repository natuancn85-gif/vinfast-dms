import { describe, expect, it } from 'vitest';
import { maskPii, maskText } from '../services/pii-mask.js';
import { buildTools } from '../services/ai.service.js';

describe('Che dữ liệu khách trước khi gửi AI', () => {
  it('theo tên trường', () => {
    expect(
      maskPii({ customerName: 'Nguyễn Văn Giả', customerPhone: '0912345678', cccd: '001090000001', address: '1 Phố Giả', email: 'a@b.vn', vin: 'RPXV6AAA000000001', amount: '28500000', cashier: 'thungan' }),
    ).toEqual({ customerName: '[tên khách đã che]', customerPhone: '[SĐT đã che]', cccd: '[CCCD đã che]', address: '[địa chỉ đã che]', email: '[email đã che]', vin: 'RPXV6AAA000000001', amount: '28500000', cashier: 'thungan' });
    expect(maskPii({ lines: [{ customer: { fullName: 'Trần Giả', phone: '0987000111' } }] })).toEqual({ lines: [{ customer: { fullName: '[tên khách đã che]', phone: '[SĐT đã che]' } }] });
  });
  it('theo nội dung: SĐT, CCCD, email trong câu; không đụng số khung, mã DMS, số tiền', () => {
    expect(maskText('Khách 0912 345 678 / +84 987 000 111, CCCD 001090000001, mail x@y.com')).toBe('Khách [SĐT đã che] / [SĐT đã che], CCCD [CCCD đã che], mail [email đã che]');
    expect(maskText('Xe RNMAB012345678901, LSC N64703-WO-261206-0001, còn 28500000đ, DO 6013069398')).toBe('Xe RNMAB012345678901, LSC N64703-WO-261206-0001, còn 28500000đ, DO 6013069398');
  });
  it('công cụ cho AI: tên hợp lệ, lệnh ghi ghi rõ CẦN DUYỆT, không có lệnh nào về DMS', () => {
    const t = buildTools();
    expect(t.every((x) => /^[a-zA-Z0-9_-]{1,64}$/.test(x.name))).toBe(true);
    expect(t.find((x) => x.name === 'gsm_book')!.description).toMatch(/CẦN DUYỆT/);
    expect(t.find((x) => x.name === 'gsm_book')!.input_schema).toMatchObject({ type: 'object', properties: { dmsGsmNo: { type: 'string' } }, required: ['dmsGsmNo'] });
    expect(t.some((x) => /dms_(gui|ghi|luu)/i.test(x.name))).toBe(false);
  });
});
