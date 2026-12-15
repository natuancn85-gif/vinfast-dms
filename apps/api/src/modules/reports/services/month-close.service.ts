/**
 * W51 vòng 7 (tiêu chí 2.20): đối chiếu cuối tháng. Mỗi dòng so hai nguồn độc lập tới hết ngày cuối tháng (giờ Việt Nam):
 *  1. Tồn kho: tổng giá trị sổ kho = số dư tài khoản hàng tồn kho trên sổ tiền.
 *  2. Công nợ khách, nhà cung cấp, VinFast: số dư tài khoản = tổng số dư từng đối tượng (dòng nợ không ghi đối tượng là lệch).
 *  3. Quỹ tiền mặt, tiền gửi: không âm.
 *  4. Sổ tiền cân: tổng Nợ − Có của mọi chứng từ = 0.
 *  5. Xe theo số khung: mỗi số khung tồn 0 hoặc 1.
 * Dòng `ok = false` là phải xem trước khi chốt sổ tháng (Cài đặt → Khóa sổ).
 */
import ExcelJS from 'exceljs';
import { sql } from 'drizzle-orm';
import type { Db } from '@vin/db';
import { Decimal, vnToUtc } from '@vin/shared';
import { DomainError } from '../../../common/domain-error.js';

export interface MonthCheck {
  key: string;
  label: string;
  left: string;
  right: string;
  diff: string;
  ok: boolean;
  note: string;
}

const D = (v: string | null | undefined) => new Decimal(v ?? 0);

export function monthRange(month: string) {
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(month);
  if (!m) throw new DomainError('VALIDATION_FAILED', 'Chọn tháng dạng năm-tháng (ví dụ 2026-12).');
  const y = +m[1]!;
  const mo = +m[2]!;
  return { end: mo === 12 ? vnToUtc(y + 1, 1, 1) : vnToUtc(y, mo + 1, 1) };
}

export async function monthClose(db: Db, p: { branchId: string; month: string }) {
  const { end } = monthRange(p.month);
  const one = async (q: ReturnType<typeof sql>) => (await db.execute<{ v: string | null }>(q)).rows[0]?.v ?? '0';
  const checks: MonthCheck[] = [];
  const pair = (key: string, label: string, left: Decimal, right: Decimal, note: string) =>
    checks.push({ key, label, left: left.toFixed(0), right: right.toFixed(0), diff: left.minus(right).toFixed(0), ok: left.eq(right), note });

  const stock = D(await one(sql`select sum(value)::text v from stock_ledger where branch_id = ${p.branchId} and txn_time < ${end}`));
  const inv = D(await one(sql`select sum(amount)::text v from money_ledger where branch_id = ${p.branchId} and account = 'inventory' and txn_time < ${end}`));
  pair('inventory', 'Giá trị tồn kho: sổ kho = tài khoản hàng tồn kho', stock, inv, 'Lệch: có chứng từ kho không ghi giá trị vào sổ tiền (hoặc ngược lại).');

  for (const [acc, label] of [
    ['ar_customer', 'Khách còn nợ'],
    ['customer_deposit', 'Tiền cọc khách đang gửi'],
    ['ap_supplier', 'Nợ nhà cung cấp'],
    ['ap_vf', 'Nợ VinFast'],
    ['ar_finance', 'Đơn vị trả góp còn nợ'],
  ] as const) {
    const total = D(await one(sql`select sum(amount)::text v from money_ledger where branch_id = ${p.branchId} and account = ${acc} and txn_time < ${end}`));
    const byPartner = D(await one(sql`select sum(amount)::text v from money_ledger where branch_id = ${p.branchId} and account = ${acc} and partner is not null and partner <> '' and txn_time < ${end}`));
    pair(acc, `${label}: tổng tài khoản = cộng từng đối tượng`, total, byPartner, 'Lệch: có dòng công nợ không ghi khách / nhà cung cấp (không đòi được ai).');
  }

  for (const [acc, label] of [
    ['cash', 'Quỹ tiền mặt'],
    ['bank', 'Tiền gửi ngân hàng'],
  ] as const) {
    const bal = D(await one(sql`select sum(amount)::text v from money_ledger where branch_id = ${p.branchId} and account = ${acc} and txn_time < ${end}`));
    checks.push({ key: acc, label: `${label}: không âm`, left: bal.toFixed(0), right: '0', diff: bal.isNeg() ? bal.toFixed(0) : '0', ok: !bal.isNeg(), note: 'Âm: chi nhiều hơn thu trên sổ, có phiếu thu chưa nhập hoặc phiếu chi sai.' });
  }

  const unbalanced = await db.execute<{ n: string; s: string | null }>(sql`
    select count(*)::text n, sum(abs(t.s))::text s from (select m.doc_id, sum(m.amount) s from money_ledger m join documents d on d.id = m.doc_id
      where d.branch_id = ${p.branchId} and m.txn_time < ${end} group by m.doc_id having sum(m.amount) <> 0) t`);
  const nb = Number(unbalanced.rows[0]?.n ?? 0);
  checks.push({ key: 'balanced', label: 'Sổ tiền cân (Nợ = Có từng chứng từ)', left: String(nb), right: '0', diff: D(unbalanced.rows[0]?.s).toFixed(0), ok: nb === 0, note: 'Số chứng từ lệch Nợ / Có.' });

  const serial = await db.execute<{ n: string }>(sql`
    select count(*)::text n from (select serial from stock_ledger where branch_id = ${p.branchId} and serial is not null and txn_time < ${end} group by serial having sum(qty) not in (0, 1)) t`);
  const ns = Number(serial.rows[0]?.n ?? 0);
  checks.push({ key: 'serial', label: 'Xe, pin theo số khung: tồn 0 hoặc 1', left: String(ns), right: '0', diff: String(ns), ok: ns === 0, note: 'Số khung nhập hai lần hoặc xuất khi chưa nhập.' });

  return { month: p.month, ok: checks.every((c) => c.ok), checks };
}

export async function monthCloseXlsx(db: Db, p: { branchId: string; month: string }): Promise<Buffer> {
  const r = await monthClose(db, p);
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Doi chieu');
  ws.addRow([`ĐỐI CHIẾU CUỐI THÁNG ${p.month} — ${r.ok ? 'KHỚP' : 'CÓ LỆCH'}`]).font = { bold: true };
  ws.addRow(['Mục', 'Bên trái', 'Bên phải', 'Lệch', 'Kết quả', 'Ghi chú']).font = { bold: true };
  for (const c of r.checks) ws.addRow([c.label, c.left, c.right, c.diff, c.ok ? 'Khớp' : 'LỆCH', c.ok ? '' : c.note]);
  ws.getColumn(1).width = 52;
  ws.getColumn(6).width = 60;
  return Buffer.from(await wb.xlsx.writeBuffer());
}
