/**
 * W51 vòng 4 (tiêu chí 2.15): bảng kê hóa đơn bán ra theo thuế suất (để khai thuế GTGT theo tháng / quý).
 * Mỗi hóa đơn hoàn tất trong kỳ một dòng mỗi thuế suất: bán đồ (đã ghi sổ), lệnh sửa chữa (đã đóng), bán xe (đã giao).
 * Số trước thuế, tiền thuế lấy từ bản in (`printInvoice`, đã khớp sổ). Phiếu trả hàng trong kỳ ra dòng âm (số lấy từ sổ tiền).
 * Đơn đã hủy không vào bảng kê. Thuế bảo hành phần khách trả (chứng từ bảo hành riêng) chưa tính ở đây.
 */
import ExcelJS from 'exceljs';
import { sql } from 'drizzle-orm';
import type { Db } from '@vin/db';
import { Decimal, formatDate } from '@vin/shared';
import { printInvoice, type PrintKind } from './print.service.js';

export interface VatRow {
  date: string;
  kind: PrintKind | 'return';
  no: string;
  invoiceNo: string | null;
  customer: string;
  taxCode: string;
  rate: number;
  net: string;
  vat: string;
}

const D = (v: string | number | null | undefined) => new Decimal(v ?? 0);

export async function vatListing(db: Db, p: { branchId: string; from: Date; to: Date }) {
  const src = await db.execute<{ kind: PrintKind; id: string; at: Date }>(sql`
    select 'goods' as kind, s.id, s.created_at as at from retail_sales s where s.branch_id = ${p.branchId} and s.status = 'posted' and s.created_at >= ${p.from} and s.created_at < ${p.to}
    union all
    select 'workshop', o.id, o.closed_at from repair_orders o where o.branch_id = ${p.branchId} and o.status = 'closed' and coalesce(o.customer_total, 0) > 0 and o.closed_at >= ${p.from} and o.closed_at < ${p.to}
    union all
    select 'vehicle', v.id, v.delivered_at from vehicle_sales v where v.branch_id = ${p.branchId} and v.status = 'delivered' and v.delivered_at >= ${p.from} and v.delivered_at < ${p.to}
    order by 3`);
  const rows: VatRow[] = [];
  for (const s of src.rows) {
    const inv = await printInvoice(db, { branchId: p.branchId, kind: s.kind, id: s.id, phoneOk: false });
    const [c] = (await db.execute<{ name: string | null; tax_code: string | null }>(sql`select c.name, c.tax_code from customers c where c.id = (
      select customer_id from ${sql.identifier(s.kind === 'goods' ? 'retail_sales' : s.kind === 'workshop' ? 'repair_orders' : 'vehicle_sales')} where id = ${s.id})`)).rows;
    for (const v of inv.vat)
      rows.push({ date: formatDate(new Date(s.at)), kind: s.kind, no: inv.no, invoiceNo: inv.invoiceNo, customer: c?.name ?? 'Khách lẻ', taxCode: c?.tax_code ?? '', rate: v.rate, net: v.net, vat: v.vat });
  }
  // Phiếu trả hàng trong kỳ: dòng âm theo thuế suất của dòng hàng gốc (một thuế suất phổ biến nhất của đơn).
  const rets = await db.execute<{ doc_no: string; at: Date; net: string; vat: string; rate: number | null; orig: string | null; name: string | null; tax_code: string | null }>(sql`
    select d.doc_no, d.created_at as at, s.invoice_no as orig, c.name, c.tax_code,
      coalesce((select sum(m.amount) from money_ledger m where m.doc_id = d.id and m.account = 'revenue_retail'), 0)::text as net,
      coalesce((select sum(m.amount) from money_ledger m where m.doc_id = d.id and m.account = 'vat_output'), 0)::text as vat,
      (select l.vat_rate from retail_sale_lines l where l.sale_id = s.id group by l.vat_rate order by sum(l.amount) desc limit 1) as rate
    from documents d join retail_sales s on s.id::text = d.payload->>'saleId' left join customers c on c.id = s.customer_id
    where d.doc_type = 'TH' and d.branch_id = ${p.branchId} and d.status = 'posted' and d.created_at >= ${p.from} and d.created_at < ${p.to}
    order by d.created_at`);
  for (const r of rets.rows)
    rows.push({ date: formatDate(new Date(r.at)), kind: 'return', no: r.doc_no, invoiceNo: r.orig, customer: r.name ?? 'Khách lẻ', taxCode: r.tax_code ?? '', rate: r.rate ?? 0, net: D(r.net).neg().toFixed(0), vat: D(r.vat).neg().toFixed(0) });
  const byRate = new Map<number, { net: Decimal; vat: Decimal }>();
  for (const r of rows) {
    const t = byRate.get(r.rate) ?? { net: new Decimal(0), vat: new Decimal(0) };
    t.net = t.net.plus(r.net);
    t.vat = t.vat.plus(r.vat);
    byRate.set(r.rate, t);
  }
  const totals = [...byRate.entries()].sort((a, b) => a[0] - b[0]).map(([rate, t]) => ({ rate, net: t.net.toFixed(0), vat: t.vat.toFixed(0) }));
  return { rows, totals, vat: totals.reduce((a, t) => a.plus(t.vat), new Decimal(0)).toFixed(0) };
}

export async function vatListingXlsx(db: Db, p: { branchId: string; from: Date; to: Date; label: string }): Promise<Buffer> {
  const v = await vatListing(db, p);
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Bang ke');
  ws.addRow([`BẢNG KÊ HÓA ĐƠN BÁN RA — ${p.label}`]).font = { bold: true };
  ws.addRow(['STT', 'Ngày', 'Số chứng từ', 'Số hóa đơn', 'Người mua', 'Mã số thuế', 'Thuế suất (%)', 'Doanh thu chưa thuế', 'Thuế GTGT']).font = { bold: true };
  v.rows.forEach((r, i) => ws.addRow([i + 1, r.date, r.no, r.invoiceNo ?? '', r.customer, r.taxCode, r.rate, Number(r.net), Number(r.vat)]));
  ws.addRow([]);
  for (const t of v.totals) ws.addRow(['', '', '', '', `Tổng thuế suất ${t.rate}%`, '', t.rate, Number(t.net), Number(t.vat)]).font = { bold: true };
  ws.columns.forEach((c) => (c.width = 16));
  ws.getColumn(5).width = 32;
  return Buffer.from(await wb.xlsx.writeBuffer());
}
