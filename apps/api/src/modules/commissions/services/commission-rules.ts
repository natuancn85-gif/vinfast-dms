/** W34: tính hoa hồng một dòng hàng (thuần, không đọc CSDL). Mức theo mã hơn mức theo nhóm hơn mức chung. */
import { Decimal } from '@vin/shared';

export interface Rule {
  groupName: string | null;
  productCode: string | null;
  kind: 'pct' | 'amount';
  value: string;
}
export interface SoldLine {
  productCode: string;
  groupName: string | null;
  qty: Decimal;
  /** Doanh thu dòng (đã trừ giảm giá). */
  revenue: Decimal;
}

export function pickRule(rules: readonly Rule[], line: Pick<SoldLine, 'productCode' | 'groupName'>): Rule | null {
  return (
    rules.find((r) => r.productCode === line.productCode) ??
    (line.groupName ? rules.find((r) => !r.productCode && r.groupName === line.groupName) : undefined) ??
    rules.find((r) => !r.productCode && !r.groupName) ??
    null
  );
}

/** Hoa hồng một dòng, làm tròn đồng. */
export function lineCommission(rules: readonly Rule[], line: SoldLine): { rule: Rule | null; amount: Decimal } {
  const rule = pickRule(rules, line);
  if (!rule) return { rule: null, amount: new Decimal(0) };
  const v = new Decimal(rule.value);
  const amount = rule.kind === 'pct' ? line.revenue.mul(v).div(100) : v.mul(line.qty);
  return { rule, amount: amount.toDecimalPlaces(0, Decimal.ROUND_HALF_UP) };
}
