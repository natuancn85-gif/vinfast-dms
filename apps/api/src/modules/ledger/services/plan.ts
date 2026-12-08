/** Kế hoạch ghi sổ của một chứng từ: kiểm tra thuần (không CSDL). */
import { Decimal, MONEY_ACCOUNTS, type StockItemKind } from '@vin/shared';
import { DomainError } from '../../../common/domain-error.js';

export interface StockLine {
  warehouseId: string;
  locationId?: string | null;
  itemKind: StockItemKind;
  productCode: string;
  /** Số khung (xe) hoặc serial (pin). Bắt buộc với xe. */
  serial?: string | null;
  /** Dương = nhập, âm = xuất. */
  qty: Decimal;
  /** Giá trị (đồng), cùng dấu với qty. */
  value: Decimal;
}

export interface MoneyLine {
  account: string;
  partner?: string | null;
  /** Dương = Nợ, âm = Có. */
  amount: Decimal;
  dmsRef?: string | null;
  memo?: string | null;
  /** W40: chi nhánh của dòng (trống = chi nhánh chứng từ). Chuyển chi nhánh: giá trị hàng đi theo hàng sang chi nhánh nhận. */
  branchId?: string | null;
}

export interface PostingPlan {
  stock: StockLine[];
  money: MoneyLine[];
}

export function validatePlan(p: PostingPlan): void {
  const bad = (m: string) => new DomainError('POSTING_INVALID', m);
  p.stock.forEach((l, i) => {
    const n = `Dòng kho ${i + 1}`;
    if (l.qty.isZero()) throw bad(`${n}: số lượng bằng 0`);
    if (!l.value.isInteger()) throw bad(`${n}: giá trị phải là số nguyên đồng`);
    if (!l.value.isZero() && l.value.isNeg() !== l.qty.isNeg()) throw bad(`${n}: giá trị phải cùng dấu với số lượng`);
    if (l.itemKind === 'vehicle' && !l.serial) throw bad(`${n}: xe phải có số khung`);
    if (l.serial && !l.qty.abs().eq(1)) throw bad(`${n}: hàng theo số khung/serial chỉ nhập hoặc xuất từng chiếc`);
    if (l.itemKind !== 'part' && !l.qty.isInteger()) throw bad(`${n}: số lượng xe, pin phải là số nguyên`);
  });
  let sum = new Decimal(0);
  p.money.forEach((l, i) => {
    if (!(l.account in MONEY_ACCOUNTS)) throw bad(`Dòng tiền ${i + 1}: tài khoản lạ "${l.account}"`);
    if (!l.amount.isInteger()) throw bad(`Dòng tiền ${i + 1}: số tiền phải là số nguyên đồng`);
    if (l.amount.isZero()) throw bad(`Dòng tiền ${i + 1}: số tiền bằng 0`);
    sum = sum.plus(l.amount);
  });
  if (!sum.isZero()) throw bad(`Sổ tiền không cân: tổng Nợ − Có = ${sum.toFixed(0)}`);
}

/** Dòng đảo: cùng dòng, đổi dấu. */
export function reversePlan(p: PostingPlan): PostingPlan {
  return {
    stock: p.stock.map((l) => ({ ...l, qty: l.qty.neg(), value: l.value.neg() })),
    money: p.money.map((l) => ({ ...l, amount: l.amount.neg() })),
  };
}
