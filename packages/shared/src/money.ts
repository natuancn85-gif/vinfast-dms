/**
 * Tiền: đồng, số nguyên (Quy chuẩn A2). Trong code dùng decimal.js, KHÔNG dùng number (00 mục 5).
 * CSDL: numeric(18,0); đọc/ghi dạng chuỗi.
 */
import { Decimal } from 'decimal.js';

export { Decimal };
export type Money = Decimal;

export class MoneyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MoneyError';
  }
}

/** Nhận: Decimal, chuỗi số ("1234567", "-50000"), bigint. Không nhận number để tránh lỗi làm tròn ngầm. */
export function money(v: Decimal | string | bigint): Money {
  const d = new Decimal(typeof v === 'bigint' ? v.toString() : v);
  if (!d.isInteger()) throw new MoneyError(`Tiền phải là số nguyên đồng: ${d.toString()}`);
  return d;
}

/** Chuỗi để ghi vào cột numeric(18,0). */
export function moneyToDb(m: Money | null | undefined): string | null {
  return m == null ? null : m.toFixed(0);
}

export function moneyFromDb(s: string | null | undefined): Money | null {
  return s == null ? null : money(s);
}

export function moneyEq(a: Money | null, b: Money | null): boolean {
  if (a === null || b === null) return a === b;
  return a.eq(b);
}

/** Hiển thị: 1.234.567 ₫ (quy ước 05 mục 4). */
export function formatMoney(m: Money): string {
  const s = m.abs().toFixed(0).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${m.isNeg() ? '-' : ''}${s} ₫`;
}
