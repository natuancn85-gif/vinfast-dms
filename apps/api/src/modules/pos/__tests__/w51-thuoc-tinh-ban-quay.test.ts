/**
 * W51 vòng 8 (tiêu chí 2.18, chấm lại): thuộc tính phía MÁY CHỦ (vòng 7 mới thử chia tiền và quy đổi ở web).
 *  - Chia tiền nhiều cách trả: tiền mặt + chuyển khoản + trừ cọc + khách nợ = tiền hàng, với mọi cách chia.
 *  - Dòng sổ tiền của đơn (đúng hàm máy chủ dùng để ghi sổ) luôn Nợ = Có, bộ ghi sổ nhận; tiền vào két đúng bằng tiền khách đưa.
 *  - Quy đổi đơn vị: nhân chính xác, không làm tròn lén; lẻ quá 3 chữ số thì từ chối.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { Decimal } from '@vin/shared';
import { priceSale } from '../../cash/services/cash-rules.js';
import { toBaseQty } from '../../catalog/services/catalog-rules.js';
import { validatePlan, type MoneyLine } from '../../ledger/services/plan.js';
import { saleMoneyLines, splitPaid } from '../services/pos-rules.js';

const RUNS = { numRuns: 2000 };
const D = (b: bigint | number | string) => new Decimal(b.toString());
const line = fc.record({
  qty: fc.integer({ min: 1, max: 50 }),
  listPrice: fc.bigInt({ min: 0n, max: 500_000_000n }),
  discountPct: fc.integer({ min: 0, max: 100 }),
  vatRate: fc.constantFrom(0, 5, 8, 10),
});
/** Chia `total` thành các phần theo trọng số ngẫu nhiên (phần cuối là khách nợ). */
const weights = fc.array(fc.tuple(fc.constantFrom('cash', 'bank', 'deposit'), fc.integer({ min: 0, max: 100 })), { minLength: 0, maxLength: 5 });

describe('thuộc tính bán quầy phía máy chủ (fast-check)', () => {
  it('chia tiền nhiều cách trả luôn đủ tổng; dòng sổ tiền Nợ = Có; két nhận đúng tiền khách đưa', () => {
    fc.assert(
      fc.property(fc.array(line, { minLength: 1, maxLength: 8 }), weights, fc.integer({ min: 0, max: 100 }), fc.bigInt({ min: 0n, max: 2_000_000_000n }), (ls, ws, paidPct, cost) => {
        const priced = priceSale(
          ls.map((l, i) => {
            const gross = D(l.listPrice).mul(l.qty);
            return { productCode: `M${i}`, qty: D(l.qty), listPrice: D(l.listPrice), discount: gross.mul(l.discountPct).div(100).floor(), vatRate: l.vatRate };
          }),
        );
        // Khách trả paidPct% tiền hàng, chia theo trọng số; phần lẻ dồn vào phần đầu.
        const toPay = priced.total.mul(paidPct).div(100).floor();
        const wsum = ws.reduce((a, [, w]) => a + w, 0);
        const pays = wsum === 0 ? [] : ws.map(([method, w]) => ({ method, amount: toPay.mul(w).div(wsum).floor() }));
        if (pays.length) pays[0]!.amount = pays[0]!.amount.plus(toPay.minus(pays.reduce((a, x) => a.plus(x.amount), D(0))));

        const s = splitPaid(priced.total, pays);
        expect(s.cash.plus(s.bank).plus(s.deposit).plus(s.debt).eq(priced.total)).toBe(true);
        expect(s.debt.gte(0)).toBe(true);
        expect(s.paid.eq(pays.reduce((a, x) => a.plus(x.amount), D(0)))).toBe(true);

        const net = priced.lines.reduce((a, l) => a.plus(l.net), D(0));
        const vat = priced.lines.reduce((a, l) => a.plus(l.vat), D(0));
        const deposit: MoneyLine[] = s.deposit.gt(0) ? [{ account: 'customer_deposit', partner: 'khach-gia', amount: s.deposit }] : [];
        const money = saleMoneyLines({ pays, deposit, debt: s.debt, customerId: 'khach-gia', net, vat, cost: D(cost) });
        // Bộ ghi sổ nhận (Nợ = Có, số nguyên đồng); đơn 0đ không có dòng nào thì khỏi kiểm.
        if (money.length) expect(() => validatePlan({ stock: [], money })).not.toThrow();
        expect(money.reduce((a, l) => a.plus(l.amount), D(0)).isZero()).toBe(true);
        const acc = (a: string) => money.filter((l) => l.account === a).reduce((x, l) => x.plus(l.amount), D(0));
        expect([acc('cash').eq(s.cash), acc('bank').eq(s.bank), acc('customer_deposit').eq(s.deposit), acc('ar_customer').eq(s.debt)]).toEqual([true, true, true, true]);
        expect(acc('revenue_retail').plus(acc('vat_output')).neg().eq(priced.total)).toBe(true);
        expect(acc('cogs').plus(acc('inventory')).isZero()).toBe(true);
        expect(money.every((l) => !l.amount.isZero())).toBe(true);
      }),
      RUNS,
    );
  });

  it('thu thừa: phần nợ ra số âm đúng bằng tiền thừa (máy chủ chặn PAID_TOO_MUCH)', () => {
    fc.assert(
      fc.property(fc.bigInt({ min: 0n, max: 10_000_000_000n }), fc.bigInt({ min: 1n, max: 10_000_000_000n }), (total, extra) => {
        const s = splitPaid(D(total), [{ method: 'cash', amount: D(total + extra) }]);
        expect(s.debt.eq(D(-extra))).toBe(true);
      }),
      RUNS,
    );
  });

  it('quy đổi đơn vị: nhân chính xác với hệ số, chia lại ra đúng số bán; lẻ quá 3 chữ số thì từ chối, không làm tròn', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 100_000 }), fc.integer({ min: 1, max: 1_000_000 }), (qtyMilli, factorMilli) => {
        const qty = D(qtyMilli).div(1000);
        const factor = D(factorMilli).div(1000);
        const exact = qty.mul(factor);
        const base = toBaseQty(qty.toString(), factor.toString());
        if (exact.decimalPlaces() > 3) expect(base).toBeNull();
        else {
          expect(base!.eq(exact)).toBe(true);
          expect(base!.div(factor).eq(qty)).toBe(true);
          // Số nguyên lần hệ số nguyên luôn nguyên (không sinh phần lẻ).
          if (qty.isInteger() && factor.isInteger()) expect(base!.isInteger()).toBe(true);
        }
      }),
      RUNS,
    );
  });
});
