/**
 * W51 (tiêu chí 2.11): nối với phần mềm hóa đơn điện tử (HĐĐT) bằng file, dùng được với mọi nhà cung cấp (VNPT, Viettel, MISA…):
 *  1. `pendingEinvoices`: đơn bán đồ (khách lấy hóa đơn, hoặc tất cả) và lệnh sửa chữa đã đóng có phần khách trả, chưa có số HĐĐT.
 *  2. `exportEinvoices`: file Excel mỗi dòng một mặt hàng, đủ cột mẫu nhập của các phần mềm HĐĐT (đơn giá, thành tiền trước thuế,
 *     thuế suất, tiền thuế). Số liệu lấy từ bản in hóa đơn (`printInvoice`), nên tổng tiền, thuế theo thuế suất khớp sổ từng đồng.
 *  3. `importEinvoiceNumbers`: phần mềm HĐĐT phát hành xong trả file có "Mã tham chiếu" (số chứng từ PM) và "Số hóa đơn":
 *     thả file vào là PM ghi số hóa đơn cho từng đơn (luật ghi số như nhập tay: một số không dùng cho khách khác).
 * Bán xe: hóa đơn xuất trên DMS VinFast, số HĐĐT về PM qua file DMS (`dms_einvoice_no`), không qua đây.
 */
import ExcelJS from 'exceljs';
import { and, desc, eq, gte, inArray, isNull, lt, sql } from 'drizzle-orm';
import { customers, documents, einvoiceAdjustments, moneyLedger, payments, repairOrders, retailSaleLines, retailSales, stockLedger, type Db } from '@vin/db';
import { assertXlsxSafe } from '@vin/dms';
import { Decimal, formatDate } from '@vin/shared';
import { DomainError } from '../../../common/domain-error.js';
import { audit } from '../../platform/index.js';
import { setInvoice } from '../../pos/index.js';
import { splitVat } from '../../cash/index.js';
import { printInvoice, type PrintInvoice } from './print.service.js';

/** goods: bán đồ; workshop: lệnh sửa chữa; return: phiếu trả hàng của đơn đã có HĐĐT (lập hóa đơn điều chỉnh giảm, W51 vòng 4). */
export type EinvoiceKind = 'goods' | 'workshop' | 'return';
export interface EinvoiceRef {
  kind: EinvoiceKind;
  id: string;
}

const D = (v: string | number | null | undefined) => new Decimal(v ?? 0);
const MAX_EXPORT = 500;

/** Đơn chưa có số HĐĐT trong khoảng ngày. `all`: cả đơn khách không yêu cầu hóa đơn (gộp xuất cuối ngày). */
export async function pendingEinvoices(db: Db, p: { branchId: string; from: Date; to: Date; all: boolean }) {
  const goods = await db
    .select({ id: retailSales.id, at: retailSales.createdAt, total: retailSales.total, requested: retailSales.invoiceRequested, customer: customers.name, taxCode: customers.taxCode, docNo: sql<string | null>`(select doc_no from documents d where d.id = ${retailSales.docId})` })
    .from(retailSales)
    .leftJoin(customers, eq(customers.id, retailSales.customerId))
    .where(
      and(
        eq(retailSales.branchId, p.branchId),
        eq(retailSales.status, 'posted'),
        isNull(retailSales.invoiceNo),
        gte(retailSales.createdAt, p.from),
        lt(retailSales.createdAt, p.to),
        p.all ? undefined : eq(retailSales.invoiceRequested, true),
      ),
    )
    .orderBy(desc(retailSales.createdAt))
    .limit(MAX_EXPORT);
  const ros = await db
    .select({ id: repairOrders.id, at: repairOrders.closedAt, total: repairOrders.customerTotal, no: repairOrders.roNo, customer: customers.name, taxCode: customers.taxCode })
    .from(repairOrders)
    .leftJoin(customers, eq(customers.id, repairOrders.customerId))
    .where(
      and(
        eq(repairOrders.branchId, p.branchId),
        eq(repairOrders.status, 'closed'),
        isNull(repairOrders.invoiceNo),
        sql`${repairOrders.customerTotal} > 0`,
        gte(repairOrders.closedAt, p.from),
        lt(repairOrders.closedAt, p.to),
      ),
    )
    .orderBy(desc(repairOrders.closedAt))
    .limit(MAX_EXPORT);
  // Trả hàng của đơn đã có số HĐĐT, chưa có số hóa đơn điều chỉnh.
  const rets = await db.execute<{ id: string; doc_no: string; at: Date; total: string; customer: string | null; tax_code: string | null; orig: string }>(sql`
    select d.id, d.doc_no, d.created_at as at, s.invoice_no as orig, c.name as customer, c.tax_code,
      coalesce((select -sum(m.amount) from money_ledger m where m.doc_id = d.id and m.account in ('revenue_retail', 'vat_output')), 0)::text as total
    from documents d
    join retail_sales s on s.id::text = d.payload->>'saleId'
    left join customers c on c.id = s.customer_id
    left join einvoice_adjustments a on a.doc_id = d.id
    where d.doc_type = 'TH' and d.branch_id = ${p.branchId} and d.status = 'posted' and s.invoice_no is not null and a.doc_id is null
      and d.created_at >= ${p.from} and d.created_at < ${p.to}
    order by d.created_at desc limit ${MAX_EXPORT}`);
  return [
    ...rets.rows.map((r) => ({ kind: 'return' as const, id: r.id, no: r.doc_no, at: new Date(r.at), customer: r.customer, taxCode: r.tax_code, total: D(r.total).toFixed(0), requested: true, original: r.orig })),
    ...goods.map((g) => ({ kind: 'goods' as const, id: g.id, no: g.docNo ?? 'BL' + g.id.slice(0, 6).toUpperCase(), at: g.at, customer: g.customer, taxCode: g.taxCode, total: D(g.total).toFixed(0), requested: g.requested })),
    ...ros.map((r) => ({ kind: 'workshop' as const, id: r.id, no: r.no, at: r.at!, customer: r.customer, taxCode: r.taxCode, total: D(r.total).toFixed(0), requested: true })),
  ].sort((a, b) => b.at.getTime() - a.at.getTime());
}

export interface EinvoiceRow {
  ref: string;
  date: string;
  buyer: string;
  company: string;
  taxCode: string;
  address: string;
  email: string;
  payMethod: string;
  code: string;
  name: string;
  unit: string;
  qty: string;
  unitPrice: string;
  net: string;
  vatRate: number;
  vat: string;
  amount: string;
  /** Hóa đơn điều chỉnh: số hóa đơn gốc bị điều chỉnh. */
  original: string;
}

/**
 * Dòng hàng của một hóa đơn cho phần mềm HĐĐT: tách thuế từng dòng rồi dồn phần lệch làm tròn vào dòng cuối mỗi thuế suất,
 * để tổng trước thuế và tiền thuế mỗi thuế suất bằng đúng số trên bản in (= sổ). Giảm giá cả đơn ra một dòng "Chiết khấu thương mại" âm.
 */
export function einvoiceLines(inv: Pick<PrintInvoice, 'lines' | 'vat' | 'total'>) {
  const rows = inv.lines.map((l) => ({ code: l.code, name: l.name, qty: l.qty, amount: D(l.amount), vatRate: l.vatRate }));
  const orderDisc = rows.reduce((a, r) => a.plus(r.amount), new Decimal(0)).minus(inv.total);
  if (!orderDisc.isZero()) {
    const rate = inv.vat[0]?.rate ?? rows[0]?.vatRate ?? 0;
    rows.push({ code: 'CK', name: 'Chiết khấu thương mại', qty: '1', amount: orderDisc.neg(), vatRate: rate });
  }
  const out = rows.map((r) => {
    const x = splitVat(r.amount, r.vatRate);
    return { ...r, net: x.net, vat: x.vat };
  });
  for (const g of inv.vat) {
    const mine = out.filter((r) => r.vatRate === g.rate);
    if (!mine.length) continue;
    const last = mine[mine.length - 1]!;
    const net = mine.reduce((a, r) => a.plus(r.net), new Decimal(0));
    const vat = mine.reduce((a, r) => a.plus(r.vat), new Decimal(0));
    last.net = last.net.plus(D(g.net).minus(net));
    last.vat = last.vat.plus(D(g.vat).minus(vat));
  }
  return out.map((r) => {
    const q = D(r.qty);
    return {
      code: r.code,
      name: r.name,
      qty: r.qty,
      // Đơn giá trước thuế (2 số lẻ như mẫu các nhà cung cấp); thành tiền trước thuế là số chính xác.
      unitPrice: q.isZero() ? r.net.toFixed(0) : r.net.div(q).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toString(),
      net: r.net.toFixed(0),
      vatRate: r.vatRate,
      vat: r.vat.toFixed(0),
      amount: r.net.plus(r.vat).toFixed(0),
    };
  });
}

const payMethodOf = (inv: PrintInvoice) => {
  const m = new Set(inv.paid.map((x) => x.method));
  return m.has('cash') && m.has('bank') ? 'TM/CK' : m.has('bank') ? 'CK' : 'TM';
};

export const EINVOICE_COLUMNS: [keyof EinvoiceRow, string][] = [
  ['ref', 'Mã tham chiếu'],
  ['date', 'Ngày hóa đơn'],
  ['buyer', 'Tên người mua'],
  ['company', 'Tên đơn vị'],
  ['taxCode', 'Mã số thuế'],
  ['address', 'Địa chỉ'],
  ['email', 'Email'],
  ['payMethod', 'Hình thức thanh toán'],
  ['code', 'Mã hàng'],
  ['name', 'Tên hàng hóa, dịch vụ'],
  ['unit', 'Đơn vị tính'],
  ['qty', 'Số lượng'],
  ['unitPrice', 'Đơn giá'],
  ['net', 'Thành tiền trước thuế'],
  ['vatRate', 'Thuế suất (%)'],
  ['vat', 'Tiền thuế'],
  ['amount', 'Thành tiền sau thuế'],
  ['original', 'Điều chỉnh cho hóa đơn số'],
];

/** Các dòng file gửi phần mềm HĐĐT (dùng cho file Excel và test). Đơn đã có số HĐĐT, đã hủy thì báo lỗi, không xuất lại. */
export async function einvoiceRows(db: Db, p: { branchId: string; items: readonly EinvoiceRef[] }): Promise<EinvoiceRow[]> {
  if (!p.items.length) throw new DomainError('EINVOICE_EMPTY', 'Chưa chọn đơn nào để xuất hóa đơn.');
  if (p.items.length > MAX_EXPORT) throw new DomainError('EINVOICE_TOO_MANY', `Mỗi lần xuất tối đa ${MAX_EXPORT} đơn.`);
  const rows: EinvoiceRow[] = [];
  for (const it of p.items) {
    if (it.kind === 'return') {
      rows.push(...(await returnRows(db, p.branchId, it.id)));
      continue;
    }
    const inv = await printInvoice(db, { branchId: p.branchId, kind: it.kind, id: it.id, phoneOk: true });
    if (inv.status === 'cancelled') throw new DomainError('EINVOICE_CANCELLED', `Đơn ${inv.no} đã hủy, không xuất hóa đơn.`);
    if (inv.invoiceNo) throw new DomainError('EINVOICE_DONE', `Đơn ${inv.no} đã có hóa đơn ${inv.invoiceNo}.`);
    if (it.kind === 'workshop' && inv.status !== 'closed') throw new DomainError('EINVOICE_RO_OPEN', `Lệnh ${inv.no} chưa đóng, chưa xuất hóa đơn được.`);
    const c = await customerFull(db, { kind: it.kind, id: it.id });
    const head = {
      ref: inv.no,
      date: formatDate(new Date(inv.at)),
      buyer: c?.taxCode ? '' : (c?.name ?? 'Khách lẻ'),
      company: c?.taxCode ? (c.name ?? '') : '',
      taxCode: c?.taxCode ?? '',
      address: c?.address ?? '',
      email: c?.email ?? '',
      payMethod: payMethodOf(inv),
    };
    for (const l of einvoiceLines(inv)) rows.push({ ...head, ...l, unit: unitOf(l.name), original: '' });
  }
  return rows;
}

/** Hóa đơn điều chỉnh giảm cho phiếu trả hàng: mỗi mặt hàng trả một dòng âm, tiền trước thuế / thuế khớp sổ của phiếu trả. */
async function returnRows(db: Db, branchId: string, docId: string): Promise<EinvoiceRow[]> {
  const [d] = await db.select().from(documents).where(and(eq(documents.id, docId), eq(documents.branchId, branchId), eq(documents.docType, 'TH')));
  if (!d) throw new DomainError('INVOICE_NOT_FOUND', 'Không tìm thấy phiếu trả hàng ở chi nhánh này.', 404);
  if (d.status !== 'posted') throw new DomainError('EINVOICE_CANCELLED', `Phiếu ${d.docNo} đã hủy, không lập hóa đơn điều chỉnh.`);
  const [adj] = await db.select().from(einvoiceAdjustments).where(eq(einvoiceAdjustments.docId, d.id));
  if (adj) throw new DomainError('EINVOICE_DONE', `Phiếu ${d.docNo} đã có hóa đơn điều chỉnh ${adj.invoiceNo}.`);
  const saleId = (d.payload as { saleId?: string } | null)?.saleId;
  const [s] = saleId ? await db.select().from(retailSales).where(eq(retailSales.id, saleId)) : [];
  if (!s?.invoiceNo) throw new DomainError('EINVOICE_NO_ORIGINAL', `Đơn gốc của phiếu ${d.docNo} chưa có hóa đơn điện tử: không cần hóa đơn điều chỉnh.`);
  const ml = await db.select({ account: moneyLedger.account, amount: moneyLedger.amount }).from(moneyLedger).where(eq(moneyLedger.docId, d.id));
  const net = ml.filter((m) => m.account === 'revenue_retail').reduce((a, m) => a.plus(m.amount), new Decimal(0));
  const vat = ml.filter((m) => m.account === 'vat_output').reduce((a, m) => a.plus(m.amount), new Decimal(0));
  const back = await db.select({ code: stockLedger.productCode, qty: stockLedger.qty }).from(stockLedger).where(eq(stockLedger.docId, d.id));
  const ls = await db.select().from(retailSaleLines).where(eq(retailSaleLines.saleId, s.id));
  const items = back.map((b) => {
    const l = ls.find((x) => x.productCode === b.code);
    const amount = l && !D(l.qty).isZero() ? D(l.amount).div(l.qty).mul(b.qty) : new Decimal(0);
    return { code: b.code, name: l?.name ?? b.code, qty: D(b.qty), rate: l?.vatRate ?? 0, amount };
  });
  // Chia tiền trước thuế, thuế của phiếu cho từng dòng theo tỉ lệ thành tiền; dòng cuối nhận phần lệch làm tròn: tổng = sổ.
  const all = items.reduce((a, x) => a.plus(x.amount), new Decimal(0));
  let netLeft = net;
  let vatLeft = vat;
  const c = await customerFull(db, { kind: 'goods', id: s.id });
  const pays = await db.select({ method: payments.method }).from(payments).where(eq(payments.refId, s.id));
  const m = new Set(pays.map((x) => x.method));
  return items.map((x, i) => {
    const last = i === items.length - 1;
    const share = all.isZero() ? new Decimal(1).div(items.length) : x.amount.div(all);
    const n = last ? netLeft : net.mul(share).toDecimalPlaces(0, Decimal.ROUND_HALF_UP);
    const v = last ? vatLeft : vat.mul(share).toDecimalPlaces(0, Decimal.ROUND_HALF_UP);
    netLeft = netLeft.minus(n);
    vatLeft = vatLeft.minus(v);
    return {
      ref: d.docNo,
      date: formatDate(d.createdAt),
      buyer: c?.taxCode ? '' : (c?.name ?? 'Khách lẻ'),
      company: c?.taxCode ? (c.name ?? '') : '',
      taxCode: c?.taxCode ?? '',
      address: c?.address ?? '',
      email: c?.email ?? '',
      payMethod: m.has('cash') && m.has('bank') ? 'TM/CK' : m.has('bank') ? 'CK' : 'TM',
      code: x.code,
      name: `Điều chỉnh giảm do trả lại: ${x.name}`,
      unit: unitOf(x.name),
      qty: x.qty.neg().toString(),
      unitPrice: x.qty.isZero() ? n.toFixed(0) : n.div(x.qty).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toString(),
      net: n.neg().toFixed(0),
      vatRate: x.rate,
      vat: v.neg().toFixed(0),
      amount: n.plus(v).neg().toFixed(0),
      original: s.invoiceNo!,
    };
  });
}

async function customerFull(db: Db, it: { kind: 'goods' | 'workshop'; id: string }) {
  const t = it.kind === 'goods' ? retailSales : repairOrders;
  const [r] = await db
    .select({ name: customers.name, taxCode: customers.taxCode, address: customers.address, email: customers.email })
    .from(t)
    .innerJoin(customers, eq(customers.id, t.customerId))
    .where(eq(t.id, it.id));
  return r ?? null;
}

/** Bản in ghi "Tên (thùng)" cho dòng bán theo đơn vị quy đổi. */
const unitOf = (name: string) => /\(([^()]+)\)$/.exec(name)?.[1] ?? 'Cái';

export async function exportEinvoices(db: Db, p: { branchId: string; items: readonly EinvoiceRef[]; actor: string }): Promise<Buffer> {
  const rows = await einvoiceRows(db, p);
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Hoa don');
  ws.addRow(EINVOICE_COLUMNS.map(([, h]) => h)).font = { bold: true };
  const numeric = new Set<keyof EinvoiceRow>(['qty', 'unitPrice', 'net', 'vatRate', 'vat', 'amount']);
  for (const r of rows) ws.addRow(EINVOICE_COLUMNS.map(([k]) => (numeric.has(k) ? Number(r[k]) : r[k])));
  ws.columns.forEach((c) => (c.width = 18));
  ws.getColumn(10).width = 40;
  const guide = wb.addWorksheet('Huong dan');
  for (const line of [
    'Mỗi dòng một mặt hàng; các dòng cùng "Mã tham chiếu" là một hóa đơn.',
    'Đơn giá, thành tiền trước thuế, tiền thuế đã tách từ giá gồm thuế, tổng khớp sổ của phần mềm bán hàng.',
    'Nhập file này vào phần mềm hóa đơn điện tử (chức năng "Nhập hóa đơn từ Excel"), đổi tên cột theo mẫu của nhà cung cấp nếu cần.',
    'Phát hành xong: xuất danh sách hóa đơn có cột "Mã tham chiếu" và "Số hóa đơn", thả vào màn Hóa đơn → "Nhập số HĐĐT".',
  ])
    guide.addRow([line]);
  await db.transaction((tx) => audit(tx, { actor: p.actor, action: 'einvoice_export', entity: 'einvoice', entityId: p.branchId, branchId: p.branchId, after: { items: p.items.length, rows: rows.length } }));
  return Buffer.from(await wb.xlsx.writeBuffer());
}

const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
const REF_HEADERS = ['ma tham chieu', 'so chung tu', 'ma chung tu', 'so tham chieu', 'ma tra cuu noi bo'].map(fold);
const NO_HEADERS = ['so hoa don', 'so hd'].map(fold);

/** Đọc file phần mềm HĐĐT trả về, ghi số hóa đơn cho từng đơn (bán đồ, lệnh sửa chữa) của chi nhánh. */
export async function importEinvoiceNumbers(db: Db, p: { branchId: string; buf: Uint8Array; canManage: boolean; actor: string }) {
  assertXlsxSafe(p.buf);
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(p.buf as unknown as ArrayBuffer);
  } catch {
    throw new DomainError('EINVOICE_FILE_BAD', 'File không đọc được: chọn file Excel (.xlsx) phần mềm hóa đơn điện tử xuất ra.');
  }
  const ws = wb.worksheets[0];
  if (!ws) throw new DomainError('EINVOICE_FILE_BAD', 'File không có trang tính nào.');
  let refCol = 0;
  let noCol = 0;
  let headRow = 0;
  for (let r = 1; r <= Math.min(ws.rowCount, 15) && !headRow; r++) {
    ws.getRow(r).eachCell((cell, col) => {
      const k = fold(String(cell.text ?? ''));
      if (!refCol && REF_HEADERS.includes(k)) refCol = col;
      if (!noCol && NO_HEADERS.includes(k)) noCol = col;
    });
    if (refCol && noCol) headRow = r;
    else refCol = noCol = 0;
  }
  if (!headRow) throw new DomainError('EINVOICE_FILE_COLUMNS', 'File thiếu cột "Mã tham chiếu" (số chứng từ phần mềm bán hàng) và "Số hóa đơn".');
  const pairs = new Map<string, string>();
  for (let r = headRow + 1; r <= ws.rowCount; r++) {
    const ref = String(ws.getRow(r).getCell(refCol).text ?? '').trim();
    const no = String(ws.getRow(r).getCell(noCol).text ?? '').trim();
    if (ref && no) pairs.set(ref, no);
  }
  if (!pairs.size) throw new DomainError('EINVOICE_FILE_EMPTY', 'File không có dòng nào có cả mã tham chiếu và số hóa đơn.');
  const refs = [...pairs.keys()];
  const goods = await db
    .select({ id: retailSales.id, docNo: documents.docNo })
    .from(retailSales)
    .innerJoin(documents, eq(documents.id, retailSales.docId))
    .where(and(eq(retailSales.branchId, p.branchId), inArray(documents.docNo, refs)));
  const ros = await db
    .select({ id: repairOrders.id, roNo: repairOrders.roNo, invoiceNo: repairOrders.invoiceNo, status: repairOrders.status, customerId: repairOrders.customerId })
    .from(repairOrders)
    .where(and(eq(repairOrders.branchId, p.branchId), inArray(repairOrders.roNo, refs)));
  const rets = await db
    .select({ id: documents.id, docNo: documents.docNo, adj: einvoiceAdjustments.invoiceNo })
    .from(documents)
    .leftJoin(einvoiceAdjustments, eq(einvoiceAdjustments.docId, documents.id))
    .where(and(eq(documents.branchId, p.branchId), eq(documents.docType, 'TH'), inArray(documents.docNo, refs)));
  const out: { ref: string; invoiceNo: string; status: 'linked' | 'same' | 'not_found' | 'error'; message?: string }[] = [];
  for (const [ref, no] of pairs) {
    const g = goods.find((x) => x.docNo === ref);
    const o = ros.find((x) => x.roNo === ref);
    try {
      if (g) {
        const [cur] = await db.select({ n: retailSales.invoiceNo }).from(retailSales).where(eq(retailSales.id, g.id));
        if (cur?.n === no) {
          out.push({ ref, invoiceNo: no, status: 'same' });
          continue;
        }
        await setInvoice(db, { saleId: g.id, branchId: p.branchId, invoiceNo: no, canManage: p.canManage, actor: p.actor });
        out.push({ ref, invoiceNo: no, status: 'linked' });
      } else if (rets.find((x) => x.docNo === ref)) {
        const r = rets.find((x) => x.docNo === ref)!;
        if (r.adj === no) {
          out.push({ ref, invoiceNo: no, status: 'same' });
          continue;
        }
        if (r.adj) throw new DomainError('INVOICE_LOCKED', `Phiếu đã ghi hóa đơn điều chỉnh ${r.adj}.`, 403);
        await db.transaction(async (tx) => {
          await tx.insert(einvoiceAdjustments).values({ docId: r.id, branchId: p.branchId, invoiceNo: no, createdBy: p.actor });
          await audit(tx, { actor: p.actor, action: 'invoice', entity: 'einvoice_adjustments', entityId: r.id, after: { invoiceNo: no } });
        });
        out.push({ ref, invoiceNo: no, status: 'linked' });
      } else if (o) {
        if (o.invoiceNo === no) {
          out.push({ ref, invoiceNo: no, status: 'same' });
          continue;
        }
        await setRoInvoice(db, { roId: o.id, branchId: p.branchId, invoiceNo: no, canManage: p.canManage, actor: p.actor });
        out.push({ ref, invoiceNo: no, status: 'linked' });
      } else out.push({ ref, invoiceNo: no, status: 'not_found', message: 'Không có đơn nào mang mã này ở chi nhánh đang chọn.' });
    } catch (e) {
      out.push({ ref, invoiceNo: no, status: 'error', message: e instanceof DomainError ? e.message : 'Lỗi không rõ.' });
    }
  }
  return { rows: out, linked: out.filter((x) => x.status === 'linked').length };
}

/** Ghi số HĐĐT cho lệnh sửa chữa đã đóng. Cùng luật như đơn bán đồ: đã có số khác thì chỉ quản lý sửa; một số không dùng cho khách khác. */
export async function setRoInvoice(db: Db, p: { roId: string; branchId: string; invoiceNo: string; canManage: boolean; actor: string }) {
  return db.transaction(async (tx) => {
    const [o] = await tx.select().from(repairOrders).where(eq(repairOrders.id, p.roId)).for('update');
    if (!o || o.branchId !== p.branchId) throw new DomainError('RO_NOT_FOUND', 'Không tìm thấy lệnh sửa chữa.', 404);
    if (o.status !== 'closed') throw new DomainError('EINVOICE_RO_OPEN', `Lệnh ${o.roNo} chưa đóng.`);
    if (o.invoiceNo && o.invoiceNo !== p.invoiceNo && !p.canManage) throw new DomainError('INVOICE_LOCKED', `Lệnh đã ghi hóa đơn ${o.invoiceNo}: chỉ quản lý sửa được.`, 403);
    const no = p.invoiceNo.trim();
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'invoice:' + p.branchId + ':' + no.toUpperCase()}))`);
    const [other] = await tx
      .select({ customerId: repairOrders.customerId })
      .from(repairOrders)
      .where(and(eq(repairOrders.branchId, p.branchId), sql`upper(${repairOrders.invoiceNo}) = ${no.toUpperCase()}`, sql`${repairOrders.id} <> ${o.id}`))
      .limit(1);
    const [otherSale] = await tx
      .select({ customerId: retailSales.customerId })
      .from(retailSales)
      .where(and(eq(retailSales.branchId, p.branchId), sql`upper(${retailSales.invoiceNo}) = ${no.toUpperCase()}`, sql`${retailSales.status} <> 'cancelled'`))
      .limit(1);
    const clash = other ?? otherSale;
    if (clash && (!o.customerId || clash.customerId !== o.customerId)) throw new DomainError('INVOICE_NO_USED', `Số hóa đơn ${no} đã ghi cho đơn khác. Mỗi khách một hóa đơn: kiểm lại số.`, 409);
    await tx.update(repairOrders).set({ invoiceNo: no }).where(eq(repairOrders.id, o.id));
    await audit(tx, { actor: p.actor, action: 'invoice', entity: 'repair_orders', entityId: o.id, before: { invoiceNo: o.invoiceNo }, after: { invoiceNo: no } });
    return { id: o.id, invoiceNo: no };
  });
}
