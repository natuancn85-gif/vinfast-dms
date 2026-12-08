import { describe, expect, it } from 'vitest';
import { code, dateTime, headerKey, money, phone, qty, vin, vnDay } from '../src/normalize.js';

describe('money (tiền là số nguyên đồng, bigint)', () => {
  it('đọc các cách ghi thường gặp', () => {
    expect(money(1234567)?.toString()).toBe('1234567');
    expect(money('1.234.567')?.toString()).toBe('1234567');
    expect(money('1,234,567')?.toString()).toBe('1234567');
    expect(money('185.000.000 đ')?.toString()).toBe('185000000');
    expect(money('1.000,00')?.toString()).toBe('1000');
    // W10b: 3 số lẻ sau dấu khác loại không bị coi là nhóm nghìn.
    expect(money('28.500.000,000')?.toString()).toBe('28500000');
    expect(money('28,500,000.000')?.toString()).toBe('28500000');
    expect(money('1.000,000')?.toString()).toBe('1000');
    expect(() => money('28.500.000,500')).toThrow(/số lẻ/);
    expect(() => money('1.000.00')).toThrow();
    expect(() => money('1.23.456')).toThrow();
    expect(money('-50.000')?.toString()).toBe('-50000');
    expect(money('')).toBeNull();
  });
  it('từ chối số lẻ', () => {
    expect(() => money(1000.5)).toThrow(/số lẻ/);
    expect(() => money('1.000,50')).toThrow(/số lẻ/);
  });
});

describe('mã và số khung', () => {
  it('mã in hoa, bỏ khoảng trắng, giữ dạng chữ', () => {
    expect(code(' esmf1 lhhhpbrsvn ')).toBe('ESMF1LHHHPBRSVN');
    expect(code(6013069398)).toBe('6013069398');
  });
  it('số khung đủ 17 ký tự', () => {
    expect(vin('rpxv6abc123456789')).toBe('RPXV6ABC123456789');
    expect(() => vin('RPXV6ABC12345678')).toThrow(/17/);
    expect(() => vin('RPXV6ABC12345678O')).toThrow();
  });
  it('số điện thoại', () => {
    expect(phone('+84 912 345 678')).toBe('0912345678');
    expect(phone(912345678)).toBe('0912345678');
  });
  it('số lượng nguyên', () => {
    expect(qty('3')).toBe(3);
    expect(() => qty('1,5')).toThrow();
    // W10b: dấu cuối khác loại là dấu thập phân; không nhân 1.000 lần.
    expect(qty('1.500')).toBe(1500);
    expect(qty('1.500,000')).toBe(1500);
    expect(() => qty('1.500,5')).toThrow();
    expect(() => qty('1,500.5')).toThrow();
  });
});

describe('ngày giờ Việt Nam', () => {
  it('ngày/tháng/năm', () => {
    const d = dateTime('06/12/2026 08:30')!;
    expect(d.toISOString()).toBe('2026-12-06T01:30:00.000Z');
    expect(vnDay(d)).toBe('2026-12-06');
  });
  it('23h tối vẫn là ngày Việt Nam đó', () => {
    expect(vnDay(dateTime('06/12/2026 23:30')!)).toBe('2026-12-06');
  });
  it('số ngày Excel', () => {
    // 46362 = 06/12/2026
    expect(vnDay(dateTime(46362)!)).toBe('2026-12-06');
  });
  it('ngày sai báo lỗi', () => {
    expect(() => dateTime('32/13/2026')).toThrow();
  });
});

it('headerKey bỏ dấu để so tên cột', () => {
  expect(headerKey('Số khung xe (*)')).toBe('so khung xe');
  expect(headerKey('Đơn giá bán buôn')).toBe('don gia ban buon');
});
