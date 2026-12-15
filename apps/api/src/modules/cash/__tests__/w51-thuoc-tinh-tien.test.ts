/**
 * W51 vòng 7 (tiêu chí 2.18): test thuộc tính (fast-check) cho tiền và sổ: thử hàng nghìn bộ số ngẫu nhiên thay vì vài ví dụ.
 *  - Tách thuế: trước thuế + thuế = tổng, không âm, lệch tối đa 1đ so với tính chính xác.
 *  - Bán quầy: thuế tính trên tổng từng thuế suất; mỗi dòng không âm, không vượt; tổng dòng = tổng đơn.
 *  - In hóa đơn (vatByRate) khớp đúng số của bán quầy.
 *  - Bán xe: tổng = giá − giảm, tách thuế đúng.
 *  - Sổ: kế hoạch ghi sổ cân thì nhận, lệch 1đ thì chặn; dòng đảo cũng cân và cộng với dòng gốc ra 0.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { Decimal } from '@vin/shared';
import { priceSale, splitVat } from '../services/cash-rules.js';
import { vatByRate } from '../../reports/services/print.service.js';
import { priceVehicle } from '../../vehicle-sales/services/vehicle-sale-rules.js';
import { reversePlan, validatePlan, type MoneyLine } from '../../ledger/services/plan.js';

const RUNS = { numRuns: 2000 };
const RATES = [0, 5, 8, 10];
const dong = (max: number) => fc.bigInt({ min: 0n, max: BigInt(max) }).map((b) => new Decimal(b.toString()));
const rate = fc.constantFrom(...RATES);

describe('thuộc tính tiền (fast-check)', () => {
  it('tách thuế: net + vat = tổng, 0 ≤ net ≤ tổng, lệch ≤ 0,5đ so với chính xác', () => {
    fc.assert(
      fc.property(dong(5_000_000_000), rate, (amount, r) => {
        const { net, vat } = splitVat(amount, r);
        expect(net.plus(vat).eq(amount)).toBe(true);
        expect(net.isNeg() || vat.isNeg() || net.gt(amount)).toBe(false);
        expect(net.isInteger()).toBe(true);
        const exact = amount.mul(100).div(100 + r);
        expect(net.minus(exact).abs().lte(0.5)).toBe(true);
      }),
      RUNS,
    );
  });

  const line = fc.record({
    productCode: fc.stringMatching(/^PT[0-9]{3}$/),
    qty: fc.integer({ min: 1, max: 50 }).map((n) => new Decimal(n)),
    listPrice: dong(30_000_000),
    vatRate: rate,
    discountPct: fc.integer({ min: 0, max: 100 }),
  });

  it('bán quầy: thuế theo tổng từng thuế suất, mỗi dòng hợp lệ, tổng khớp; in hóa đơn ra đúng số đó', () => {
    fc.assert(
      fc.property(fc.array(line, { minLength: 1, maxLength: 25 }), (ls) => {
        const input = ls.map((l) => {
          const gross = l.listPrice.mul(l.qty).toDecimalPlaces(0, Decimal.ROUND_HALF_UP);
          return { productCode: l.productCode, qty: l.qty, listPrice: l.listPrice, vatRate: l.vatRate, discount: gross.mul(l.discountPct).div(100).toDecimalPlaces(0, Decimal.ROUND_DOWN) };
        });
        const r = priceSale(input);
        let sum = new Decimal(0);
        for (const l of r.lines) {
          expect(l.net.plus(l.vat).eq(l.amount)).toBe(true);
          expect(l.net.isNeg() || l.vat.isNeg() || l.net.gt(l.amount)).toBe(false);
          sum = sum.plus(l.amount);
        }
        expect(sum.eq(r.total)).toBe(true);
        const printed = vatByRate(r.lines.map((l) => ({ amount: l.amount.toFixed(0), vatRate: l.vatRate })));
        for (const p of printed) {
          const g = r.lines.filter((l) => l.vatRate === p.rate);
          const net = g.reduce((s, l) => s.plus(l.net), new Decimal(0));
          const vat = g.reduce((s, l) => s.plus(l.vat), new Decimal(0));
          expect([net.toFixed(0), vat.toFixed(0)]).toEqual([p.net, p.vat]);
        }
      }),
      { numRuns: 1000 },
    );
  });

  it('bán xe: tổng = xe + pin − giảm VinFast − giảm cửa hàng; tách thuế đúng; giảm vượt giá thì chặn', () => {
    fc.assert(
      fc.property(dong(200_000_000), dong(30_000_000), fc.integer({ min: 0, max: 120 }), fc.integer({ min: 0, max: 100 }), rate, (list, bat, dPct, vPct, r) => {
        const vf = list.mul(vPct).div(100).toDecimalPlaces(0, Decimal.ROUND_DOWN);
        const discount = list.plus(bat).mul(dPct).div(100).toDecimalPlaces(0, Decimal.ROUND_DOWN);
        const run = () => priceVehicle({ listPrice: list, batteryPrice: bat, discount, vfDiscount: vf, vatRate: r });
        if (discount.plus(vf).gt(list.plus(bat))) {
          expect(run).toThrow(RangeError);
          return;
        }
        const p = run();
        expect(p.total.eq(list.plus(bat).minus(vf).minus(discount))).toBe(true);
        expect(p.net.plus(p.vat).eq(p.total)).toBe(true);
        expect(p.total.isNeg()).toBe(false);
      }),
      RUNS,
    );
  });
});

describe('thuộc tính sổ tiền (fast-check)', () => {
  const ACC = ['cash', 'bank', 'ar_customer', 'revenue_retail', 'vat_output', 'inventory', 'cogs'] as const;
  /** Kế hoạch cân ngẫu nhiên: n dòng Nợ / Có bất kỳ, dòng cuối bù cho cân. */
  const balanced = fc
    .array(fc.tuple(fc.constantFrom(...ACC), fc.bigInt({ min: -10_000_000_000n, max: 10_000_000_000n }).filter((b) => b !== 0n)), { minLength: 1, maxLength: 12 })
    .map((xs) => {
      const money: MoneyLine[] = xs.map(([account, b]) => ({ account, amount: new Decimal(b.toString()) }));
      const sum = money.reduce((s, l) => s.plus(l.amount), new Decimal(0));
      if (!sum.isZero()) money.push({ account: 'cash', amount: sum.neg() });
      return { stock: [], money };
    });

  it('kế hoạch cân thì nhận; dòng đảo cân, cộng với gốc ra 0 từng tài khoản; lệch 1đ thì chặn', () => {
    fc.assert(
      fc.property(balanced, fc.constantFrom(1, -1), (plan, off) => {
        expect(() => validatePlan(plan)).not.toThrow();
        const rev = reversePlan(plan);
        expect(() => validatePlan(rev)).not.toThrow();
        const byAcc = new Map<string, Decimal>();
        for (const l of [...plan.money, ...rev.money]) byAcc.set(l.account, (byAcc.get(l.account) ?? new Decimal(0)).plus(l.amount));
        expect([...byAcc.values()].every((v) => v.isZero())).toBe(true);
        const broken = { ...plan, money: [...plan.money, { account: 'cash', amount: new Decimal(off) }] };
        expect(() => validatePlan(broken)).toThrow(/không cân/);
      }),
      RUNS,
    );
  });
});
