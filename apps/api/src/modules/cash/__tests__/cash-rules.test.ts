import { describe, expect, it } from 'vitest';
import { Decimal } from '@vin/shared';
import { expectedCash, priceSale, splitVat } from '../services/cash-rules.js';

const D = (x: number | string) => new Decimal(x);

describe('thuế, tiền bán quầy', () => {
  it('tách thuế khỏi giá đã gồm thuế, tổng không lệch', () => {
    expect(Object.values(splitVat(D(110_000), 10)).map(String)).toEqual(['100000', '10000']);
    const r = splitVat(D(99_999), 8);
    expect(r.net.plus(r.vat).toString()).toBe('99999');
  });
  it('giảm giá: trừ vào thành tiền; quá 10% phải duyệt; quá thành tiền bị chặn', () => {
    const r = priceSale([
      { productCode: 'A', qty: D(2), listPrice: D(50_000), discount: D(10_000), vatRate: 10 },
      { productCode: 'B', qty: D(1), listPrice: D(30_000), discount: D(5_000), vatRate: 10 },
    ]);
    expect([r.total.toString(), r.discount.toString()]).toEqual(['115000', '15000']);
    expect(r.lines.map((l) => l.needsApproval)).toEqual([false, true]);
    expect(() => priceSale([{ productCode: 'C', qty: D(1), listPrice: D(10), discount: D(11), vatRate: 10 }])).toThrow(/giảm giá/);
  });
});

describe('kết ca', () => {
  it('tiền mặt phải có = đầu ca + thu tiền mặt − chi tiền mặt (chuyển khoản không tính)', () => {
    const e = expectedCash(D(500_000), [
      { direction: 'in', method: 'cash', amount: D(200_000) },
      { direction: 'in', method: 'bank', amount: D(1_000_000) },
      { direction: 'out', method: 'cash', amount: D(50_000) },
    ]);
    expect(e.toString()).toBe('650000');
  });
});
