import { describe, expect, it } from 'vitest';
import { Decimal } from '@vin/shared';
import { reversePlan, validatePlan } from '../services/plan.js';

const D = (n: number | string) => new Decimal(n);
const WH = '00000000-0000-0000-0000-000000000001';

describe('kiểm kế hoạch ghi sổ', () => {
  it('sổ tiền phải cân', () => {
    expect(() => validatePlan({ stock: [], money: [{ account: 'cash', amount: D(100) }, { account: 'revenue_retail', amount: D(-100) }] })).not.toThrow();
    expect(() => validatePlan({ stock: [], money: [{ account: 'cash', amount: D(100) }] })).toThrow(/không cân/);
  });
  it('tài khoản lạ, tiền lẻ bị chặn', () => {
    expect(() => validatePlan({ stock: [], money: [{ account: 'xyz', amount: D(1) }, { account: 'cash', amount: D(-1) }] })).toThrow(/tài khoản lạ/);
    expect(() => validatePlan({ stock: [], money: [{ account: 'cash', amount: D('0.5') }, { account: 'bank', amount: D('-0.5') }] })).toThrow(/số nguyên/);
  });
  it('xe phải có số khung, từng chiếc', () => {
    const base = { warehouseId: WH, itemKind: 'vehicle' as const, productCode: 'EH9M', value: D(1) };
    expect(() => validatePlan({ stock: [{ ...base, qty: D(1) }], money: [] })).toThrow(/số khung/);
    expect(() => validatePlan({ stock: [{ ...base, serial: 'RPXV6AAA000000001', qty: D(2), value: D(2) }], money: [] })).toThrow(/từng chiếc/);
  });
  it('giá trị cùng dấu với số lượng', () => {
    expect(() => validatePlan({ stock: [{ warehouseId: WH, itemKind: 'part', productCode: 'P1', qty: D(-1), value: D(100) }], money: [] })).toThrow(/cùng dấu/);
  });
  it('đảo: đổi dấu mọi dòng', () => {
    const r = reversePlan({ stock: [{ warehouseId: WH, itemKind: 'part', productCode: 'P1', qty: D(2), value: D(200) }], money: [{ account: 'cash', amount: D(5) }, { account: 'bank', amount: D(-5) }] });
    expect(r.stock[0]!.qty.toString()).toBe('-2');
    expect(r.money.map((m) => m.amount.toString())).toEqual(['-5', '5']);
  });
});
