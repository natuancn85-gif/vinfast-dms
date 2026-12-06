/**
 * T09 / QT-05 — bán quầy: quét mã, giá lẻ tự ra (bảng giá T03), thu tiền vào ca, in bill. DMS không làm gì (Q4 = không khai).
 * Chứng từ BL: kho (giá vốn bình quân) + Nợ tiền/ngân hàng/khách nợ, Có doanh thu bán quầy + thuế GTGT đầu ra; Nợ giá vốn / Có hàng tồn.
 */
import { randomUUID } from 'node:crypto';
import { and, asc, eq, gte, inArray, lt } from 'drizzle-orm';
import { items, payments, retailSaleLines, retailSales, type Db } from '@vin/db';
import { Decimal, money, vnToUtc } from '@vin/shared';
import { DomainError } from '../../../common/domain-error.js';
import { CASH_THRESHOLDS, companyOfBranch, customerCard, priceSale, recordPayments, type PaymentIn } from '../../cash/index.js';
import { pricesAt } from '../../catalog/index.js';
import { issueLines, warehouseOf } from '../../inventory/index.js';
import type { MoneyLine, PostingEngine, StockLine } from '../../ledger/index.js';
import { audit } from '../../platform/index.js';

const RETAIL_KINDS = new Set(['part', 'accessory', 'external']);

export interface SaleIn {
  warehouseId: string;
  customerId?: string;
  lines: { productCode: string; qty: string; discount?: string }[];
  payments: { method: 'cash' | 'bank'; amount: string }[];
  invoiceRequested?: boolean;
}

export async function createSale(db: Db, engine: PostingEngine, p: { id: string; branchId: string; userId: string; actor: string; canApprove: boolean; dto: SaleIn; now: Date }) {
  return db.transaction(async (tx) => {
    const old = await tx.query.retailSales.findFirst({ where: eq(retailSales.id, p.id) });
    if (old) return { sale: old, duplicate: true };
    const wh = await warehouseOf(tx, p.dto.warehouseId);
    if (wh.branchId !== p.branchId) throw new DomainError('WAREHOUSE_WRONG_BRANCH', 'Chỉ bán từ kho của chi nhánh đang chọn.', 403);
    if (wh.kind === 'scrap' || wh.kind === 'in_transit') throw new DomainError('WAREHOUSE_NOT_FOR_SALE', `Không bán từ ${wh.name}.`);
    const companyId = await companyOfBranch(tx, p.branchId);
    if (p.dto.customerId) await customerCard(tx, p.branchId, p.dto.customerId);

    const codes = [...new Set(p.dto.lines.map((l) => l.productCode))];
    const found = await tx.select().from(items).where(and(eq(items.companyId, companyId), inArray(items.productCode, codes)));
    const byCode = new Map(found.map((i) => [i.productCode, i]));
    for (const c of codes) {
      const it = byCode.get(c);
      if (!it) throw new DomainError('ITEM_NOT_FOUND', `Không có mã ${c} trong danh mục.`, 404);
      if (!it.active) throw new DomainError('ITEM_INACTIVE', `Mã ${c} đã ngừng bán.`);
      if (!RETAIL_KINDS.has(it.kind)) throw new DomainError('POS_ITEM_NOT_RETAIL', `Mã ${c} không bán tại quầy (xe bán theo đơn bán xe, công việc theo lệnh sửa chữa).`);
    }
    const prices = await pricesAt(tx, found.map((i) => i.id), { branchId: p.branchId, at: p.now });
    let priced;
    try {
      priced = priceSale(
        p.dto.lines.map((l) => {
          const it = byCode.get(l.productCode)!;
          const price = prices.get(it.id);
          if (!price) throw new DomainError('PRICE_MISSING', `Mã ${l.productCode} chưa có giá bán lẻ.`);
          return { productCode: l.productCode, qty: new Decimal(l.qty), listPrice: price, discount: money(l.discount ?? '0'), vatRate: it.vatRate ?? CASH_THRESHOLDS.defaultVat };
        }),
      );
    } catch (e) {
      if (e instanceof RangeError) throw new DomainError('DISCOUNT_INVALID', e.message);
      throw e;
    }
    const over = priced.lines.filter((l) => l.needsApproval);
    if (over.length && !p.canApprove) throw new DomainError('DISCOUNT_NEEDS_APPROVAL', `Giảm giá quá ${CASH_THRESHOLDS.discountPct.toString()}% (${over.map((l) => l.productCode).join(', ')}): cần quản lý.`, 403);

    const stock: StockLine[] = [];
    const costs: Decimal[] = [];
    for (const l of priced.lines) {
      const r = await issueLines(tx, wh.id, l.productCode, l.qty);
      stock.push(...r.lines);
      costs.push(r.value);
    }

    const paid = p.dto.payments.reduce((s, x) => s.plus(money(x.amount)), new Decimal(0));
    if (paid.gt(priced.total)) throw new DomainError('PAID_TOO_MUCH', `Thu ${paid.toFixed(0)}đ nhiều hơn tiền hàng ${priced.total.toFixed(0)}đ. Tiền thối không ghi vào phiếu.`);
    const debt = priced.total.minus(paid);
    if (debt.gt(0) && !p.dto.customerId) throw new DomainError('DEBT_NEEDS_CUSTOMER', 'Khách nợ phải chọn khách hàng.');

    const totalCost = costs.reduce((s, c) => s.plus(c), new Decimal(0));
    const net = priced.lines.reduce((s, l) => s.plus(l.net), new Decimal(0));
    const vat = priced.lines.reduce((s, l) => s.plus(l.vat), new Decimal(0));
    const moneyLines: MoneyLine[] = [];
    for (const x of p.dto.payments) if (money(x.amount).gt(0)) moneyLines.push({ account: x.method, amount: money(x.amount), memo: 'Bán quầy' });
    if (debt.gt(0)) moneyLines.push({ account: 'ar_customer', partner: p.dto.customerId!, amount: debt, memo: 'Bán quầy khách nợ' });
    if (net.gt(0)) moneyLines.push({ account: 'revenue_retail', amount: net.neg(), memo: 'Bán quầy' });
    if (vat.gt(0)) moneyLines.push({ account: 'vat_output', amount: vat.neg(), memo: 'Bán quầy' });
    if (totalCost.gt(0)) {
      moneyLines.push({ account: 'cogs', amount: totalCost, memo: 'Giá vốn bán quầy' });
      moneyLines.push({ account: 'inventory', amount: totalCost.neg(), memo: 'Giá vốn bán quầy' });
    }

    const doc = await engine.post({ id: p.id, docType: 'BL', branchId: p.branchId, createdBy: p.userId, stock, money: moneyLines, payload: { saleId: p.id } }, tx);
    const shiftId = await recordPayments(tx, {
      branchId: p.branchId,
      userId: p.userId,
      docId: doc.doc.id,
      rows: p.dto.payments.map((x) => ({ direction: 'in', method: x.method, amount: money(x.amount), source: 'pos', refId: p.id, customerId: p.dto.customerId ?? null })),
    });
    const [sale] = await tx
      .insert(retailSales)
      .values({
        id: p.id,
        branchId: p.branchId,
        warehouseId: wh.id,
        shiftId,
        customerId: p.dto.customerId ?? null,
        total: priced.total.toFixed(0),
        discount: priced.discount.toFixed(0),
        paid: paid.toFixed(0),
        debt: debt.toFixed(0),
        invoiceRequested: !!p.dto.invoiceRequested,
        docId: doc.doc.id,
        createdBy: p.userId,
        createdAt: p.now,
      })
      .returning();
    await tx.insert(retailSaleLines).values(
      priced.lines.map((l, i) => ({
        saleId: p.id,
        productCode: l.productCode,
        name: byCode.get(l.productCode)!.name,
        qty: l.qty.toString(),
        listPrice: l.listPrice.toFixed(0),
        discount: l.discount.toFixed(0),
        amount: l.amount.toFixed(0),
        vatRate: l.vatRate,
        cost: costs[i]!.toFixed(0),
      })),
    );
    if (over.length) await audit(tx, { actor: p.actor, action: 'discount_over_limit', entity: 'retail_sales', entityId: p.id, after: { codes: over.map((l) => l.productCode) } });
    return { sale: sale!, duplicate: false, docNo: doc.doc.docNo };
  });
}

/** Hủy đơn bán quầy: chứng từ đảo (hàng về kho theo giá vốn cũ), tiền trả lại khách ghi ra ca của người hủy. */
export async function cancelSale(db: Db, engine: PostingEngine, p: { saleId: string; key: string; branchId: string; reason: string; userId: string; actor: string }) {
  return db.transaction(async (tx) => {
    const [s] = await tx.select().from(retailSales).where(eq(retailSales.id, p.saleId)).for('update');
    if (!s || s.branchId !== p.branchId) throw new DomainError('SALE_NOT_FOUND', 'Không tìm thấy đơn bán.', 404);
    if (s.status === 'cancelled') throw new DomainError('SALE_CANCELLED', 'Đơn đã hủy.');
    if (s.invoiceNo) throw new DomainError('SALE_INVOICED', `Đơn đã xuất hóa đơn ${s.invoiceNo}: hủy hóa đơn trước.`);
    const rev = await engine.cancel({ id: p.key, docId: s.docId!, reason: p.reason, by: p.userId }, tx);
    const paid = await tx.select().from(payments).where(and(eq(payments.docId, s.docId!), eq(payments.direction, 'in')));
    const refunds: PaymentIn[] = paid.map((x) => ({ direction: 'out', method: x.method, amount: new Decimal(x.amount), source: 'refund', refId: s.id, customerId: s.customerId, note: p.reason }));
    await recordPayments(tx, { branchId: p.branchId, userId: p.userId, docId: rev.doc.id, rows: refunds });
    await tx.update(retailSales).set({ status: 'cancelled', cancelReason: p.reason }).where(eq(retailSales.id, s.id));
    await audit(tx, { actor: p.actor, action: 'cancel', entity: 'retail_sales', entityId: s.id, after: { reason: p.reason, reversal: rev.doc.docNo } });
    return { docNo: rev.doc.docNo };
  });
}

/** Ghi số hóa đơn điện tử (xuất ở nơi khác tới khi chốt Q3). */
export async function setInvoice(db: Db, p: { saleId: string; branchId: string; invoiceNo: string; actor: string }) {
  return db.transaction(async (tx) => {
    const [s] = await tx.select().from(retailSales).where(eq(retailSales.id, p.saleId));
    if (!s || s.branchId !== p.branchId) throw new DomainError('SALE_NOT_FOUND', 'Không tìm thấy đơn bán.', 404);
    if (s.status === 'cancelled') throw new DomainError('SALE_CANCELLED', 'Đơn đã hủy.');
    const [r] = await tx.update(retailSales).set({ invoiceNo: p.invoiceNo, invoiceRequested: true }).where(eq(retailSales.id, s.id)).returning();
    await audit(tx, { actor: p.actor, action: 'invoice', entity: 'retail_sales', entityId: s.id, before: { invoiceNo: s.invoiceNo }, after: { invoiceNo: p.invoiceNo } });
    return r!;
  });
}

/** Đơn bán quầy trong ngày (giờ VN), kèm dòng; `invoicePending` = khách lấy hóa đơn mà chưa có số. */
export async function salesOfDay(db: Db, branchId: string, day: string) {
  const [y, m, d] = day.split('-').map(Number);
  const from = vnToUtc(y!, m!, d!);
  const to = new Date(from.getTime() + 86_400_000);
  const sales = await db.select().from(retailSales).where(and(eq(retailSales.branchId, branchId), gte(retailSales.createdAt, from), lt(retailSales.createdAt, to))).orderBy(asc(retailSales.createdAt));
  const lines = sales.length ? await db.select().from(retailSaleLines).where(inArray(retailSaleLines.saleId, sales.map((s) => s.id))) : [];
  return sales.map((s) => ({ ...s, invoicePending: s.status === 'posted' && s.invoiceRequested && !s.invoiceNo, lines: lines.filter((l) => l.saleId === s.id) }));
}

export const newKey = () => randomUUID();
