/**
 * W51 (tiêu chí 2.2, 5.6): bản in hóa đơn. Số liệu lấy thẳng từ chứng từ đã lưu trên máy chủ (không nhận số từ trình duyệt):
 * tổng = tổng dòng − giảm giá; thuế GTGT tách theo từng thuế suất bằng `splitVat` như lúc ghi sổ; đơn đã ghi sổ thì lấy đúng
 * số thuế ở sổ tiền (`money_ledger`, tài khoản `vat_output`) để bản in khớp từng đồng với báo cáo.
 * Ba loại như màn Hóa đơn: bán đồ (goods), bán xe (vehicle), sửa chữa (workshop).
 */
import { and, eq, inArray, sql } from 'drizzle-orm';
import { branches, companies, customers, moneyLedger, payments, repairOrderLines, repairOrders, retailSaleLines, retailSales, users, vehicleSales, type Db } from '@vin/db';
import { Decimal } from '@vin/shared';
import { DomainError } from '../../../common/domain-error.js';
import { splitVat } from '../../cash/index.js';
import { maskPhone } from '../../platform/index.js';

export type PrintKind = 'goods' | 'vehicle' | 'workshop';
export const PRINT_KINDS: readonly PrintKind[] = ['goods', 'vehicle', 'workshop'];

export interface PrintLine {
  code: string;
  name: string;
  qty: string;
  unitPrice: string;
  discount: string;
  amount: string;
  vatRate: number;
}

export interface PrintInvoice {
  kind: PrintKind;
  title: string;
  no: string;
  at: string;
  status: string;
  company: { name: string; taxCode: string; address: string | null };
  branch: { name: string; code: string };
  customer: { name: string; phone: string | null; address: string | null } | null;
  seller: string | null;
  extra: { label: string; value: string }[];
  lines: PrintLine[];
  /** Tiền hàng trước giảm (tổng dòng × giá). */
  gross: string;
  /** Tổng giảm giá (dòng + đơn + chương trình VinFast). */
  discount: string;
  /** Thuế GTGT theo thuế suất (đã gồm trong tổng). */
  vat: { rate: number; net: string; vat: string }[];
  total: string;
  paid: { method: 'cash' | 'bank'; amount: string; ref: string | null }[];
  paidTotal: string;
  /** Phần đơn vị trả góp trả (bán xe). */
  financed: string;
  due: string;
  invoiceNo: string | null;
  note: string | null;
}

const D = (v: string | number | null | undefined) => new Decimal(v ?? 0);
const s0 = (d: Decimal) => d.toFixed(0);

/** Thuế theo thuế suất: tách một lần trên tổng mỗi thuế suất (như bán quầy W14 và hóa đơn điện tử). */
export function vatByRate(lines: readonly { amount: string; vatRate: number }[]) {
  const by = new Map<number, Decimal>();
  for (const l of lines) by.set(l.vatRate, (by.get(l.vatRate) ?? new Decimal(0)).plus(l.amount));
  return [...by.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([rate, amt]) => {
      const x = splitVat(amt, rate);
      return { rate, net: s0(x.net), vat: s0(x.vat) };
    });
}

/** Đơn đã ghi sổ: thay số thuế tính lại bằng số thuế đúng trên sổ (nếu khác do làm tròn ở chứng từ cũ). */
async function ledgerVat(db: Db, docId: string | null | undefined, rows: { rate: number; net: string; vat: string }[]) {
  if (!docId || rows.length !== 1) return rows;
  const ml = await db.select({ amount: moneyLedger.amount, account: moneyLedger.account }).from(moneyLedger).where(eq(moneyLedger.docId, docId));
  const vat = ml.filter((r) => r.account === 'vat_output').reduce((a, r) => a.minus(r.amount), new Decimal(0));
  if (vat.isZero() && rows[0]!.vat === '0') return rows;
  const total = D(rows[0]!.net).plus(rows[0]!.vat);
  return [{ rate: rows[0]!.rate, net: s0(total.minus(vat)), vat: s0(vat) }];
}

async function header(db: Db, branchId: string) {
  const [b] = await db
    .select({ name: branches.name, code: branches.dmsDealerCode, cName: companies.name, tax: companies.taxCode, addr: companies.address })
    .from(branches)
    .innerJoin(companies, eq(companies.id, branches.companyId))
    .where(eq(branches.id, branchId));
  if (!b) throw new DomainError('BRANCH_NOT_FOUND', 'Không tìm thấy chi nhánh.', 404);
  return { company: { name: b.cName, taxCode: b.tax, address: b.addr }, branch: { name: b.name, code: b.code } };
}

async function customerOf(db: Db, id: string | null, phoneOk: boolean) {
  if (!id) return null;
  const [c] = await db.select({ name: customers.name, phone: customers.phone, address: customers.address }).from(customers).where(eq(customers.id, id));
  if (!c) return null;
  return { name: c.name, phone: phoneOk ? c.phone : maskPhone(c.phone), address: c.address };
}

async function userName(db: Db, id: string | null) {
  if (!id) return null;
  const [u] = await db.select({ n: users.fullName, u: users.username }).from(users).where(eq(users.id, id));
  return u ? u.n || u.u : null;
}

async function paysOf(db: Db, refId: string) {
  const rows = await db.select({ method: payments.method, direction: payments.direction, amount: payments.amount, ref: payments.bankRef }).from(payments).where(eq(payments.refId, refId));
  const by = new Map<string, { method: 'cash' | 'bank'; amount: Decimal; ref: string | null }>();
  for (const r of rows) {
    const k = `${r.method}|${r.ref ?? ''}`;
    const cur = by.get(k) ?? { method: r.method as 'cash' | 'bank', amount: new Decimal(0), ref: r.ref };
    cur.amount = r.direction === 'in' ? cur.amount.plus(r.amount) : cur.amount.minus(r.amount);
    by.set(k, cur);
  }
  return [...by.values()].filter((x) => !x.amount.isZero()).map((x) => ({ method: x.method, amount: s0(x.amount), ref: x.ref }));
}

const sumOf = (xs: readonly { amount: string }[]) => xs.reduce((a, x) => a.plus(x.amount), new Decimal(0));

/**
 * Bản in một hóa đơn của chi nhánh đang chọn. `mineOnly`: người dùng chỉ được xem giao dịch của mình (W41).
 */
export async function printInvoice(db: Db, p: { branchId: string; kind: PrintKind; id: string; mineOnly?: string; phoneOk: boolean }): Promise<PrintInvoice> {
  const head = await header(db, p.branchId);
  const notFound = () => new DomainError('INVOICE_NOT_FOUND', 'Không tìm thấy hóa đơn ở chi nhánh này.', 404);

  if (p.kind === 'goods') {
    const [s] = await db.select().from(retailSales).where(and(eq(retailSales.id, p.id), eq(retailSales.branchId, p.branchId)));
    if (!s || (p.mineOnly && s.createdBy !== p.mineOnly && s.sellerId !== p.mineOnly)) throw notFound();
    const ls = await db.select().from(retailSaleLines).where(eq(retailSaleLines.saleId, s.id));
    // W51: dòng bán theo hộp / thùng in theo đơn vị đó (số lượng và đơn giá theo đơn vị quy đổi; thành tiền không đổi).
    const lines: PrintLine[] = ls.map((l) => {
      const f = l.unit && l.unitQty && !D(l.unitQty).isZero() ? D(l.qty).div(l.unitQty) : null;
      return {
        code: l.productCode,
        name: f ? `${l.name} (${l.unit})` : l.name,
        qty: f ? D(l.unitQty).toString() : D(l.qty).toString(),
        unitPrice: s0(f ? D(l.listPrice).mul(f) : D(l.listPrice)),
        discount: s0(D(l.discount)),
        amount: s0(D(l.amount)),
        vatRate: l.vatRate,
      };
    });
    const [doc] = s.docId ? await db.execute<{ doc_no: string }>(sqlDocNo(s.docId)).then((r) => r.rows) : [];
    const paid = await paysOf(db, s.id);
    return {
      ...head,
      kind: 'goods',
      title: 'HÓA ĐƠN BÁN HÀNG',
      no: doc?.doc_no ?? 'BL' + s.id.slice(0, 6).toUpperCase(),
      at: s.createdAt.toISOString(),
      status: s.status,
      customer: await customerOf(db, s.customerId, p.phoneOk),
      seller: await userName(db, s.sellerId ?? s.createdBy),
      extra: [],
      lines,
      gross: s0(lines.reduce((a, l) => a.plus(l.amount).plus(l.discount), new Decimal(0))),
      discount: s0(D(s.discount)),
      vat: await ledgerVat(db, s.docId, vatByRate(lines)),
      total: s0(D(s.total)),
      paid,
      paidTotal: s0(D(s.paid)),
      financed: '0',
      due: s0(D(s.debt)),
      invoiceNo: s.invoiceNo,
      note: s.cancelReason,
    };
  }

  if (p.kind === 'vehicle') {
    const [v] = await db.select().from(vehicleSales).where(and(eq(vehicleSales.id, p.id), eq(vehicleSales.branchId, p.branchId)));
    if (!v || (p.mineOnly && v.createdBy !== p.mineOnly && v.salespersonId !== p.mineOnly)) throw notFound();
    const vehAmount = D(v.listPrice).plus(v.batteryPrice).minus(v.discount).minus(v.vfDiscount);
    const lines: PrintLine[] = [
      {
        code: v.productCode,
        name: [v.model, v.color].filter(Boolean).join(' · ') + (D(v.batteryPrice).gt(0) ? ' (kèm pin)' : ''),
        qty: '1',
        unitPrice: s0(D(v.listPrice).plus(v.batteryPrice)),
        discount: s0(D(v.discount).plus(v.vfDiscount)),
        amount: s0(vehAmount),
        vatRate: v.vatRate,
      },
      ...((v.extras ?? []) as { productCode: string; name: string; qty: string; unitPrice: string; discount: string; amount: string; vatRate: number }[]).map((e) => ({
        code: e.productCode,
        name: e.name,
        qty: D(e.qty).toString(),
        unitPrice: s0(D(e.unitPrice)),
        discount: s0(D(e.discount)),
        amount: s0(D(e.amount)),
        vatRate: e.vatRate,
      })),
    ];
    const extra = [
      ...(v.vin ? [{ label: 'Số khung', value: v.vin }] : []),
      ...(D(v.vfDiscount).gt(0) ? [{ label: 'Giảm theo chương trình VinFast', value: s0(D(v.vfDiscount)) }] : []),
      ...(v.financeContractNo ? [{ label: 'Hợp đồng trả góp', value: v.financeContractNo }] : []),
    ];
    return {
      ...head,
      kind: 'vehicle',
      title: 'HÓA ĐƠN BÁN XE',
      no: 'XE' + v.id.slice(0, 6).toUpperCase(),
      at: v.createdAt.toISOString(),
      status: v.status,
      customer: await customerOf(db, v.customerId, p.phoneOk),
      seller: await userName(db, v.salespersonId ?? v.createdBy),
      extra,
      lines,
      gross: s0(lines.reduce((a, l) => a.plus(l.amount).plus(l.discount), new Decimal(0))),
      discount: s0(lines.reduce((a, l) => a.plus(l.discount), new Decimal(0))),
      vat: vatByRate(lines),
      total: s0(D(v.total)),
      paid: await paysOf(db, v.id),
      paidTotal: s0(D(v.paid)),
      financed: s0(D(v.financeAmount)),
      due: s0(Decimal.max(D(v.total).minus(v.paid).minus(v.financeAmount), 0)),
      invoiceNo: null,
      note: v.cancelReason,
    };
  }

  const [o] = await db.select().from(repairOrders).where(and(eq(repairOrders.id, p.id), eq(repairOrders.branchId, p.branchId)));
  if (!o || (p.mineOnly && o.advisorId !== p.mineOnly)) throw notFound();
  const ls = await db.select().from(repairOrderLines).where(and(eq(repairOrderLines.roId, o.id), inArray(repairOrderLines.payType, ['customer'])));
  const lines: PrintLine[] = ls
    .sort((a, b) => a.lineNo - b.lineNo)
    .map((l) => ({ code: l.productCode, name: l.name, qty: D(l.qty).toString(), unitPrice: s0(D(l.unitPrice)), discount: s0(D(l.discount)), amount: s0(D(l.amount)), vatRate: l.vatRate }));
  const total = o.customerTotal != null ? D(o.customerTotal) : sumOf(lines);
  return {
    ...head,
    kind: 'workshop',
    title: 'HÓA ĐƠN SỬA CHỮA',
    no: o.roNo,
    at: (o.closedAt ?? o.openedAt).toISOString(),
    status: o.status,
    customer: await customerOf(db, o.customerId, p.phoneOk),
    seller: await userName(db, o.advisorId),
    extra: [...(o.plateNo ? [{ label: 'Biển số', value: o.plateNo }] : []), ...(o.vin ? [{ label: 'Số khung', value: o.vin }] : [])],
    lines,
    gross: s0(lines.reduce((a, l) => a.plus(l.amount).plus(l.discount), new Decimal(0))),
    discount: s0(lines.reduce((a, l) => a.plus(l.discount), new Decimal(0))),
    vat: await ledgerVat(db, o.closeDocId, vatByRate(lines)),
    total: s0(total),
    paid: await paysOf(db, o.id),
    paidTotal: s0(D(o.paid)),
    financed: '0',
    due: s0(Decimal.max(total.minus(D(o.paid)), 0)),
    invoiceNo: o.invoiceNo,
    note: o.note,
  };
}

const sqlDocNo = (id: string) => sql`select doc_no from documents where id = ${id}`;
