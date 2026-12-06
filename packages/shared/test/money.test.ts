import { expect, it } from 'vitest';
import { formatDate, formatMoney, money, moneyEq, moneyFromDb, moneyToDb } from '../src/index.js';

it('tiền: số nguyên đồng, ghi/đọc CSDL dạng chuỗi', () => {
  expect(moneyToDb(money('35900000'))).toBe('35900000');
  expect(moneyEq(moneyFromDb('1000'), money(1000n))).toBe(true);
  expect(() => money('1000.5')).toThrow();
});
it('hiển thị 1.234.567 ₫ và dd/mm/yyyy giờ Việt Nam', () => {
  expect(formatMoney(money('-1234567'))).toBe('-1.234.567 ₫');
  expect(formatDate(new Date('2026-12-05T18:30:00Z'))).toBe('06/12/2026');
});
