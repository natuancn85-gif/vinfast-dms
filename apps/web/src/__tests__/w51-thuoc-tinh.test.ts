/** W51 vòng 7 (tiêu chí 2.18): test thuộc tính phía giao diện: quy đổi đơn vị, cộng tiền nhiều cách trả. */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { Decimal } from '@vin/shared';
import { baseQtyOf } from '../screens/VehicleSales';
import { sumMoney } from '../components/Payments';

const milli = fc.tuple(fc.integer({ min: 0, max: 99_999 }), fc.integer({ min: 0, max: 999 })).map(([a, b]) => (b ? `${a}.${String(b).padStart(3, '0').replace(/0+$/, '')}` : String(a)));

describe('thuộc tính (fast-check)', () => {
  it('quy đổi đơn vị: số lượng gốc = số lượng × hệ số, đúng tới phần nghìn, không làm tròn lén', () => {
    fc.assert(
      fc.property(milli, milli, (qty, factor) => {
        const exact = new Decimal(qty).mul(factor);
        const got = baseQtyOf(qty, factor);
        if (exact.decimalPlaces() > 3) expect(got).toBe('0'); // không biểu diễn được: trả 0 để màn báo sai, không làm tròn
        else expect(new Decimal(got).eq(exact)).toBe(true);
      }),
      { numRuns: 3000 },
    );
  });

  it('cộng tiền nhiều cách trả: đúng tuyệt đối với số rất lớn (không qua số thực)', () => {
    fc.assert(
      fc.property(fc.array(fc.bigInt({ min: 0n, max: 10n ** 15n }), { maxLength: 30 }), (xs) => {
        const want = xs.reduce((s, x) => s + x, 0n).toString();
        expect(sumMoney(xs.map(String))).toBe(want);
      }),
      { numRuns: 2000 },
    );
  });
});
