/**
 * W51 vòng 8 (tiêu chí 2.18): luật thuần của bán quầy (không đọc CSDL, thử được bằng hàng nghìn bộ số ngẫu nhiên).
 *  - `splitPaid`: chia tiền khách trả thành tiền mặt / chuyển khoản / trừ cọc / khách nợ: các phần cộng lại luôn bằng tiền hàng.
 *  - `saleMoneyLines`: dòng sổ tiền của đơn: Nợ (tiền, cọc, phải thu) = Có (doanh thu + thuế); giá vốn hai chiều.
 */
import { Decimal } from '@vin/shared';
import type { MoneyLine } from '../../ledger/index.js';

export interface PaidRow {
  method: string;
  amount: Decimal;
}

/** Chia tiền khách trả. `debt` âm nghĩa là thu thừa (nơi gọi chặn). */
export function splitPaid(total: Decimal, pays: readonly PaidRow[]) {
  const by = (m: string) => pays.filter((x) => x.method === m).reduce((a, x) => a.plus(x.amount), new Decimal(0));
  const paid = pays.reduce((a, x) => a.plus(x.amount), new Decimal(0));
  return { cash: by('cash'), bank: by('bank'), deposit: by('deposit'), paid, debt: total.minus(paid) };
}

/**
 * Dòng sổ tiền của một đơn bán quầy. `deposit` là dòng trừ cọc đã kiểm số dư (cash `depositLines`).
 * Tiền mặt / chuyển khoản ghi từng dòng như khách trả (bỏ dòng 0đ).
 */
export function saleMoneyLines(p: { pays: readonly PaidRow[]; deposit: readonly MoneyLine[]; debt: Decimal; customerId?: string | null; net: Decimal; vat: Decimal; cost: Decimal }): MoneyLine[] {
  const out: MoneyLine[] = [];
  for (const x of p.pays) if ((x.method === 'cash' || x.method === 'bank') && x.amount.gt(0)) out.push({ account: x.method, amount: x.amount, memo: 'Bán quầy' });
  out.push(...p.deposit);
  if (p.debt.gt(0)) out.push({ account: 'ar_customer', partner: p.customerId!, amount: p.debt, memo: 'Bán quầy khách nợ' });
  if (p.net.gt(0)) out.push({ account: 'revenue_retail', amount: p.net.neg(), memo: 'Bán quầy' });
  if (p.vat.gt(0)) out.push({ account: 'vat_output', amount: p.vat.neg(), memo: 'Bán quầy' });
  if (p.cost.gt(0)) {
    out.push({ account: 'cogs', amount: p.cost, memo: 'Giá vốn bán quầy' });
    out.push({ account: 'inventory', amount: p.cost.neg(), memo: 'Giá vốn bán quầy' });
  }
  return out;
}
