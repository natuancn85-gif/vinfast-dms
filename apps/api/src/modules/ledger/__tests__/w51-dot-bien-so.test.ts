/**
 * W51 vòng 7 (tiêu chí 7.8): test bổ sung cho kiểm thử đột biến luật ghi sổ — mỗi luật một lỗi riêng, đúng câu, đúng dòng,
 * và trường hợp sát ranh giới vẫn cho qua (để Stryker đổi điều kiện là test đỏ).
 */
import { describe, expect, it } from 'vitest';
import { Decimal } from '@vin/shared';
import { validatePlan } from '../services/plan.js';

const D = (n: number | string) => new Decimal(n);
const WH = '00000000-0000-0000-0000-000000000001';
const part = (o: Partial<{ qty: Decimal; value: Decimal; serial: string; itemKind: 'part' | 'vehicle' | 'battery' }> = {}) => ({ warehouseId: WH, itemKind: 'part' as const, productCode: 'PT-1', qty: D(1), value: D(1000), ...o });
const ok = { account: 'cash', amount: D(100) };
const okBack = { account: 'revenue_retail', amount: D(-100) };

function err(f: () => void) {
  try {
    f();
  } catch (e) {
    return e as { code?: string; message: string };
  }
  return null;
}

describe('luật ghi sổ: từng lỗi riêng, đúng dòng', () => {
  it('dòng kho số lượng 0: lỗi POSTING_INVALID, chỉ đúng dòng 2', () => {
    const e = err(() => validatePlan({ stock: [part(), part({ qty: D(0), value: D(0) })], money: [] }));
    expect(e).toMatchObject({ code: 'POSTING_INVALID', message: 'Dòng kho 2: số lượng bằng 0' });
  });
  it('giá trị lẻ đồng', () => {
    expect(err(() => validatePlan({ stock: [part({ value: D('10.5') })], money: [] }))?.message).toBe('Dòng kho 1: giá trị phải là số nguyên đồng');
  });
  it('giá trị khác dấu số lượng; giá trị 0 thì được (hàng tặng)', () => {
    expect(err(() => validatePlan({ stock: [part({ qty: D(-1), value: D(1000) })], money: [] }))?.message).toBe('Dòng kho 1: giá trị phải cùng dấu với số lượng');
    expect(() => validatePlan({ stock: [part({ qty: D(-1), value: D(0) })], money: [] })).not.toThrow();
  });
  it('xe có số khung, từng chiếc thì được; pin có serial cũng phải từng chiếc', () => {
    expect(() => validatePlan({ stock: [part({ itemKind: 'vehicle', serial: 'RLLV000000000001', qty: D(1) })], money: [] })).not.toThrow();
    expect(() => validatePlan({ stock: [part({ itemKind: 'vehicle', serial: 'RLLV000000000001', qty: D(-1), value: D(-1000) })], money: [] })).not.toThrow();
    expect(err(() => validatePlan({ stock: [part({ itemKind: 'battery', serial: 'PIN-1', qty: D(2), value: D(2000) })], money: [] }))?.message).toBe('Dòng kho 1: hàng theo số khung/serial chỉ nhập hoặc xuất từng chiếc');
    expect(() => validatePlan({ stock: [part({ qty: D(3), value: D(3000) })], money: [] })).not.toThrow();
  });
  it('phụ tùng được số lẻ (mét dây), xe / pin thì không', () => {
    expect(() => validatePlan({ stock: [part({ qty: D('1.5'), value: D(1500) })], money: [] })).not.toThrow();
    expect(err(() => validatePlan({ stock: [part({ itemKind: 'battery', qty: D('1.5'), value: D(1500) })], money: [] }))?.message).toBe('Dòng kho 1: số lượng xe, pin phải là số nguyên');
  });
  it('dòng tiền: tài khoản lạ, số lẻ, số 0 — đúng số dòng', () => {
    expect(err(() => validatePlan({ stock: [], money: [ok, { account: 'xyz', amount: D(-100) }] }))).toMatchObject({ code: 'POSTING_INVALID', message: 'Dòng tiền 2: tài khoản lạ "xyz"' });
    expect(err(() => validatePlan({ stock: [], money: [ok, { account: 'bank', amount: D('-99.5') }, { account: 'bank', amount: D('-0.5') }] }))?.message).toBe('Dòng tiền 2: số tiền phải là số nguyên đồng');
    expect(err(() => validatePlan({ stock: [], money: [ok, okBack, { account: 'bank', amount: D(0) }] }))?.message).toBe('Dòng tiền 3: số tiền bằng 0');
    expect(err(() => validatePlan({ stock: [], money: [ok, { account: 'revenue_retail', amount: D(-99) }] }))?.message).toBe('Sổ tiền không cân: tổng Nợ − Có = 1');
    expect(() => validatePlan({ stock: [], money: [ok, okBack] })).not.toThrow();
  });
});
