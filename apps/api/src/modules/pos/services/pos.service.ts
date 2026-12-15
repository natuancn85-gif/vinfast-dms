/**
 * T09 / QT-05 — bán quầy: quét mã, giá lẻ tự ra (bảng giá T03), thu tiền vào ca, in bill. DMS không làm gì (Q4 = không khai).
 * Chứng từ BL: kho (giá vốn bình quân) + Nợ tiền/ngân hàng/khách nợ, Có doanh thu bán quầy + thuế GTGT đầu ra; Nợ giá vốn / Có hàng tồn.
 */
import { randomUUID } from 'node:crypto';
import { and, asc, desc, eq, gte, inArray, lt, or, sql } from 'drizzle-orm';
import { alerts, customers, documents, items, moneyLedger, payments, retailSaleLines, retailSales, stockLedger, type Db } from '@vin/db';
import { Decimal, money, vnToUtc } from '@vin/shared';
import { DomainError } from '../../../common/domain-error.js';
import { CASH_THRESHOLDS, companyOfBranch, customerCard, customerDebt, depositLines, priceSale, recordPayments, refKey, sameBankRefs, splitVat, tillRows, type PaymentIn } from '../../cash/index.js';
import { bookForGroup, pricesAt, toBaseUnits } from '../../catalog/index.js';
import { branchWarehouse, issueLines, lockStocks, qtyIn, splitValue, warehouseOf } from '../../inventory/index.js';
import type { MoneyLine, PostingEngine, StockLine } from '../../ledger/index.js';
import { assertApproveLevel, requireApproval } from '../../approvals/index.js';
import { audit, sellerOf, snapshot } from '../../platform/index.js';

const RETAIL_KINDS = new Set(['part', 'accessory', 'external']);

export interface SaleIn {
  warehouseId: string;
  customerId?: string;
  lines: { productCode: string; qty: string; discount?: string; unit?: string }[];
  payments: { method: 'cash' | 'bank' | 'deposit'; amount: string; ref?: string; bankAccountId?: string }[];
  invoiceRequested?: boolean;
  approvalId?: string;
  priceBookId?: string;
  /** W34: người bán; trống = người tạo. */
  sellerId?: string;
}

export async function createSale(db: Db, engine: PostingEngine, p: { id: string; branchId: string; userId: string; actor: string; canApprove: boolean; dto: SaleIn; now: Date }) {
  // eslint-disable-next-line complexity -- nợ kỹ thuật W51 (docs/no-ky-thuat.md)
  return db.transaction(async (tx) => {
    // W51 (tiêu chí 2.13): dòng bán theo hộp / thùng đổi về đơn vị gốc trước mọi phép tính (tồn kho, giá, so lần bấm lại);
    // khách thuộc nhóm có bảng giá riêng thì tự dùng bảng đó khi người bán không chọn bảng giá.
    const conv = await toBaseUnits(tx, await companyOfBranch(tx, p.branchId), p.dto.lines);
    let bookId = p.dto.priceBookId;
    if (!bookId && p.dto.customerId) {
      const [c] = await tx.select({ g: customers.groupName }).from(customers).where(eq(customers.id, p.dto.customerId));
      bookId = (await bookForGroup(tx, p.branchId, c?.g, p.now)) ?? undefined;
    }
    p = { ...p, dto: { ...p.dto, lines: conv.map((c) => c.line), priceBookId: bookId } };
    const old = await tx.query.retailSales.findFirst({ where: eq(retailSales.id, p.id) });
    if (old) {
      if (old.branchId !== p.branchId) throw new DomainError('IDEMPOTENCY_CONFLICT', 'Khóa gửi trùng đã dùng cho phiếu khác', 409); // vòng 6, lỗi 8
      // Kiểm tra 13/12 (vòng 3, lỗi 7): bấm lại cùng khóa nhưng giỏ hàng đã sửa → không báo "Đã bán" theo giỏ mới (đơn đã ghi là giỏ cũ).
      const had = await tx.select({ productCode: retailSaleLines.productCode, qty: retailSaleLines.qty }).from(retailSaleLines).where(eq(retailSaleLines.saleId, old.id));
      const sum = (rows: { productCode: string; qty: string }[]) => {
        const m = new Map<string, Decimal>();
        for (const r of rows) m.set(r.productCode, (m.get(r.productCode) ?? new Decimal(0)).plus(r.qty));
        return [...m].map(([c, q]) => `${c}:${q.toString()}`).sort().join('|');
      };
      if ((old.customerId ?? null) !== (p.dto.customerId ?? null) || sum(had) !== sum(p.dto.lines.map((l) => ({ productCode: l.productCode, qty: String(l.qty) }))))
        throw new DomainError('IDEMPOTENCY_CONFLICT', 'Lần bấm trước đã ghi đơn này với nội dung khác (trước khi sửa giỏ hàng). Tải lại trang, xem đơn vừa ghi trong Hóa đơn rồi mới bán tiếp.', 409);
      // Kiểm tra 14/12 (QA lỗi 3): cùng giỏ nhưng đã sửa giảm giá hoặc cách trả (tiền mặt ↔ chuyển khoản) sau khi rớt mạng → cũng báo,
      // không trả "đã bán" như thể cách trả mới đã được ghi (két / tài khoản sẽ lệch).
      const want = (m: string) => p.dto.payments.filter((x) => x.method === m).reduce((a, x) => a.plus(money(x.amount)), new Decimal(0));
      const gotPays = old.docId ? await tx.select({ method: payments.method, amount: payments.amount, bankRef: payments.bankRef, source: payments.source }).from(payments).where(and(eq(payments.docId, old.docId), eq(payments.direction, 'in'))) : [];
      const got = (m: string) => gotPays.filter((x) => x.method === m).reduce((a, x) => a.plus(x.amount), new Decimal(0));
      const wantDiscount = p.dto.lines.reduce((a, l) => a.plus(money(l.discount ?? '0')), new Decimal(0));
      if (!wantDiscount.eq(old.discount) || !want('cash').eq(got('cash')) || !want('bank').eq(got('bank')) || !want('cash').plus(want('bank')).plus(want('deposit')).eq(old.paid))
        throw new DomainError('IDEMPOTENCY_CONFLICT', 'Lần bấm trước đã ghi đơn này với giảm giá / cách trả khác. Tải lại trang, xem đơn vừa ghi trong Hóa đơn: cần đổi thì hủy đơn hoặc sửa hình thức thu.', 409);
      // QA 14/12 vòng 7 (lỗi 6): đã đổi người bán → báo (doanh số, hoa hồng tính cho người cũ).
      if (p.dto.sellerId && old.sellerId && old.sellerId !== p.dto.sellerId)
        throw new DomainError('IDEMPOTENCY_CONFLICT', 'Lần bấm trước đã ghi đơn này cho người bán khác. Tải lại trang, xem đơn vừa ghi trong Hóa đơn.', 409);
      // QA 14/12 vòng 6 (lỗi 4): cùng số tiền nhưng đã sửa mã giao dịch chuyển khoản → báo.
      if (!sameBankRefs(gotPays.filter((x) => x.source !== 'method_fix' && x.source !== 'cancel'), p.dto.payments))
        throw new DomainError('IDEMPOTENCY_CONFLICT', 'Lần bấm trước đã ghi đơn này với mã giao dịch chuyển khoản khác. Tải lại trang, xem đơn vừa ghi trong Hóa đơn.', 409);
      return { sale: old, duplicate: true };
    }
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
    const prices = await pricesAt(tx, found.map((i) => i.id), { branchId: p.branchId, at: p.now, bookId: p.dto.priceBookId });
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
    // W40 (Gemini vòng 8): bán theo bảng giá riêng thì mức giảm tính so với giá bán lẻ thường (giá bảng thấp hơn + giảm dòng cộng dồn),
    // không chỉ phần giảm trên giá bảng — chọn bảng giá thấp rồi giảm thêm dưới ngưỡng không lách được duyệt.
    const base = p.dto.priceBookId ? await pricesAt(tx, found.map((i) => i.id), { branchId: p.branchId, at: p.now }) : null;
    const offOf = (l: (typeof priced.lines)[number]) => {
      const b = base?.get(byCode.get(l.productCode)!.id);
      const full = b ? Decimal.max(b.mul(l.qty).toDecimalPlaces(0, Decimal.ROUND_HALF_UP), l.gross) : l.gross;
      return { full, off: full.minus(l.amount) };
    };
    const over = priced.lines
      .map((l) => ({ ...l, ...offOf(l) }))
      .filter((l) => l.needsApproval || (!l.full.isZero() && l.off.mul(100).div(l.full).gt(CASH_THRESHOLDS.discountPct)))
      .map((l) => ({ ...l, discount: l.off }));

    const stock: StockLine[] = [];
    const costs: Decimal[] = [];
    await lockStocks(tx, wh.id, priced.lines.map((l) => l.productCode));
    // W27 (anh dặn): bán đồ được cả hàng trong Kho quà tặng: kho chọn (Kho phụ tùng) không đủ mà Kho quà tặng đủ thì xuất từ Kho quà tặng.
    const giftWh = wh.kind === 'main' ? await branchWarehouse(tx, p.branchId, 'gift') : null;
    if (giftWh) await lockStocks(tx, giftWh, priced.lines.map((l) => l.productCode));
    // W43 (Gemini H2): cùng một mã trên nhiều dòng → xuất MỘT lần theo tổng số (trước đây mỗi dòng đọc tồn riêng:
    // tồn 1 mà hai dòng mỗi dòng 1 vẫn qua, kho âm), rồi chia giá vốn về từng dòng.
    const linesOf = new Map<string, number[]>();
    priced.lines.forEach((l, i) => linesOf.set(l.productCode, [...(linesOf.get(l.productCode) ?? []), i]));
    const lineCost = new Map<number, Decimal>();
    for (const [code, idx] of linesOf) {
      const qtys = idx.map((i) => priced.lines[i]!.qty);
      const total = qtys.reduce((a, q) => a.plus(q), new Decimal(0));
      const from = giftWh && (await qtyIn(tx, wh.id, code)).lt(total) && (await qtyIn(tx, giftWh, code)).gte(total) ? giftWh : wh.id;
      const r = await issueLines(tx, from, code, total);
      stock.push(...r.lines);
      const parts = idx.length === 1 ? [r.value] : splitValue(r.value, qtys);
      idx.forEach((i, k) => lineCost.set(i, parts[k]!));
    }
    priced.lines.forEach((_, i) => costs.push(lineCost.get(i)!));

    const paid = p.dto.payments.reduce((s, x) => s.plus(money(x.amount)), new Decimal(0));
    if (paid.gt(priced.total)) throw new DomainError('PAID_TOO_MUCH', `Thu ${paid.toFixed(0)}đ nhiều hơn tiền hàng ${priced.total.toFixed(0)}đ. Tiền thối không ghi vào phiếu.`);
    const debt = priced.total.minus(paid);
    if (debt.gt(0) && !p.dto.customerId) throw new DomainError('DEBT_NEEDS_CUSTOMER', 'Khách nợ phải chọn khách hàng.');
    // Giảm giá quá ngưỡng hoặc cho khách nợ: quản lý duyệt (chống thu tiền thật rồi ghi giảm giá / ghi nợ để lấy tiền).
    // Kiểm tra 14/12 (QA lỗi 4): cho nợ thì khóa nợ của khách TRƯỚC khi đọc nợ cũ (cùng khóa với thu nợ / trả hàng): hai đơn nợ cùng khách
    // ghi cùng lúc ở hai quầy không cùng đọc "nợ cũ 0đ" rồi mỗi đơn đều dưới ngưỡng chủ đại lý.
    if (debt.gt(0) && p.dto.customerId) await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'debt:' + p.dto.customerId}))`);
    if (over.length || debt.gt(0)) {
      const overDiscount = over.reduce((s, l) => s.plus(l.discount), new Decimal(0));
      const [cu] = p.dto.customerId ? await tx.select({ name: customers.name, phone: customers.phone }).from(customers).where(eq(customers.id, p.dto.customerId)) : [];
      const who = cu ? `, khách «${cu.name}»${cu.phone ? ` (…${cu.phone.slice(-3)})` : ''}` : '';
      const why = [over.length ? `giảm ${overDiscount.toFixed(0)}đ (${over.map((l) => l.productCode).join(', ')})` : '', debt.gt(0) ? `khách nợ ${debt.toFixed(0)}đ` : ''].filter(Boolean).join(', ');
      await requireApproval(tx, {
        branchId: p.branchId,
        userId: p.userId,
        canApprove: p.canApprove,
        approvalId: p.dto.approvalId,
        kind: 'pos_sale',
        amount: overDiscount.plus(debt),
        // Kiểm tra 13/12 (vòng 7, lỗi 4): cho nợ thì cấp duyệt xét theo TỔNG NỢ của khách sau đơn này (nợ cũ cộng nợ mới):
        // nhiều đơn nợ nhỏ cho cùng một khách không né được ngưỡng chủ đại lý.
        levelAmount: overDiscount.plus(debt).plus(debt.gt(0) && p.dto.customerId ? Decimal.max(0, await customerDebt(tx, p.dto.customerId)) : 0),
        summary: `Bán quầy ${priced.total.toFixed(0)}đ${who}: ${why}`,
        code: over.length ? 'DISCOUNT_NEEDS_APPROVAL' : 'DEBT_NEEDS_APPROVAL',
        message: over.length ? `Giảm giá quá ${CASH_THRESHOLDS.discountPct.toString()}% (${over.map((l) => l.productCode).join(', ')}): cần quản lý.` : `Khách nợ ${debt.toFixed(0)}đ: cần quản lý duyệt.`,
        now: p.now,
      });
    }

    const totalCost = costs.reduce((s, c) => s.plus(c), new Decimal(0));
    const net = priced.lines.reduce((s, l) => s.plus(l.net), new Decimal(0));
    const vat = priced.lines.reduce((s, l) => s.plus(l.vat), new Decimal(0));
    const moneyLines: MoneyLine[] = [];
    for (const x of tillRows(p.dto.payments)) if (money(x.amount).gt(0)) moneyLines.push({ account: x.method, amount: money(x.amount), memo: 'Bán quầy' });
    moneyLines.push(...(await depositLines(tx, { customerId: p.dto.customerId, rows: p.dto.payments, memo: 'Bán quầy: trừ tiền cọc' })));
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
      rows: tillRows(p.dto.payments).map((x) => ({ direction: 'in', method: x.method, amount: money(x.amount), source: 'pos', refId: p.id, customerId: p.dto.customerId ?? null, bankRef: x.ref, bankAccountId: x.bankAccountId })),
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
        sellerId: await sellerOf(tx, p.branchId, p.userId, p.dto.sellerId),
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
        unit: conv[i]!.unit?.unit ?? null,
        unitQty: conv[i]!.unit?.qty ?? null,
      })),
    );
    if (over.length) await audit(tx, { actor: p.actor, action: 'discount_over_limit', entity: 'retail_sales', entityId: p.id, after: { codes: over.map((l) => l.productCode) } });
    return { sale: sale!, duplicate: false, docNo: doc.doc.docNo };
  });
}

/** Hủy đơn bán quầy: chứng từ đảo (hàng về kho theo giá vốn cũ), tiền trả lại khách ghi ra ca của người hủy. */
export async function cancelSale(db: Db, engine: PostingEngine, p: { saleId: string; key: string; branchId: string; reason: string; refundBankRef?: string; userId: string; actor: string }) {
  return db.transaction(async (tx) => {
    const [s] = await tx.select().from(retailSales).where(eq(retailSales.id, p.saleId)).for('update');
    if (!s || s.branchId !== p.branchId) throw new DomainError('SALE_NOT_FOUND', 'Không tìm thấy đơn bán.', 404);
    if (s.status === 'cancelled') {
      // W22: bấm lại sau khi mạng rớt (cùng khóa) → trả kết quả cũ.
      const [doc] = await tx.select({ docNo: documents.docNo, reversesId: documents.reversesId }).from(documents).where(eq(documents.id, p.key));
      // QA 14/12 vòng 5 (lỗi 7): chỉ coi là "đã hủy" khi khóa đúng là chứng từ đảo của đơn này, hoặc cùng người hủy cùng lý do.
      // Trước: khóa của chứng từ khác, hay người khác đã hủy với lý do giống (VD "khách đổi ý") cũng trả "đã hủy, đã hoàn tiền".
      if (doc && doc.reversesId !== s.docId) throw new DomainError('IDEMPOTENCY_CONFLICT', 'Khóa gửi trùng đã dùng cho chứng từ khác', 409);
      const [mine] = doc ? [] : await tx.select({ id: documents.id }).from(documents).where(and(eq(documents.reversesId, s.docId!), eq(documents.createdBy, p.userId)));
      // QA 14/12 vòng 7 (lỗi 3): hoàn chuyển khoản mà đã sửa mã giao dịch hoàn → báo (sổ giữ mã gõ nhầm, sao kê không khớp).
      if (doc && p.refundBankRef?.trim()) {
        const refs = await tx.select({ bankRef: payments.bankRef }).from(payments).where(and(eq(payments.docId, p.key), eq(payments.source, 'refund')));
        if (refs.some((x) => x.bankRef && refKey(x.bankRef) !== refKey(p.refundBankRef!)))
          throw new DomainError('IDEMPOTENCY_CONFLICT', `Đơn đã hủy, tiền hoàn ghi với mã ${refs[0]!.bankRef}. Mã sai thì sửa ở Sổ quỹ.`, 409);
      }
      if (doc || (s.cancelReason === p.reason && mine)) return { docNo: doc?.docNo ?? null, duplicate: true };
      throw new DomainError('SALE_CANCELLED', 'Đơn đã hủy.');
    }
    if (s.invoiceNo) throw new DomainError('SALE_INVOICED', `Đơn đã xuất hóa đơn ${s.invoiceNo}: hủy hóa đơn trước.`);
    const lines = await tx.select().from(retailSaleLines).where(eq(retailSaleLines.saleId, s.id));
    if (lines.some((l) => new Decimal(l.returnedQty).gt(0))) throw new DomainError('SALE_HAS_RETURNS', 'Đơn đã có hàng trả lại: làm "Trả lại hàng" cho phần còn lại thay vì hủy cả đơn.');
    const orig = await tx.select().from(payments).where(and(eq(payments.docId, s.docId!), eq(payments.direction, 'in')));
    // W40 (kiểm toán Gemini vòng 1): khoản thu đã "sửa hình thức" (phiếu SK, VD tiền mặt → chuyển khoản) thì tiền thật đi theo
    // hình thức MỚI. Trước đây hủy đơn hoàn theo hình thức cũ (chi tiền mặt khỏi két dù tiền nằm ở ngân hàng). Nay: hoàn theo
    // dòng thay thế và đảo luôn phiếu SK (sổ quỹ / ngân hàng về đúng), như hủy đơn xe (W22).
    const fixes = orig.length
      ? await tx.select().from(payments).where(and(eq(payments.source, 'method_fix'), inArray(payments.refId, orig.map((x) => x.id))))
      : [];
    const paid = orig.map((x) => fixes.find((f) => f.refId === x.id && f.direction === x.direction) ?? x);
    // Kiểm tra 13/12 (vòng 1, lỗi 2): hủy đơn = trả lại toàn bộ tiền đã thu, như khách trả hàng → quá ngưỡng quản lý thì chủ đại lý hủy.
    const refundSum = paid.reduce((a, x) => a.plus(x.amount), new Decimal(0));
    // Kiểm tra 13/12 (vòng 6, lỗi 4): xét theo giá trị đơn (đơn ghi nợ / trả bằng tiền cọc chưa thu đồng nào vẫn là xóa nợ + ghi hàng về kho).
    await assertApproveLevel(tx, { userId: p.userId, branchId: p.branchId, kind: 'pos_return', amount: Decimal.max(refundSum, new Decimal(s.total)) });
    const rev = await engine.cancel({ id: p.key, docId: s.docId!, reason: p.reason, by: p.userId }, tx);
    for (const docId of new Set(fixes.map((f) => f.docId!).filter(Boolean))) await engine.cancel({ id: randomUUID(), docId, reason: `Hủy đơn ${rev.doc.docNo}: ${p.reason}`, by: p.userId }, tx);
    // W40 (Gemini vòng 7): đơn ghi nợ mà khách đã trả nợ sau đó → đảo xong nợ khách âm. Chuyển phần đó thành tiền cọc của khách
    // (trừ đơn sau / trả lại khách bằng phiếu hoàn cọc), như mở lại lệnh xưởng.
    if (s.customerId) {
      const [owed] = await tx.select({ s: sql<string>`coalesce(sum(${moneyLedger.amount}), 0)` }).from(moneyLedger).where(and(eq(moneyLedger.docId, s.docId!), eq(moneyLedger.account, 'ar_customer')));
      const [bal] = await tx.select({ s: sql<string>`coalesce(sum(${moneyLedger.amount}), 0)` }).from(moneyLedger).where(and(eq(moneyLedger.account, 'ar_customer'), eq(moneyLedger.partner, s.customerId)));
      const credit = Decimal.max(0, Decimal.min(new Decimal(owed!.s), new Decimal(bal!.s).neg()));
      if (credit.gt(0))
        await engine.post(
          {
            id: randomUUID(),
            docType: 'GC',
            branchId: p.branchId,
            createdBy: p.userId,
            stock: [],
            money: [
              { account: 'ar_customer', partner: s.customerId, amount: credit, memo: `Hủy đơn ${rev.doc.docNo}: tiền khách đã trả nợ` },
              { account: 'customer_deposit', partner: s.customerId, amount: credit.neg(), memo: `Hủy đơn ${rev.doc.docNo}: giữ làm tiền cọc` },
            ],
            payload: { saleId: s.id, reversalId: rev.doc.id },
          },
          tx,
        );
    }
    // W22: khoản chuyển khoản đã khớp sao kê (tiền đã về thật) → hoàn là một lần chuyển khoản mới, cần mã giao dịch chuyển trả.
    const settled = paid.filter((x) => x.method === 'bank' && x.reconciledAt);
    if (settled.length && (p.refundBankRef ?? '').trim().length < 6)
      throw new DomainError('REFUND_BANK_REF_REQUIRED', `Tiền chuyển khoản của đơn đã khớp sao kê: chuyển trả khách xong, ghi mã giao dịch chuyển trả rồi hủy.`);
    const refunds: PaymentIn[] = paid.map((x) => ({
      direction: 'out',
      method: x.method,
      amount: new Decimal(x.amount),
      source: x.method === 'bank' && x.reconciledAt ? 'refund' : 'cancel',
      refId: s.id,
      customerId: s.customerId,
      note: p.reason,
      bankRef: x.method === 'bank' && x.reconciledAt ? p.refundBankRef!.trim() : x.bankRef,
      // W43 (Gemini H6): hoàn đúng tài khoản ngân hàng đã nhận (trước đây về tài khoản mặc định → hai tài khoản lệch).
      bankAccountId: x.bankAccountId,
    }));
    await recordPayments(tx, { branchId: p.branchId, userId: p.userId, docId: rev.doc.id, rows: refunds });
    await tx.update(retailSales).set({ status: 'cancelled', cancelReason: p.reason }).where(eq(retailSales.id, s.id));
    await audit(tx, { actor: p.actor, action: 'cancel', entity: 'retail_sales', entityId: s.id, before: snapshot(s), after: { status: 'cancelled', reason: p.reason, reversal: rev.doc.docNo } });
    return { docNo: rev.doc.docNo, duplicate: false };
  });
}

/**
 * Khách trả lại một phần đơn quầy (phiếu TH): hàng về kho theo giá vốn lúc bán, giảm doanh thu và thuế theo tỷ lệ,
 * trừ vào nợ của khách trước (nếu đơn có nợ), phần còn lại trả tiền ra ca người làm. Nhân viên cần quản lý duyệt.
 */
export async function returnSale(
  db: Db,
  engine: PostingEngine,
  p: { key: string; saleId: string; branchId: string; userId: string; actor: string; canApprove: boolean; dto: { lines: { productCode: string; qty: string }[]; method: 'cash' | 'bank' | 'deposit'; bankRef?: string; bankAccountId?: string; reason: string; approvalId?: string }; now: Date },
) {
  // eslint-disable-next-line complexity -- nợ kỹ thuật W51 (docs/no-ky-thuat.md)
  return db.transaction(async (tx) => {
    const old = await tx.query.documents.findFirst({ where: (d, { eq: e }) => e(d.id, p.key) });
    // Kiểm tra 13/12 (vòng 7, lỗi 9): khóa trùng chỉ trả kết quả cũ khi đúng là phiếu trả hàng của chính đơn này.
    if (old && (old.branchId !== p.branchId || old.docType !== 'TH' || (old.payload as { saleId?: string } | null)?.saleId !== p.saleId)) throw new DomainError('IDEMPOTENCY_CONFLICT', 'Khóa gửi trùng đã dùng cho chứng từ khác', 409);
    if (old) {
      // QA 14/12 vòng 2 (lỗi 6): bấm lại sau rớt mạng mà đã sửa số lượng trả / cách hoàn → báo (trước trả "đã ghi" như thể theo số mới).
      const back = await tx.select({ c: stockLedger.productCode, q: stockLedger.qty }).from(stockLedger).where(and(eq(stockLedger.docId, old.id), sql`${stockLedger.qty} > 0`));
      const sig = (xs: { c: string; q: string | Decimal }[]) => {
        const m = new Map<string, Decimal>();
        for (const x of xs) m.set(x.c, (m.get(x.c) ?? new Decimal(0)).plus(x.q));
        return [...m].map(([c, q]) => `${c}:${q.toString()}`).sort().join('|');
      };
      const outs = await tx.select({ method: payments.method, bankRef: payments.bankRef, bankAccountId: payments.bankAccountId }).from(payments).where(and(eq(payments.docId, old.id), eq(payments.direction, 'out')));
      const sameMethod = p.dto.method === 'deposit' ? outs.length === 0 : outs.every((x) => x.method === p.dto.method);
      if (sig(back) !== sig(p.dto.lines.map((l) => ({ c: l.productCode, q: l.qty }))) || !sameMethod)
        throw new DomainError('IDEMPOTENCY_CONFLICT', `Lần bấm trước đã ghi phiếu trả hàng ${old.docNo} với số lượng / cách hoàn khác. Tải lại đơn để xem số đã trả.`, 409);
      // QA 14/12 vòng 7 (lỗi 2): hoàn chuyển khoản mà đã sửa mã giao dịch / tài khoản chuyển trả → báo (sổ giữ mã cũ, sao kê không khớp).
      if (p.dto.method === 'bank' && outs.some((x) => (p.dto.bankRef && x.bankRef && refKey(x.bankRef) !== refKey(p.dto.bankRef)) || (p.dto.bankAccountId && x.bankAccountId && x.bankAccountId !== p.dto.bankAccountId)))
        throw new DomainError('IDEMPOTENCY_CONFLICT', `Lần bấm trước đã ghi phiếu trả hàng ${old.docNo} với mã giao dịch / tài khoản khác. Tải lại đơn để xem.`, 409);
      return { docNo: old.docNo, duplicate: true };
    }
    const [s] = await tx.select().from(retailSales).where(eq(retailSales.id, p.saleId)).for('update');
    if (!s || s.branchId !== p.branchId) throw new DomainError('SALE_NOT_FOUND', 'Không tìm thấy đơn bán.', 404);
    if (s.status === 'cancelled') throw new DomainError('SALE_CANCELLED', 'Đơn đã hủy.');
    const lines = await tx.select().from(retailSaleLines).where(eq(retailSaleLines.saleId, s.id)).orderBy(asc(retailSaleLines.productCode));
    const companyId = await companyOfBranch(tx, p.branchId);
    const kinds = new Map((await tx.select({ c: items.productCode, k: items.kind }).from(items).where(and(eq(items.companyId, companyId), inArray(items.productCode, [...new Set(lines.map((l) => l.productCode))])))).map((x) => [x.c, x.k]));
    const stock: StockLine[] = [];
    // W40 (kiểm toán Gemini vòng 2): hàng lúc bán lấy từ kho quà tặng (kho chính hết) thì trả về kho quà tặng, không dồn về kho chính.
    const issuedFrom = new Map(
      (await tx.select({ c: stockLedger.productCode, w: stockLedger.warehouseId }).from(stockLedger).where(and(eq(stockLedger.docId, s.docId!), lt(stockLedger.qty, '0')))).map((x) => [x.c, x.w]),
    );
    const updates: { id: string; returned: Decimal }[] = [];
    let refund = new Decimal(0);
    let net = new Decimal(0);
    let vat = new Decimal(0);
    let cost = new Decimal(0);
    for (const want of p.dto.lines) {
      let left = new Decimal(want.qty);
      if (left.lte(0)) throw new DomainError('VALIDATION_FAILED', 'Số lượng trả phải lớn hơn 0.');
      // Cùng mã ở nhiều dòng giá khác nhau: trả theo dòng giá thấp nhất trước (W10b), không hoàn theo dòng giá cao.
      const same = lines.filter((x) => x.productCode === want.productCode).sort((a, b) => new Decimal(a.amount).div(a.qty).cmp(new Decimal(b.amount).div(b.qty)));
      for (const l of same) {
        const done = updates.find((u) => u.id === l.id)?.returned ?? new Decimal(l.returnedQty);
        const can = new Decimal(l.qty).minus(done);
        if (can.lte(0) || left.lte(0)) continue;
        const q = Decimal.min(can, left);
        // W40 (Gemini vòng 17): làm tròn theo số đã trả cộng dồn (không làm tròn riêng từng lần) — trả hết dòng qua nhiều lần
        // thì tổng tiền hoàn / giá vốn đúng bằng dòng gốc (3 cái 100đ trả từng cái: 33 + 34 + 33, không phải 33 × 3 = 99).
        const upTo = (v: string, n: Decimal) => new Decimal(v).mul(n).div(l.qty).toDecimalPlaces(0, Decimal.ROUND_HALF_UP);
        const part = (v: string) => upTo(v, done.plus(q)).minus(upTo(v, done));
        const amt = part(l.amount);
        const c = part(l.cost);
        const sv = splitVat(amt, l.vatRate);
        refund = refund.plus(amt);
        net = net.plus(sv.net);
        vat = vat.plus(sv.vat);
        cost = cost.plus(c);
        stock.push({ warehouseId: issuedFrom.get(l.productCode) ?? s.warehouseId, itemKind: (kinds.get(l.productCode) ?? 'part') as StockLine['itemKind'], productCode: l.productCode, qty: q, value: c });
        const u = updates.find((x) => x.id === l.id);
        if (u) u.returned = done.plus(q);
        else updates.push({ id: l.id, returned: done.plus(q) });
        left = left.minus(q);
      }
      if (left.gt(0)) throw new DomainError('RETURN_TOO_MUCH', `Mã ${want.productCode}: trả nhiều hơn số đã bán (còn trả được ít hơn ${want.qty}).`);
    }
    const bankRef = p.dto.bankRef?.trim() || null;
    await requireApproval(tx, {
      branchId: p.branchId,
      userId: p.userId,
      canApprove: p.canApprove,
      approvalId: p.dto.approvalId,
      kind: 'pos_return',
      amount: refund,
      // Kiểm tra 13/12 (vòng 7, lỗi 3): cấp duyệt xét theo tổng tiền hàng đã trả lại của CẢ ĐƠN (các lần trước cộng lần này):
      // trả 3 lần mỗi lần dưới 2 triệu trên cùng một đơn không né được ngưỡng chủ đại lý.
      levelAmount: lines.reduce((a, l) => a.plus(new Decimal(l.qty).isZero() ? 0 : new Decimal(l.amount).mul(l.returnedQty).div(l.qty)), new Decimal(0)).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).plus(refund),
      // W40: đơn đã xuất hóa đơn điện tử thì người duyệt thấy ngay (trả hàng cần hóa đơn điều chỉnh / trả lại).
      summary: `Khách trả lại hàng đơn quầy${s.invoiceNo ? ` (đã xuất hóa đơn ${s.invoiceNo})` : ''}, hoàn ${refund.toFixed(0)}đ: ${p.dto.reason}`,
      code: 'RETURN_NEEDS_APPROVAL',
      message: 'Trả lại hàng cần quản lý duyệt.',
      now: p.now,
    });
    // Đơn có nợ: trừ nợ khách trước, còn lại mới trả tiền. W22: khóa nợ của khách (thu nợ cùng lúc chờ nhau).
    if (s.customerId) await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'debt:' + s.customerId}))`);
    const owed = s.customerId && new Decimal(s.debt).gt(0) ? Decimal.max(0, await customerDebt(tx, s.customerId)) : new Decimal(0);
    const offDebt = Decimal.min(owed, new Decimal(s.debt), refund);
    const cashBack = refund.minus(offDebt);
    if (cashBack.gt(0) && p.dto.method === 'bank' && !bankRef) throw new DomainError('BANK_REF_REQUIRED', 'Trả bằng chuyển khoản phải ghi mã giao dịch.');
    // W40 (kiểm toán Gemini vòng 2): hoàn tiền mặt không quá số tiền mặt đơn này thực thu (trừ phần đã hoàn tiền mặt trước, tính cả
    // dòng sửa hình thức). Đơn trả bằng chuyển khoản / tiền cọc mà hoàn tiền mặt = rút tiền két.
    if (cashBack.gt(0) && p.dto.method === 'cash') {
      const [c] = await tx
        .select({ s: sql<string>`coalesce(sum(case when ${payments.direction} = 'in' then ${payments.amount} else -${payments.amount} end), 0)` })
        .from(payments)
        .where(
          and(
            eq(payments.method, 'cash'),
            or(
              eq(payments.docId, s.docId!),
              and(eq(payments.refId, s.id), eq(payments.source, 'refund')),
              and(eq(payments.source, 'method_fix'), sql`${payments.refId} in (select x.id from payments x where x.doc_id = ${s.docId})`),
            ),
          ),
        );
      const cashPaid = Decimal.max(0, new Decimal(c!.s));
      if (cashBack.gt(cashPaid))
        throw new DomainError('RETURN_CASH_TOO_MUCH', `Đơn chỉ còn ${cashPaid.toFixed(0)}đ thu bằng tiền mặt: hoàn ${cashBack.toFixed(0)}đ thì phần vượt trả bằng chuyển khoản hoặc giữ làm tiền cọc.`);
    }
    const money_: MoneyLine[] = [];
    if (net.gt(0)) money_.push({ account: 'revenue_retail', amount: net, memo: 'Khách trả lại hàng' });
    if (vat.gt(0)) money_.push({ account: 'vat_output', amount: vat, memo: 'Khách trả lại hàng' });
    if (offDebt.gt(0)) money_.push({ account: 'ar_customer', partner: s.customerId!, amount: offDebt.neg(), memo: 'Trả hàng trừ nợ' });
    // Trả về tiền cọc của khách (W10b): không chi tiền ra khỏi két; khách dùng cho lần mua sau.
    if (p.dto.method === 'deposit' && cashBack.gt(0) && !s.customerId) throw new DomainError('DEPOSIT_NO_CUSTOMER', 'Đơn không có khách: không trả về tiền cọc được, chọn tiền mặt hoặc chuyển khoản.');
    if (cashBack.gt(0) && p.dto.method === 'deposit') money_.push({ account: 'customer_deposit', partner: s.customerId!, amount: cashBack.neg(), memo: 'Trả hàng: giữ làm tiền cọc' });
    else if (cashBack.gt(0)) money_.push({ account: p.dto.method, amount: cashBack.neg(), memo: 'Trả tiền khách trả hàng' });
    if (cost.gt(0)) {
      money_.push({ account: 'inventory', amount: cost, memo: 'Hàng trả lại về kho' });
      money_.push({ account: 'cogs', amount: cost.neg(), memo: 'Hàng trả lại về kho' });
    }
    const doc = await engine.post({ id: p.key, docType: 'TH', branchId: p.branchId, createdBy: p.userId, stock, money: money_, payload: { saleId: s.id, reason: p.dto.reason } }, tx);
    // Kiểm tra 14/12 (QA lỗi 2): chuyển trả từ tài khoản đã nhận tiền của đơn (trước: luôn ghi vào tài khoản mặc định → số dư từng tài khoản lệch).
    let refundAccount = p.dto.bankAccountId;
    if (p.dto.method === 'bank' && !refundAccount) {
      const [got] = await tx
        .select({ a: payments.bankAccountId })
        .from(payments)
        .where(and(eq(payments.method, 'bank'), eq(payments.direction, 'in'), or(eq(payments.docId, s.docId!), and(eq(payments.source, 'method_fix'), sql`${payments.refId} in (select x.id from payments x where x.doc_id = ${s.docId})`))))
        .orderBy(desc(payments.createdAt))
        .limit(1);
      refundAccount = got?.a ?? undefined;
    }
    if (p.dto.method !== 'deposit') await recordPayments(tx, { branchId: p.branchId, userId: p.userId, docId: doc.doc.id, rows: [{ direction: 'out', method: p.dto.method, amount: cashBack, source: 'refund', refId: s.id, customerId: s.customerId, note: p.dto.reason, bankRef, ...(p.dto.method === 'bank' && refundAccount ? { bankAccountId: refundAccount } : {}) }] });
    for (const u of updates) await tx.update(retailSaleLines).set({ returnedQty: u.returned.toString() }).where(eq(retailSaleLines.id, u.id));
    // Kiểm tra 13/12 (vòng 3, lỗi 6): phần trả hàng đã trừ nợ thì nợ ghi trên đơn giảm theo (trước đây đơn vẫn hiện còn nợ đủ).
    if (offDebt.gt(0)) await tx.update(retailSales).set({ debt: new Decimal(s.debt).minus(offDebt).toFixed(0) }).where(eq(retailSales.id, s.id));
    // W40 (kiểm toán Gemini vòng 1): hủy đơn đã xuất hóa đơn bị chặn, nhưng trả hàng thì không → kế toán phải lập hóa đơn điều chỉnh;
    // trước đây sổ giảm doanh thu, thuế mà không ai được báo.
    if (s.invoiceNo)
      await tx
        .insert(alerts)
        .values({ branchId: p.branchId, code: 'RETURN_ON_INVOICED_SALE', refId: doc.doc.id, message: `${p.actor} trả hàng ${doc.doc.docNo} (hoàn ${refund.toFixed(0)}đ) của đơn đã xuất hóa đơn ${s.invoiceNo}: kế toán lập hóa đơn điều chỉnh / trả lại.` })
        .onConflictDoNothing();
    await audit(tx, { actor: p.actor, action: 'return', entity: 'retail_sales', entityId: s.id, after: { docNo: doc.doc.docNo, refund: refund.toFixed(0), offDebt: offDebt.toFixed(0), lines: p.dto.lines, reason: p.dto.reason } });
    return { docNo: doc.doc.docNo, refund: refund.toFixed(0), offDebt: offDebt.toFixed(0), cashBack: cashBack.toFixed(0), duplicate: false };
  });
}

/** Ghi số hóa đơn điện tử (xuất ở nơi khác tới khi chốt Q3). `null` = gỡ số (hóa đơn đã hủy bên nơi xuất), chỉ quản lý. */
export async function setInvoice(db: Db, p: { saleId: string; branchId: string; invoiceNo: string | null; canManage: boolean; actor: string }) {
  return db.transaction(async (tx) => {
    const [s] = await tx.select().from(retailSales).where(eq(retailSales.id, p.saleId)).for('update'); // W40 vòng 9: khóa đơn, 2 người ghi cùng lúc
    if (!s || s.branchId !== p.branchId) throw new DomainError('SALE_NOT_FOUND', 'Không tìm thấy đơn bán.', 404);
    if (s.status === 'cancelled') throw new DomainError('SALE_CANCELLED', 'Đơn đã hủy.');
    if (s.invoiceNo && s.invoiceNo !== p.invoiceNo && !p.canManage) throw new DomainError('INVOICE_LOCKED', `Đơn đã ghi hóa đơn ${s.invoiceNo}: chỉ quản lý sửa hoặc gỡ được.`, 403);
    // W40 (Gemini vòng 8): một số hóa đơn không gắn cho đơn của khách khác (gắn một số cho nhiều đơn để tắt nhắc "chưa xuất hóa đơn").
    // Cùng một khách gộp nhiều đơn vào một hóa đơn thì vẫn được.
    if (p.invoiceNo?.trim()) {
      const no = p.invoiceNo.trim();
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'invoice:' + p.branchId + ':' + no.toUpperCase()}))`);
      const [other] = await tx
        .select({ id: retailSales.id, customerId: retailSales.customerId })
        .from(retailSales)
        .where(and(eq(retailSales.branchId, p.branchId), sql`upper(${retailSales.invoiceNo}) = ${no.toUpperCase()}`, sql`${retailSales.status} <> 'cancelled'`, sql`${retailSales.id} <> ${s.id}`))
        .limit(1);
      if (other && (!s.customerId || other.customerId !== s.customerId)) throw new DomainError('INVOICE_NO_USED', `Số hóa đơn ${no} đã ghi cho đơn khác. Mỗi khách một hóa đơn: kiểm lại số.`, 409);
    }
    const [r] = await tx.update(retailSales).set({ invoiceNo: p.invoiceNo, invoiceRequested: true }).where(eq(retailSales.id, s.id)).returning();
    await audit(tx, { actor: p.actor, action: 'invoice', entity: 'retail_sales', entityId: s.id, before: { invoiceNo: s.invoiceNo }, after: { invoiceNo: p.invoiceNo } });
    return r!;
  });
}

/** Đơn bán quầy trong ngày (giờ VN), kèm dòng; `invoicePending` = khách lấy hóa đơn mà chưa có số. */
export async function salesOfDay(db: Db, branchId: string, day: string, mineOnly?: string) {
  const [y, m, d] = day.split('-').map(Number);
  const from = vnToUtc(y!, m!, d!);
  const to = new Date(from.getTime() + 86_400_000);
  const sales = await db.select().from(retailSales).where(and(eq(retailSales.branchId, branchId), gte(retailSales.createdAt, from), lt(retailSales.createdAt, to), mineOnly ? or(eq(retailSales.createdBy, mineOnly), eq(retailSales.sellerId, mineOnly)) : undefined)).orderBy(asc(retailSales.createdAt));
  const lines = sales.length ? await db.select().from(retailSaleLines).where(inArray(retailSaleLines.saleId, sales.map((s) => s.id))) : [];
  return sales.map((s) => ({ ...s, invoicePending: s.status === 'posted' && s.invoiceRequested && !s.invoiceNo, lines: lines.filter((l) => l.saleId === s.id) }));
}

/** W27: một hóa đơn bán đồ (màn Hóa đơn bấm vào xem): dòng hàng, tiền thu. */
export async function saleDetail(db: Db, branchId: string, id: string, mineOnly?: string) {
  const [s] = await db.select().from(retailSales).where(and(eq(retailSales.id, id), eq(retailSales.branchId, branchId)));
  if (!s || (mineOnly && s.createdBy !== mineOnly && s.sellerId !== mineOnly)) throw new DomainError('SALE_NOT_FOUND', 'Không tìm thấy hóa đơn.', 404);
  const lines = await db.select().from(retailSaleLines).where(eq(retailSaleLines.saleId, id));
  const pays = await db.select({ method: payments.method, direction: payments.direction, amount: payments.amount, bankRef: payments.bankRef, createdAt: payments.createdAt }).from(payments).where(eq(payments.refId, id));
  return { ...s, lines, payments: pays };
}

export const newKey = () => randomUUID();
