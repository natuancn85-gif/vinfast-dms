/**
 * T10 / QT-06 — xưởng W1: tiếp nhận, lệnh, báo giá, xuất/trả phụ tùng theo lệnh (chặn ngoài lệnh), KTV bấm giờ,
 * đóng lệnh thu tiền vào ca, bảng chép sang DMS (2 lần ngồi). Số LSC DMS tự gắn khi file về (`lsc.matcher.ts`).
 * Chứng từ: XL (Nợ phụ tùng ở lệnh / Có hàng tồn), TL (ngược lại), DV (thu tiền, doanh thu xưởng, giá vốn theo Phân loại TT).
 */
import { createHash, randomUUID } from 'node:crypto';
import { and, asc, desc, eq, getTableColumns, inArray, like, notInArray, sql } from 'drizzle-orm';
import { customers, dmsWorkOrders, documents, items, moneyLedger, repairOrderLines, repairOrders, roPartMoves, roTechLogs, serviceTemplates, vehicleSales, wtyBookings, wtyDecisions, wtyParts, type Db, type Tx } from '@vin/db';
import { Decimal, dmsLabel, formatDate, money, PAY_TYPE_LABEL, type DmsFieldKey, type PayType } from '@vin/shared';
import { DomainError } from '../../../common/domain-error.js';
import { syncAlerts } from '../../alerts/index.js';
import { assertSamePaySums, CASH_THRESHOLDS, companyOfBranch, customerCard, customerDebt, depositLines, priceSale, recordPayments, tillRows } from '../../cash/index.js';
import { pricesAt } from '../../catalog/index.js';
import { issueLines, lockStocks, warehouseOf } from '../../inventory/index.js';
import type { MoneyLine, PostingEngine, StockLine } from '../../ledger/index.js';
import { assertApproveLevel, requireApproval } from '../../approvals/index.js';
import { audit, snapshot } from '../../platform/index.js';
import { checkWarrantyLines, missingScrap, syncWarrantyAlerts, vehicleWarranty } from './warranty.service.js';
import { allocateIssue, allocateReturn, partsMismatch, WORKSHOP_ALERTS, WORKSHOP_THRESHOLDS, workshopAlerts, type PartLine } from './workshop-rules.js';

type Q = Db | Tx;
type Ro = typeof repairOrders.$inferSelect;
type Line = typeof repairOrderLines.$inferSelect;
type Pay = { method: 'cash' | 'bank' | 'deposit'; amount: string; ref?: string; bankAccountId?: string };

export interface RoLineIn {
  lineType: 'labor' | 'part';
  productCode: string;
  qty: string;
  payType: PayType;
  unitPrice?: string;
  discount?: string;
}

const OPEN = ['draft', 'quoted', 'in_progress', 'done'] as const;
const D = (v: string | null | undefined) => new Decimal(v ?? '0');
const partLine = (l: Line): PartLine => ({ id: l.id, productCode: l.productCode, qty: D(l.qty), qtyIssued: D(l.qtyIssued), qtyReturned: D(l.qtyReturned) });
const netQty = (l: Line) => D(l.qtyIssued).minus(D(l.qtyReturned));

async function lockRo(tx: Tx, branchId: string, id: string): Promise<Ro> {
  const [r] = await tx.select().from(repairOrders).where(eq(repairOrders.id, id)).for('update');
  if (!r || r.branchId !== branchId) throw new DomainError('RO_NOT_FOUND', 'Không tìm thấy lệnh sửa chữa.', 404);
  return r;
}
const linesOf = (q: Q, roId: string) => q.select().from(repairOrderLines).where(eq(repairOrderLines.roId, roId)).orderBy(asc(repairOrderLines.lineNo));

/** Dòng cũ đã có trên lệnh (đã duyệt nếu cần): sửa lệnh mà giữ nguyên dòng đó thì không phải xin duyệt lại. */
type PrevLine = { lineType: string; productCode: string; payType: string; unitPrice: string; discount: string; qty: string };

/**
 * Giá từng dòng: theo bảng giá; giá gõ tay chỉ khi danh mục chưa có giá. Cần quản lý duyệt (Xin duyệt, loại `ro_price`):
 * giảm quá ngưỡng, gõ giá công thấp hơn bảng giá, dòng "nội bộ" (đại lý chịu, khách không trả).
 */
async function priceLines(tx: Tx, p: { branchId: string; userId: string; lines: RoLineIn[]; canApprove: boolean; approvalId?: string; prev?: readonly PrevLine[]; now: Date }) {
  const companyId = await companyOfBranch(tx, p.branchId);
  const codes = [...new Set(p.lines.map((l) => l.productCode))];
  const found = codes.length ? await tx.select().from(items).where(and(eq(items.companyId, companyId), inArray(items.productCode, codes))) : [];
  const byCode = new Map(found.map((i) => [i.productCode, i]));
  const prices = await pricesAt(tx, found.map((i) => i.id), { branchId: p.branchId, at: p.now });
  const rows = p.lines.map((l) => {
    const qty = new Decimal(l.qty);
    if (qty.lte(0)) throw new DomainError('VALIDATION_FAILED', `Mã ${l.productCode}: số lượng phải lớn hơn 0.`);
    const it = byCode.get(l.productCode);
    if (l.lineType === 'part') {
      if (!it) throw new DomainError('ITEM_NOT_FOUND', `Không có mã ${l.productCode} trong danh mục.`, 404);
      if (!['part', 'accessory', 'external', 'battery'].includes(it.kind)) throw new DomainError('RO_ITEM_INVALID', `Mã ${l.productCode} không phải phụ tùng.`);
    } else if (it && it.kind !== 'labor') throw new DomainError('RO_ITEM_INVALID', `Mã ${l.productCode} không phải công việc.`);
    // W12: mã ngừng bán không thêm mới vào lệnh (dòng đã có từ trước vẫn giữ).
    if (it && !it.active && !p.prev?.some((x) => x.productCode === l.productCode)) throw new DomainError('ITEM_INACTIVE', `Mã ${l.productCode} đã ngừng bán.`);
    const listed = it ? prices.get(it.id) : undefined;
    const typed = l.unitPrice !== undefined ? money(l.unitPrice) : undefined;
    // Công việc có giá danh mục mà gõ giá khác: dùng giá gõ nhưng thấp hơn thì phải duyệt. Phụ tùng luôn theo bảng giá.
    // Phụ tùng luôn theo bảng giá, kể cả khi chưa có giá (W10b: không gõ giá phụ tùng trên lệnh; đặt giá ở Danh mục).
    const price = typed && l.lineType === 'labor' ? typed : listed;
    if (!price) throw new DomainError('PRICE_MISSING', l.lineType === 'part' ? `Phụ tùng ${l.productCode} chưa có giá bán: nhờ quản lý đặt giá ở Danh mục.` : `Mã ${l.productCode} chưa có giá: gõ đơn giá.`);
    const underList = listed && price.lt(listed) ? listed.minus(price).mul(qty).toDecimalPlaces(0, Decimal.ROUND_HALF_UP) : new Decimal(0);
    return { l, qty, name: it?.name ?? l.productCode, price, underList, listed, vatRate: it?.vatRate ?? WORKSHOP_THRESHOLDS.defaultVat };
  });
  let priced;
  try {
    priced = priceSale(rows.map((r) => ({ productCode: r.l.productCode, qty: r.qty, listPrice: r.price, discount: money(r.l.discount ?? '0'), vatRate: r.vatRate })));
  } catch (e) {
    if (e instanceof RangeError) throw new DomainError('DISCOUNT_INVALID', e.message);
    throw e;
  }
  const risky: { code: string; why: string; amount: Decimal; err: string }[] = [];
  // W22: dòng cũ chỉ "đã duyệt" cho một dòng mới, và giảm số lượng thì tiền giảm phải giảm theo (không giữ nguyên số tiền giảm).
  const usedPrev = new Set<number>();
  rows.forEach((r, i) => {
    const pl = priced.lines[i]!;
    const j = (p.prev ?? []).findIndex(
      (o, k) =>
        !usedPrev.has(k) &&
        o.lineType === r.l.lineType &&
        o.productCode === r.l.productCode &&
        o.payType === (r.l.payType ?? 'customer') &&
        D(o.unitPrice).eq(r.price) &&
        D(o.qty).gte(r.qty) &&
        D(o.qty).gt(0) &&
        pl.discount.lte(D(o.discount).mul(r.qty).div(D(o.qty))),
    );
    if (j >= 0) {
      usedPrev.add(j);
      return;
    }
    const pay = r.l.payType ?? 'customer';
    if (pay === 'customer' && pl.needsApproval) risky.push({ code: r.l.productCode, why: `giảm ${pl.discount.toFixed(0)}đ`, amount: pl.discount, err: 'DISCOUNT_NEEDS_APPROVAL' });
    if (pay !== 'warranty' && r.underList.gt(0)) risky.push({ code: r.l.productCode, why: `giá gõ ${r.price.toFixed(0)}đ thấp hơn bảng giá`, amount: r.underList, err: 'RO_PRICE_NEEDS_APPROVAL' });
    // Kiểm tra 13/12 (vòng 4, lỗi 2): công việc không có giá niêm yết (mã gõ tự do / chưa đặt giá) thì giá gõ tay phải có quản lý duyệt,
    // không thì gõ mã lạ với giá thấp là lách được kiểm "thấp hơn bảng giá".
    if (pay === 'customer' && r.l.lineType === 'labor' && !r.listed)
      risky.push({ code: r.l.productCode, why: `công việc chưa có giá niêm yết, giá gõ ${r.price.toFixed(0)}đ`, amount: r.price.mul(r.qty).toDecimalPlaces(0, Decimal.ROUND_HALF_UP), err: 'RO_PRICE_NEEDS_APPROVAL' });
    if (pay === 'internal') risky.push({ code: r.l.productCode, why: `nội bộ ${pl.gross.toFixed(0)}đ (khách không trả)`, amount: pl.gross, err: 'RO_INTERNAL_NEEDS_APPROVAL' });
  });
  if (risky.length) {
    const amount = risky.reduce((s, x) => s.plus(x.amount), new Decimal(0));
    const list = risky.map((x) => `${x.code} ${x.why}`).join('; ');
    await requireApproval(tx, {
      branchId: p.branchId,
      userId: p.userId,
      canApprove: p.canApprove,
      approvalId: p.approvalId,
      kind: 'ro_price',
      amount,
      summary: `Lệnh xưởng: ${list}`,
      code: risky[0]!.err,
      message: risky[0]!.err === 'DISCOUNT_NEEDS_APPROVAL' ? `Giảm giá quá ${CASH_THRESHOLDS.discountPct.toString()}% (${risky.map((x) => x.code).join(', ')}): cần quản lý.` : `Cần quản lý duyệt: ${list}.`,
      now: p.now,
    });
  }
  return rows.map((r, i) => ({ ...r, priced: priced.lines[i]! }));
}

const customerTotalOf = (lines: readonly { payType: string; amount: string }[]) => lines.filter((l) => l.payType === 'customer').reduce((s, l) => s.plus(l.amount), new Decimal(0));

async function writeLines(tx: Tx, ro: Ro, priced: Awaited<ReturnType<typeof priceLines>>, keep: Map<string, Line[]>, approvedBy: string | null, wty: { approvedBy: string; reason: string } | null = null) {
  const rows = priced.map((r, i) => {
    // phụ tùng đã xuất giữ lại số xuất/trả/giá vốn cho dòng cùng mã + Phân loại TT
    const k = `${r.l.lineType}|${r.l.productCode}|${r.l.payType}`;
    const prev = keep.get(k)?.shift();
    return {
      // W43 (Gemini G3): giữ mã dòng cũ (phụ tùng bảo hành đã quét vào kho xác trỏ tới dòng này).
      prevId: prev?.id,
      roId: ro.id,
      lineNo: i + 1,
      lineType: r.l.lineType,
      productCode: r.l.productCode,
      name: r.name,
      payType: r.l.payType,
      qty: r.qty.toString(),
      unitPrice: r.price.toFixed(0),
      discount: r.priced.discount.toFixed(0),
      amount: r.priced.amount.toFixed(0),
      vatRate: r.vatRate,
      qtyIssued: prev?.qtyIssued ?? '0',
      qtyReturned: prev?.qtyReturned ?? '0',
      cost: prev?.cost ?? '0',
      approvedBy: prev?.approvedBy ?? approvedBy,
      wtyApprovedBy: r.l.payType === 'warranty' ? (prev?.wtyApprovedBy ?? wty?.approvedBy ?? null) : null,
      wtyApprovalReason: r.l.payType === 'warranty' ? (prev?.wtyApprovalReason ?? wty?.reason ?? null) : null,
    };
  });
  for (const [, rest] of keep) {
    const stuck = rest.find((l) => netQty(l).gt(0));
    if (stuck) throw new DomainError('RO_LINE_HAS_PARTS', `Dòng ${stuck.productCode} đã xuất ${netQty(stuck).toString()}: trả phụ tùng về kho trước khi bỏ dòng.`);
  }
  for (const r of rows) if (r.lineType === 'part' && new Decimal(r.qty).lt(D(r.qtyIssued).minus(D(r.qtyReturned)))) throw new DomainError('RO_LINE_HAS_PARTS', `Dòng ${r.productCode}: số dùng nhỏ hơn số đã xuất, trả phần thừa trước.`);
  // W43 (Gemini G3): trước đây xóa hết rồi chèn lại → dòng có phụ tùng bảo hành đã quét (wty_parts) không xóa được (lỗi 500)
  // hoặc mất liên kết. Giờ: dòng giữ lại thì cập nhật tại chỗ, chỉ xóa dòng bỏ, chèn dòng mới.
  const keptIds = rows.map((r) => r.prevId).filter((x): x is string => !!x);
  const gone = await tx.select({ id: repairOrderLines.id, productCode: repairOrderLines.productCode }).from(repairOrderLines)
    .where(and(eq(repairOrderLines.roId, ro.id), keptIds.length ? notInArray(repairOrderLines.id, keptIds) : sql`true`));
  if (gone.length) {
    const [used] = await tx.select({ id: wtyParts.roLineId }).from(wtyParts).where(inArray(wtyParts.roLineId, gone.map((g) => g.id))).limit(1);
    if (used) throw new DomainError('RO_LINE_HAS_WTY_PART', `Dòng ${gone.find((g) => g.id === used.id)!.productCode} đã quét phụ tùng bảo hành cũ vào kho xác: không bỏ dòng này được.`);
    await tx.delete(repairOrderLines).where(inArray(repairOrderLines.id, gone.map((g) => g.id)));
  }
  // Số dòng là duy nhất theo lệnh: dời số dòng giữ lại ra chỗ tạm trước khi đánh lại.
  if (keptIds.length) await tx.update(repairOrderLines).set({ lineNo: sql`-${repairOrderLines.lineNo}` }).where(inArray(repairOrderLines.id, keptIds));
  for (const { prevId, ...r } of rows) {
    if (prevId) await tx.update(repairOrderLines).set(r).where(eq(repairOrderLines.id, prevId));
    else await tx.insert(repairOrderLines).values(r);
  }
  const total = customerTotalOf(rows);
  await tx.update(repairOrders).set({ customerTotal: total.toFixed(0), totalAmount: total.toFixed(0) }).where(eq(repairOrders.id, ro.id));
}

async function nextRoNo(tx: Tx, branchId: string, dealerCode: string | null, now: Date) {
  const ym = formatDate(now).split('/');
  const prefix = `RO-${dealerCode ?? 'PM'}-${ym[2]!.slice(2)}${ym[1]}-`;
  // W40 (Gemini vòng 5): đếm số lệnh theo tiền tố trên toàn hệ thống → khóa theo tiền tố (hai chi nhánh chưa có mã DMS cùng "RO-PM-…" không trùng số).
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'ro:' + prefix}))`);
  const [r] = await tx.select({ n: sql<number>`count(*)::int` }).from(repairOrders).where(like(repairOrders.roNo, `${prefix}%`));
  return `${prefix}${String(r!.n + 1).padStart(4, '0')}`;
}

// ---------------------------------------------------------------- tiếp nhận

/** Quét số khung / biển số: khách cũ, lịch sử sửa trên PM và DMS, xe mình bán, hạn bảo hành (T11: tính từ ngày giao xe). */
export async function reception(q: Q, branchId: string, text: string) {
  const t = text.trim().toUpperCase();
  const companyId = await companyOfBranch(q, branchId);
  const ros = await q
    .select()
    .from(repairOrders)
    // W43 (Gemini vòng 9): chỉ lịch sử trong cùng công ty (chi nhánh khác cùng công ty vẫn thấy), không lộ dữ liệu công ty khác.
    .where(sql`(${repairOrders.vin} = ${t} or upper(${repairOrders.plateNo}) = ${t}) and ${repairOrders.branchId} in (select id from branches where company_id = ${companyId})`)
    .orderBy(desc(repairOrders.openedAt))
    .limit(30);
  const vin = ros[0]?.vin ?? t;
  const ourBranch = sql`in (select id from branches where company_id = ${companyId})`;
  const [sale] = await q
    .select({ customerId: vehicleSales.customerId, deliveredAt: vehicleSales.deliveredAt, branchId: vehicleSales.branchId })
    .from(vehicleSales)
    .where(and(eq(vehicleSales.vin, vin), eq(vehicleSales.status, 'delivered'), sql`${vehicleSales.branchId} ${ourBranch}`));
  const customerId = ros.find((r) => r.customerId)?.customerId ?? sale?.customerId ?? null;
  const [cust] = customerId ? await q.select().from(customers).where(and(eq(customers.id, customerId), eq(customers.companyId, companyId))) : [];
  const dms = await q.select().from(dmsWorkOrders).where(and(eq(dmsWorkOrders.vin, vin), sql`${dmsWorkOrders.branchId} ${ourBranch}`)).orderBy(desc(dmsWorkOrders.openedAt)).limit(30);
  return {
    vin,
    plateNo: ros.find((r) => r.plateNo)?.plateNo ?? null,
    customer: cust ?? null,
    soldByUs: sale ? { deliveredAt: sale.deliveredAt } : null,
    history: ros.map((r) => ({ id: r.id, roNo: r.roNo, openedAt: r.openedAt, status: r.status, odometer: r.odometer, serviceType: r.serviceType, dmsRoNo: r.dmsRoNo })),
    dmsHistory: dms.map((d) => ({ dmsRoNo: d.dmsRoNo, openedAt: d.openedAt, dmsStatus: d.dmsStatus, serviceType: d.serviceType })),
    lastOdometer: ros.find((r) => r.odometer !== null)?.odometer ?? null,
    warranty: await vehicleWarranty(q, companyId, vin, ros.find((r) => r.odometer !== null)?.odometer ?? null, new Date()),
  };
}

// ---------------------------------------------------------------- lệnh

export async function createRo(
  db: Db,
  p: {
    id: string;
    branchId: string;
    userId: string;
    actor: string;
    canApprove: boolean;
    dto: { vin: string; plateNo?: string; customerId: string; odometer?: number; serviceType?: string; templateCode?: string; promisedAt?: string; note?: string; lines: RoLineIn[]; approvalId?: string };
    now: Date;
  },
) {
  return db.transaction(async (tx) => {
    const old = await tx.query.repairOrders.findFirst({ where: eq(repairOrders.idempotencyKey, p.id) });
    if (old) {
      // Kiểm tra 13/12 (vòng 4, lỗi 9): khóa trùng lệnh của chi nhánh khác thì không trả lệnh đó ra.
      if (old.branchId !== p.branchId) throw new DomainError('IDEMPOTENCY_CONFLICT', 'Khóa gửi trùng đã dùng cho lệnh khác', 409);
      // QA 14/12 vòng 3 (lỗi 2): bấm lại sau rớt mạng mà đã đổi khách / xe / dòng → báo, không trả lệnh cũ như đã lưu theo nội dung mới
      // (màn Sửa chữa gộp còn đi tiếp xuất phụ tùng, thu tiền trên lệnh cũ).
      const sig = (xs: { lineType: string; productCode: string; qty: string | Decimal }[]) => {
        const m = new Map<string, Decimal>();
        for (const x of xs) m.set(`${x.lineType}:${x.productCode}`, (m.get(`${x.lineType}:${x.productCode}`) ?? new Decimal(0)).plus(x.qty));
        return [...m].filter(([, q]) => !q.isZero()).map(([k, q]) => `${k}:${q.toString()}`).sort().join('|');
      };
      const same =
        old.customerId === p.dto.customerId &&
        old.vin === p.dto.vin.trim().toUpperCase() &&
        (old.templateCode ?? null) === (p.dto.templateCode ?? null) &&
        (p.dto.templateCode ? true : sig((await linesOf(tx, old.id)).map((l) => ({ lineType: l.lineType, productCode: l.productCode, qty: l.qty }))) === sig(p.dto.lines));
      if (!same) throw new DomainError('IDEMPOTENCY_CONFLICT', `Lần bấm trước đã lập lệnh ${old.roNo} với nội dung khác. Mở lệnh đó để kiểm tra, sửa trên lệnh đó.`, 409, { roId: old.id });
      return { ro: old, duplicate: true };
    }
    await customerCard(tx, p.branchId, p.dto.customerId);
    const companyId = await companyOfBranch(tx, p.branchId);
    let lines = p.dto.lines;
    if (p.dto.templateCode) {
      const [t] = await tx.select().from(serviceTemplates).where(and(eq(serviceTemplates.companyId, companyId), eq(serviceTemplates.code, p.dto.templateCode)));
      if (!t) throw new DomainError('TEMPLATE_NOT_FOUND', `Không có gói mẫu ${p.dto.templateCode}.`, 404);
      lines = [...(t.lines as RoLineIn[]), ...lines];
    }
    const priced = await priceLines(tx, { branchId: p.branchId, userId: p.userId, lines, canApprove: p.canApprove, approvalId: p.dto.approvalId, now: p.now });
    const wty = await checkWarrantyLines(tx, { branchId: p.branchId, vin: p.dto.vin, odometer: p.dto.odometer ?? null, codes: [...new Set(lines.filter((l) => l.payType === 'warranty').map((l) => l.productCode))], canApprove: p.canApprove, userId: p.userId, now: p.now });
    const [b] = await tx.execute<{ dms_dealer_code: string | null }>(sql`select dms_dealer_code from branches where id = ${p.branchId}`).then((r) => r.rows);
    const [ro] = await tx
      .insert(repairOrders)
      .values({
        id: p.id,
        roNo: await nextRoNo(tx, p.branchId, b?.dms_dealer_code ?? null, p.now),
        branchId: p.branchId,
        vin: p.dto.vin.trim().toUpperCase(),
        plateNo: p.dto.plateNo?.toUpperCase() ?? null,
        openedAt: p.now,
        status: 'draft',
        templateCode: p.dto.templateCode ?? null,
        idempotencyKey: p.id,
        customerId: p.dto.customerId,
        advisorId: p.userId,
        odometer: p.dto.odometer ?? null,
        serviceType: p.dto.serviceType ?? null,
        promisedAt: p.dto.promisedAt ? new Date(p.dto.promisedAt) : null,
        note: p.dto.note ?? null,
      })
      .returning();
    await writeLines(tx, ro!, priced, new Map(), null, wty);
    if (wty) await audit(tx, { actor: p.actor, action: 'APV_WTY_EXPIRED', entity: 'repair_orders', entityId: ro!.id, after: { reason: wty.reason } });
    await audit(tx, { actor: p.actor, action: 'create', entity: 'repair_orders', entityId: ro!.id });
    await syncWorkshopAlerts(tx, p.branchId, p.now);
    return { ro: (await tx.query.repairOrders.findFirst({ where: eq(repairOrders.id, ro!.id) }))!, duplicate: false };
  });
}

/** Sửa dòng lệnh (trước khi đóng). Dòng phụ tùng đã xuất không bỏ được, không giảm dưới số đã xuất. */
export async function setRoLines(db: Db, p: { roId: string; branchId: string; userId: string; actor: string; canApprove: boolean; approvalId?: string; lines: RoLineIn[]; baseVersion?: string; now: Date }) {
  return db.transaction(async (tx) => {
    const ro = await lockRo(tx, p.branchId, p.roId);
    if (!OPEN.includes(ro.status as (typeof OPEN)[number])) throw new DomainError('RO_CLOSED', 'Lệnh đã đóng hoặc đã hủy.');
    const old = await linesOf(tx, ro.id);
    if (p.baseVersion && p.baseVersion !== linesVersion(old))
      throw new DomainError('RO_LINES_CHANGED', 'Người khác vừa sửa dòng của lệnh này. Tải lại lệnh, xem dòng mới rồi sửa tiếp (không ghi đè).', 409);
    const keep = new Map<string, Line[]>();
    for (const l of old) keep.set(`${l.lineType}|${l.productCode}|${l.payType}`, [...(keep.get(`${l.lineType}|${l.productCode}|${l.payType}`) ?? []), l]);
    const priced = await priceLines(tx, { branchId: p.branchId, userId: p.userId, lines: p.lines, canApprove: p.canApprove, approvalId: p.approvalId, prev: old, now: p.now });
    // W40 (Gemini vòng 3): mã bảo hành cũ mà TĂNG số lượng cũng kiểm lại (không nâng 1 → 10 để lách kiểm tra / duyệt bảo hành).
    const wtyQty = (ls: { payType: string; productCode: string; qty: unknown }[]) => {
      const m = new Map<string, Decimal>();
      for (const l of ls.filter((x) => x.payType === 'warranty')) m.set(l.productCode, (m.get(l.productCode) ?? new Decimal(0)).plus(String(l.qty)));
      return m;
    };
    const oldWty = wtyQty(old);
    const newWty = [...wtyQty(p.lines)].filter(([code, q]) => !oldWty.has(code) || q.gt(oldWty.get(code)!)).map(([code]) => code);
    const wty = await checkWarrantyLines(tx, { branchId: p.branchId, vin: ro.vin, odometer: ro.odometer, codes: newWty, canApprove: p.canApprove, userId: p.userId, now: p.now });
    await writeLines(tx, ro, priced, keep, null, wty);
    if (wty) await audit(tx, { actor: p.actor, action: 'APV_WTY_EXPIRED', entity: 'repair_orders', entityId: ro.id, after: { reason: wty.reason, codes: newWty } });
    // Ghi đủ từng dòng trước / sau (mã, loại trả, số lượng, đơn giá, giảm): xem lại được ai bớt dòng nào, lúc nào.
    const snap = (ls: { lineType: string; productCode: string; payType: string; qty: unknown; unitPrice?: unknown; discount?: unknown }[]) =>
      ls.map((l) => ({ type: l.lineType, code: l.productCode, pay: l.payType, qty: String(l.qty), price: l.unitPrice === undefined ? null : String(l.unitPrice), discount: l.discount === undefined ? null : String(l.discount) }));
    const after = await linesOf(tx, ro.id);
    await audit(tx, { actor: p.actor, action: 'set_lines', entity: 'repair_orders', entityId: ro.id, before: { status: ro.status, lines: snap(old) }, after: { lines: snap(after) } });
    return roView(tx, p.branchId, ro.id);
  });
}

async function setStatus(db: Db, p: { roId: string; branchId: string; actor: string; from: readonly string[]; to: 'quoted' | 'in_progress' | 'done'; now: Date }) {
  return db.transaction(async (tx) => {
    const ro = await lockRo(tx, p.branchId, p.roId);
    if (!p.from.includes(ro.status)) throw new DomainError('RO_BAD_STATUS', `Lệnh đang "${ro.status}", không chuyển sang "${p.to}" được.`);
    const at = { quoted: { quotedAt: p.now }, in_progress: { releasedAt: p.now }, done: { doneAt: p.now } }[p.to];
    await tx.update(repairOrders).set({ status: p.to, ...at }).where(eq(repairOrders.id, ro.id));
    await audit(tx, { actor: p.actor, action: p.to, entity: 'repair_orders', entityId: ro.id });
    return roView(tx, p.branchId, ro.id);
  });
}
export const quoteRo = (db: Db, p: { roId: string; branchId: string; actor: string; now: Date }) => setStatus(db, { ...p, from: ['draft', 'quoted'], to: 'quoted' });
/** Khách đồng ý báo giá → làm (và lần ngồi DMS 1: tạo LSC, Phát hành theo bảng chép). */
export const releaseRo = (db: Db, p: { roId: string; branchId: string; actor: string; now: Date }) => setStatus(db, { ...p, from: ['draft', 'quoted'], to: 'in_progress' });
export const finishRo = async (db: Db, p: { roId: string; branchId: string; actor: string; now: Date }) => {
  const r = await setStatus(db, { ...p, from: ['in_progress'], to: 'done' });
  await db.transaction((tx) => syncWarrantyAlerts(tx, p.branchId, p.now));
  return r;
};

/**
 * QA 14/12 vòng 3 (lỗi 9): bấm lại cùng khóa xuất / trả phụ tùng (màn giữ khóa tới khi thành công) mà đã đổi mã, số lượng, kho
 * → báo 409, không trả "đã xuất" cho số cũ như thể đã xuất theo số mới.
 */
function assertSameMove(dup: typeof roPartMoves.$inferSelect, want: { roId: string; kind: string; warehouseId: string; lines: { productCode: string; qty: string }[] }) {
  const sig = (xs: { productCode: string; qty: string }[]) => {
    const m = new Map<string, Decimal>();
    for (const x of xs) m.set(x.productCode, (m.get(x.productCode) ?? new Decimal(0)).plus(x.qty));
    return [...m].map(([k, q]) => `${k}:${q.toString()}`).sort().join('|');
  };
  if (dup.roId !== want.roId || dup.kind !== want.kind || dup.warehouseId !== want.warehouseId || sig(dup.lines as { productCode: string; qty: string }[]) !== sig(want.lines))
    throw new DomainError('IDEMPOTENCY_CONFLICT', 'Lần bấm trước đã ghi phiếu xuất / trả phụ tùng với nội dung khác. Tải lại lệnh để xem số đã xuất.', 409);
}

/** Thủ kho xuất phụ tùng theo lệnh. Mã không có trong lệnh hoặc vượt số lượng: chỉ quản lý (thêm/tăng dòng, ghi người duyệt). */
export async function issueParts(db: Db, engine: PostingEngine, p: { key: string; roId: string; branchId: string; userId: string; actor: string; canApprove: boolean; warehouseId: string; lines: { productCode: string; qty: string }[]; now: Date }) {
  return db.transaction(async (tx) => {
    const ro = await lockRo(tx, p.branchId, p.roId);
    const [dup] = await tx.select().from(roPartMoves).where(eq(roPartMoves.id, p.key));
    if (dup) {
      assertSameMove(dup, { roId: ro.id, kind: 'issue', warehouseId: p.warehouseId, lines: p.lines });
      return { duplicate: true, docId: dup.docId };
    }
    if (ro.status !== 'in_progress') throw new DomainError('RO_NOT_RELEASED', 'Chỉ xuất phụ tùng cho lệnh đang làm (khách đã đồng ý báo giá).');
    const wh = await warehouseOf(tx, p.warehouseId);
    if (wh.branchId !== p.branchId) throw new DomainError('WAREHOUSE_WRONG_BRANCH', 'Chỉ xuất từ kho của chi nhánh đang chọn.', 403);
    if (wh.kind === 'in_transit' || wh.kind === 'scrap') throw new DomainError('WAREHOUSE_NOT_FOR_SALE', `Không xuất từ ${wh.name}.`);

    let lines = await linesOf(tx, ro.id);
    let approved = false;
    const stock: StockLine[] = [];
    let total = new Decimal(0);
    const saved: { productCode: string; qty: string; value: string }[] = [];
    await lockStocks(tx, wh.id, p.lines.map((l) => l.productCode));
    for (const want of p.lines) {
      const qty = new Decimal(want.qty);
      if (qty.lte(0)) throw new DomainError('VALIDATION_FAILED', `Mã ${want.productCode}: số lượng phải lớn hơn 0.`);
      const same = lines.filter((l) => l.lineType === 'part' && l.productCode === want.productCode);
      const a = allocateIssue(same.map(partLine), qty);
      if (a.over.gt(0)) {
        if (!p.canApprove)
          throw new DomainError(same.length ? 'RO_ISSUE_OVER_QTY' : 'RO_ISSUE_NOT_ON_RO', same.length ? `Mã ${want.productCode}: xuất quá số trên lệnh, cần quản lý duyệt.` : `Mã ${want.productCode} không có trong lệnh: cần quản lý duyệt.`, 403);
        approved = true;
        if (same.length) {
          const last = same.at(-1)!;
          // Kiểm tra 13/12 (vòng 4, lỗi 6): tăng số lượng dòng bảo hành thì kiểm lại hạn / hạng mục và ghi lý do như khi sửa dòng.
          if (last.payType === 'warranty') {
            const wty = await checkWarrantyLines(tx, { branchId: p.branchId, vin: ro.vin, odometer: ro.odometer, codes: [want.productCode], canApprove: p.canApprove, userId: p.userId, now: p.now });
            await audit(tx, { actor: p.actor, action: wty ? 'APV_WTY_EXPIRED' : 'wty_qty_up', entity: 'repair_orders', entityId: ro.id, after: { reason: wty?.reason ?? 'xuất vượt số trên dòng bảo hành', codes: [want.productCode], qty: a.over.toString() } });
          }
          const nq = D(last.qty).plus(a.over);
          // Kiểm tra 13/12 (vòng 10, lỗi 1): dòng "nội bộ" (khách không trả) lập quá 2 triệu phải chủ đại lý duyệt. Xuất vượt làm
          // tăng số lượng dòng đó nên xét lại cùng ngưỡng (trước: lập dòng nội bộ số lượng 1 rồi xuất vượt bao nhiêu cũng được).
          if (last.payType === 'internal')
            await assertApproveLevel(tx, { userId: p.userId, branchId: p.branchId, kind: 'ro_price', amount: D(last.unitPrice).mul(nq).toDecimalPlaces(0, Decimal.ROUND_HALF_UP) });
          const amount = D(last.unitPrice).mul(nq).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).minus(D(last.discount));
          await tx.update(repairOrderLines).set({ qty: nq.toString(), amount: amount.toFixed(0), approvedBy: p.userId }).where(eq(repairOrderLines.id, last.id));
        } else {
          const [pr] = await priceLines(tx, { branchId: p.branchId, lines: [{ lineType: 'part', productCode: want.productCode, qty: a.over.toString(), payType: 'customer' }], userId: p.userId, canApprove: true, now: p.now });
          await tx.insert(repairOrderLines).values({
            roId: ro.id,
            lineNo: (lines.at(-1)?.lineNo ?? 0) + 1,
            lineType: 'part',
            productCode: want.productCode,
            name: pr!.name,
            payType: 'customer',
            qty: a.over.toString(),
            unitPrice: pr!.price.toFixed(0),
            discount: '0',
            amount: pr!.priced.amount.toFixed(0),
            vatRate: pr!.vatRate,
            approvedBy: p.userId,
          });
        }
        lines = await linesOf(tx, ro.id);
      }
      const r = await issueLines(tx, wh.id, want.productCode, qty);
      stock.push(...r.lines);
      total = total.plus(r.value);
      saved.push({ productCode: want.productCode, qty: qty.toString(), value: r.value.toFixed(0) });
      // ghi số xuất, giá vốn vào từng dòng (chia giá trị theo số lượng)
      const parts = allocateIssue(lines.filter((l) => l.lineType === 'part' && l.productCode === want.productCode).map(partLine), qty).parts;
      let valLeft = r.value;
      for (const [i, part] of parts.entries()) {
        const l = lines.find((x) => x.id === part.lineId)!;
        const v = i === parts.length - 1 ? valLeft : r.value.mul(part.qty).div(qty).toDecimalPlaces(0, Decimal.ROUND_HALF_UP);
        valLeft = valLeft.minus(v);
        await tx
          .update(repairOrderLines)
          .set({ qtyIssued: D(l.qtyIssued).plus(part.qty).toString(), cost: D(l.cost).plus(v).toFixed(0) })
          .where(eq(repairOrderLines.id, l.id));
      }
      lines = await linesOf(tx, ro.id);
    }
    const moneyLines: MoneyLine[] = total.gt(0)
      ? [
          { account: 'wip_service', amount: total, memo: `Xuất phụ tùng lệnh ${ro.roNo}` },
          { account: 'inventory', amount: total.neg(), memo: `Xuất phụ tùng lệnh ${ro.roNo}` },
        ]
      : [];
    const doc = await engine.post({ id: p.key, docType: 'XL', branchId: p.branchId, createdBy: p.userId, stock, money: moneyLines, payload: { roId: ro.id } }, tx);
    await tx.insert(roPartMoves).values({ id: p.key, roId: ro.id, kind: 'issue', warehouseId: wh.id, docId: doc.doc.id, lines: saved, approvedBy: approved ? p.userId : null, createdBy: p.userId });
    await updateTotals(tx, ro.id);
    if (approved) await audit(tx, { actor: p.actor, action: 'issue_over_ro', entity: 'repair_orders', entityId: ro.id, after: saved });
    return { duplicate: false, docNo: doc.doc.docNo, lines: saved };
  });
}

async function updateTotals(tx: Tx, roId: string) {
  const total = customerTotalOf(await linesOf(tx, roId));
  await tx.update(repairOrders).set({ customerTotal: total.toFixed(0), totalAmount: total.toFixed(0) }).where(eq(repairOrders.id, roId));
}

/** Trả phụ tùng thừa về kho theo giá vốn lúc xuất. */
export async function returnParts(db: Db, engine: PostingEngine, p: { key: string; roId: string; branchId: string; userId: string; warehouseId: string; lines: { productCode: string; qty: string }[] }) {
  return db.transaction(async (tx) => {
    const ro = await lockRo(tx, p.branchId, p.roId);
    const [dup] = await tx.select().from(roPartMoves).where(eq(roPartMoves.id, p.key));
    if (dup) {
      assertSameMove(dup, { roId: ro.id, kind: 'return', warehouseId: p.warehouseId, lines: p.lines });
      return { duplicate: true, docId: dup.docId };
    }
    if (!OPEN.includes(ro.status as (typeof OPEN)[number])) throw new DomainError('RO_CLOSED', 'Lệnh đã đóng hoặc đã hủy.');
    const wh = await warehouseOf(tx, p.warehouseId);
    if (wh.branchId !== p.branchId || wh.kind === 'in_transit') throw new DomainError('WAREHOUSE_WRONG_BRANCH', 'Trả về kho của chi nhánh đang chọn.', 403);
    // W40 (Gemini vòng 4): phụ tùng thừa (còn mới) không trả thẳng vào kho xác — muốn hủy thì trả về kho rồi làm phiếu xuất hủy (cần quản lý).
    if (wh.kind === 'scrap') throw new DomainError('RETURN_TO_SCRAP', 'Phụ tùng thừa trả về kho hàng, không trả vào kho xác. Hàng hỏng thì làm phiếu xuất hủy.');
    let lines = await linesOf(tx, ro.id);
    const stock: StockLine[] = [];
    let total = new Decimal(0);
    const saved: { productCode: string; qty: string; value: string }[] = [];
    for (const want of p.lines) {
      const qty = new Decimal(want.qty);
      const same = lines.filter((l) => l.lineType === 'part' && l.productCode === want.productCode);
      const parts = qty.gt(0) ? allocateReturn(same.map(partLine), qty) : null;
      if (!parts) throw new DomainError('RO_RETURN_TOO_MUCH', `Mã ${want.productCode}: trả nhiều hơn số đã xuất cho lệnh.`);
      let value = new Decimal(0);
      for (const part of parts) {
        const l = lines.find((x) => x.id === part.lineId)!;
        const n = netQty(l);
        const v = part.qty.eq(n) ? D(l.cost) : D(l.cost).mul(part.qty).div(n).toDecimalPlaces(0, Decimal.ROUND_HALF_UP);
        value = value.plus(v);
        await tx
          .update(repairOrderLines)
          .set({ qtyReturned: D(l.qtyReturned).plus(part.qty).toString(), cost: D(l.cost).minus(v).toFixed(0) })
          .where(eq(repairOrderLines.id, l.id));
      }
      const kind = (await tx.select({ k: items.kind }).from(items).where(eq(items.productCode, want.productCode)).limit(1))[0]?.k ?? 'part';
      stock.push({ warehouseId: wh.id, itemKind: kind === 'labor' || kind === 'vehicle' ? 'part' : kind, productCode: want.productCode, qty, value });
      total = total.plus(value);
      saved.push({ productCode: want.productCode, qty: qty.toString(), value: value.toFixed(0) });
      lines = await linesOf(tx, ro.id);
    }
    const moneyLines: MoneyLine[] = total.gt(0)
      ? [
          { account: 'inventory', amount: total, memo: `Trả phụ tùng lệnh ${ro.roNo}` },
          { account: 'wip_service', amount: total.neg(), memo: `Trả phụ tùng lệnh ${ro.roNo}` },
        ]
      : [];
    const doc = await engine.post({ id: p.key, docType: 'TL', branchId: p.branchId, createdBy: p.userId, stock, money: moneyLines, payload: { roId: ro.id } }, tx);
    await tx.insert(roPartMoves).values({ id: p.key, roId: ro.id, kind: 'return', warehouseId: wh.id, docId: doc.doc.id, lines: saved, createdBy: p.userId });
    return { duplicate: false, docNo: doc.doc.docNo, lines: saved };
  });
}

/** KTV bấm bắt đầu / kết thúc, ảnh. */
export async function techLog(db: Db, p: { roId: string; branchId: string; userId: string; action: 'start' | 'stop'; photos: string[]; now: Date }) {
  return db.transaction(async (tx) => {
    const ro = await lockRo(tx, p.branchId, p.roId);
    if (ro.status !== 'in_progress') throw new DomainError('RO_NOT_RELEASED', 'Lệnh chưa được làm hoặc đã xong.');
    const [r] = await tx.insert(roTechLogs).values({ roId: ro.id, userId: p.userId, action: p.action, photos: p.photos, at: p.now }).returning();
    return r!;
  });
}

/**
 * Đóng lệnh: số xuất − trả phải bằng số dùng từng dòng phụ tùng; thu phần khách vào ca; ghi doanh thu, giá vốn
 * (khách: giá vốn; bảo hành: chờ VinFast; nội bộ: chi phí đại lý). Khách trả thiếu → khách nợ.
 */
export async function closeRo(db: Db, engine: PostingEngine, p: { key: string; roId: string; branchId: string; userId: string; actor: string; canApprove: boolean; approvalId?: string; payments: Pay[]; now: Date }) {
  return db.transaction(async (tx) => {
    const ro = await lockRo(tx, p.branchId, p.roId);
    if (ro.status === 'closed' && ro.closeDocId === p.key) {
      // QA 14/12 vòng 3 (lỗi 1): bấm lại sau rớt mạng mà đã đổi tiền / cách trả → báo, không hiện "đã đóng lệnh" như thu theo số mới.
      const [d] = await tx.select({ docNo: documents.docNo }).from(documents).where(eq(documents.id, p.key));
      await assertSamePaySums(tx, { docId: p.key, docNo: d?.docNo ?? ro.roNo, rows: p.payments });
      return { ro, duplicate: true };
    }
    if (ro.status !== 'in_progress' && ro.status !== 'done') throw new DomainError('RO_BAD_STATUS', `Lệnh đang "${ro.status}": không đóng được.`);
    const lines = await linesOf(tx, ro.id);
    const bad = partsMismatch(lines.filter((l) => l.lineType === 'part').map(partLine));
    if (bad.length) throw new DomainError('RO_PARTS_MISMATCH', `Số xuất − trả khác số dùng: ${bad.map((b) => `${b.productCode} dùng ${b.used.toString()}, xuất ${b.net.toString()}`).join('; ')}.`);
    const noScrap = await missingScrap(tx, ro.id);
    if (noScrap.length) throw new DomainError('RO_WTY_SCRAP_MISSING', `Chưa quét phụ tùng bảo hành cũ vào kho xác: ${noScrap.map((x) => `${x.productCode} còn ${x.need}`).join('; ')}.`);
    const total = customerTotalOf(lines);
    const paid = p.payments.reduce((s, x) => s.plus(money(x.amount)), new Decimal(0));
    if (paid.gt(total)) throw new DomainError('PAID_TOO_MUCH', `Thu ${paid.toFixed(0)}đ nhiều hơn phần khách trả ${total.toFixed(0)}đ.`);
    const debt = total.minus(paid);
    // W40 (Gemini vòng 3): nợ phải gắn khách, không thì khoản nợ không hiện ở công nợ khách và không thu lại được (như bán quầy).
    if (debt.gt(0) && !ro.customerId) throw new DomainError('DEBT_NEEDS_CUSTOMER', 'Khách nợ thì lệnh phải có khách hàng. Gắn khách vào lệnh rồi đóng lại.');
    // Kiểm tra 14/12 (QA lỗi 4): khóa nợ của khách trước khi đọc nợ cũ (hai lệnh / đơn nợ cùng khách cùng lúc không né ngưỡng chủ đại lý).
    if (debt.gt(0)) await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'debt:' + ro.customerId}))`);
    if (debt.gt(0))
      await requireApproval(tx, {
        branchId: p.branchId,
        userId: p.userId,
        canApprove: p.canApprove,
        approvalId: p.approvalId,
        kind: 'ro_debt',
        amount: debt,
        // Kiểm tra 13/12 (vòng 7, lỗi 4): cấp duyệt xét theo tổng nợ của khách sau lệnh này (nợ cũ cộng nợ mới).
        levelAmount: debt.plus(Decimal.max(0, await customerDebt(tx, ro.customerId!))),
        summary: `Đóng lệnh ${ro.roNo} khách nợ ${debt.toFixed(0)}đ`,
        code: 'DEBT_NEEDS_APPROVAL',
        message: `Khách nợ ${debt.toFixed(0)}đ: cần quản lý duyệt.`,
        now: p.now,
      });

    const m: MoneyLine[] = [];
    for (const x of tillRows(p.payments)) if (money(x.amount).gt(0)) m.push({ account: x.method, amount: money(x.amount), memo: `Lệnh ${ro.roNo}` });
    m.push(...(await depositLines(tx, { customerId: ro.customerId, rows: p.payments, memo: `Lệnh ${ro.roNo}: trừ tiền cọc` })));
    if (debt.gt(0)) m.push({ account: 'ar_customer', partner: ro.customerId ?? undefined, amount: debt, memo: `Lệnh ${ro.roNo} khách nợ` });
    let net = new Decimal(0);
    let vat = new Decimal(0);
    // Kiểm tra 14/12 (QA lỗi 8): thuế tính trên TỔNG từng thuế suất (như bán quầy W14 và hóa đơn điện tử), không làm tròn từng dòng
    // (lệnh nhiều dòng nhỏ lệch hóa đơn vài đồng).
    const byRate = new Map<number, Decimal>();
    for (const l of lines.filter((x) => x.payType === 'customer')) byRate.set(l.vatRate, (byRate.get(l.vatRate) ?? new Decimal(0)).plus(D(l.amount)));
    for (const [rate, amt] of byRate) {
      const n = amt.mul(100).div(100 + rate).toDecimalPlaces(0, Decimal.ROUND_HALF_UP);
      net = net.plus(n);
      vat = vat.plus(amt.minus(n));
    }
    if (net.gt(0)) m.push({ account: 'revenue_service', amount: net.neg(), memo: `Lệnh ${ro.roNo}` });
    if (vat.gt(0)) m.push({ account: 'vat_output', amount: vat.neg(), memo: `Lệnh ${ro.roNo}` });
    const costTo = { customer: 'cogs', warranty: 'wty_pending', internal: 'dealer_expense' } as const;
    let wip = new Decimal(0);
    for (const t of ['customer', 'warranty', 'internal'] as const) {
      const c = lines.filter((l) => l.payType === t).reduce((s, l) => s.plus(l.cost), new Decimal(0));
      if (c.gt(0)) m.push({ account: costTo[t], amount: c, memo: `Giá vốn lệnh ${ro.roNo}` });
      wip = wip.plus(c);
    }
    if (wip.gt(0)) m.push({ account: 'wip_service', amount: wip.neg(), memo: `Đóng lệnh ${ro.roNo}` });
    const doc = await engine.post({ id: p.key, docType: 'DV', branchId: p.branchId, createdBy: p.userId, stock: [], money: m, payload: { roId: ro.id } }, tx);
    await recordPayments(tx, {
      branchId: p.branchId,
      userId: p.userId,
      docId: doc.doc.id,
      rows: tillRows(p.payments).map((x) => ({ direction: 'in', method: x.method, amount: money(x.amount), source: 'workshop', refId: ro.id, customerId: ro.customerId, bankRef: x.ref, bankAccountId: x.bankAccountId })),
    });
    const [r] = await tx
      .update(repairOrders)
      .set({ status: 'closed', closedAt: p.now, doneAt: ro.doneAt ?? p.now, paid: paid.toFixed(0), debt: debt.toFixed(0), customerTotal: total.toFixed(0), totalAmount: total.toFixed(0), closeDocId: doc.doc.id })
      .where(eq(repairOrders.id, ro.id))
      .returning();
    await audit(tx, { actor: p.actor, action: 'close', entity: 'repair_orders', entityId: ro.id, after: { total: total.toFixed(0), paid: paid.toFixed(0), docNo: doc.doc.docNo } });
    await syncWorkshopAlerts(tx, p.branchId, p.now);
    await syncWarrantyAlerts(tx, p.branchId, p.now);
    return { ro: r!, duplicate: false, docNo: doc.doc.docNo };
  });
}

/**
 * Mở lại lệnh đã đóng (W10): sai khách, sai tiền, sai hình thức thu… Hủy chứng từ đóng lệnh (DV) bằng chứng từ đảo;
 * tiền khách đã trả qua két không rút ra mà giữ ở Tiền cọc của khách (chứng từ GC), đóng lại thì chọn "Trừ tiền cọc".
 * Phụ tùng đã xuất giữ nguyên trên lệnh. Lệnh đã ghi nhận bảo hành VinFast duyệt thì không mở lại.
 * Hóa đơn điện tử đã xuất: làm hóa đơn điều chỉnh / thay thế ở phần mềm hóa đơn (PM không xuất hóa đơn).
 */
export async function reopenRo(db: Db, engine: PostingEngine, p: { key: string; roId: string; branchId: string; userId: string; actor: string; reason: string; now: Date }) {
  return db.transaction(async (tx) => {
    const ro = await lockRo(tx, p.branchId, p.roId);
    const [again] = await tx.select({ id: documents.id, branchId: documents.branchId, reversesId: documents.reversesId }).from(documents).where(eq(documents.id, p.key));
    // Kiểm tra 13/12 (vòng 8, lỗi 5): khóa trùng chỉ coi là "đã mở lại" khi đúng là chứng từ đảo của chi nhánh này.
    if (again && (again.branchId !== p.branchId || !again.reversesId)) throw new DomainError('IDEMPOTENCY_CONFLICT', 'Khóa gửi trùng đã dùng cho chứng từ khác', 409);
    if (again) {
      // QA 14/12 vòng 4 (lỗi 10): chứng từ đảo của lệnh KHÁC (khóa dùng lại) không được coi là "đã mở lại lệnh này".
      const [orig] = await tx.select({ payload: documents.payload }).from(documents).where(eq(documents.id, again.reversesId!));
      if ((orig?.payload as { roId?: string } | null)?.roId !== ro.id) throw new DomainError('IDEMPOTENCY_CONFLICT', 'Khóa gửi trùng đã dùng cho chứng từ khác', 409);
      return { ro, duplicate: true, keptAsDeposit: '0' };
    }
    if (ro.status !== 'closed' || !ro.closeDocId) throw new DomainError('RO_NOT_CLOSED', 'Chỉ mở lại lệnh đã đóng.');
    // Kiểm tra 13/12 (vòng 8, lỗi 2): mở lại lệnh xóa khoản nợ ghi lúc đóng. Đóng lệnh cho nợ quá ngưỡng phải chủ đại lý duyệt,
    // nên xóa khoản nợ đó cũng xét cùng ngưỡng (như nhận lại xe đã giao, vòng 7).
    const [owedAtClose] = await tx.select({ s: sql<string>`coalesce(sum(${moneyLedger.amount}), 0)` }).from(moneyLedger).where(and(eq(moneyLedger.docId, ro.closeDocId), eq(moneyLedger.account, 'ar_customer')));
    await assertApproveLevel(tx, { userId: p.userId, branchId: p.branchId, kind: 'ro_debt', amount: new Decimal(owedAtClose!.s) });
    const [wb] = await tx.select({ no: wtyBookings.dmsWcNo }).from(wtyBookings).where(eq(wtyBookings.roId, ro.id));
    if (wb) throw new DomainError('RO_WTY_BOOKED', `Lệnh đã ghi nhận bảo hành VinFast duyệt (${wb.no}): không mở lại.`);
    // W43 (Gemini H4): đã chốt VinFast từ chối (khách trả / đại lý chịu) thì sổ chờ bảo hành đã tất toán theo lệnh này;
    // mở lại rồi đóng lại sẽ ghi chờ bảo hành lần nữa, không còn gì đối trừ.
    const [wd] = await tx.select({ no: wtyDecisions.dmsWcNo }).from(wtyDecisions).where(eq(wtyDecisions.roId, ro.id));
    if (wd) throw new DomainError('RO_WTY_DECIDED', `Lệnh đã chốt bảo hành bị từ chối (${wd.no}): không mở lại.`);
    // Theo dòng tiền của chính chứng từ DV (chứng từ đảo trừ đúng các dòng này; đã sửa hình thức thu thì phiếu SK giữ nguyên).
    const paidIn = await tx
      .select({ account: moneyLedger.account, s: sql<string>`sum(${moneyLedger.amount})` })
      .from(moneyLedger)
      .where(and(eq(moneyLedger.docId, ro.closeDocId), inArray(moneyLedger.account, ['cash', 'bank'])))
      .groupBy(moneyLedger.account);
    const kept = paidIn.map((r) => ({ method: r.account, amount: new Decimal(r.s) })).filter((r) => r.amount.gt(0));
    const keptSum = kept.reduce((a, r) => a.plus(r.amount), new Decimal(0));
    if (keptSum.gt(0) && !ro.customerId) throw new DomainError('RO_REOPEN_NO_CUSTOMER', 'Lệnh có tiền đã thu mà chưa gắn khách: gắn khách để giữ tiền thành tiền cọc.');
    const rev = await engine.cancel({ id: p.key, docId: ro.closeDocId, reason: `Mở lại lệnh ${ro.roNo}: ${p.reason}`, by: p.userId }, tx);
    let gcNo: string | null = null;
    // W40 (Gemini vòng 4): khách đã trả nợ của lệnh sau khi đóng → đảo xong nợ khách âm. Chuyển phần đó thành tiền cọc như tiền đã thu,
    // đóng lại lệnh thì trừ vào, không đòi khách lần nữa.
    let credit = new Decimal(0);
    if (ro.customerId) {
      const [owed] = await tx.select({ s: sql<string>`coalesce(sum(${moneyLedger.amount}), 0)` }).from(moneyLedger).where(and(eq(moneyLedger.docId, ro.closeDocId), eq(moneyLedger.account, 'ar_customer')));
      const [bal] = await tx.select({ s: sql<string>`coalesce(sum(${moneyLedger.amount}), 0)` }).from(moneyLedger).where(and(eq(moneyLedger.account, 'ar_customer'), eq(moneyLedger.partner, ro.customerId)));
      credit = Decimal.max(0, Decimal.min(new Decimal(owed!.s), new Decimal(bal!.s).neg()));
    }
    if (keptSum.gt(0) || credit.gt(0)) {
      const gc = await engine.post(
        {
          id: randomUUID(),
          docType: 'GC',
          branchId: p.branchId,
          createdBy: p.userId,
          stock: [],
          money: [
            ...kept.map((k) => ({ account: k.method, amount: k.amount, memo: `Mở lại lệnh ${ro.roNo}: tiền đã thu` })),
            ...(credit.gt(0) ? [{ account: 'ar_customer', partner: ro.customerId!, amount: credit, memo: `Mở lại lệnh ${ro.roNo}: tiền khách đã trả nợ` }] : []),
            { account: 'customer_deposit', partner: ro.customerId!, amount: keptSum.plus(credit).neg(), memo: `Mở lại lệnh ${ro.roNo}: giữ làm tiền cọc` },
          ],
          payload: { roId: ro.id, reversalId: rev.doc.id },
        },
        tx,
      );
      gcNo = gc.doc.docNo;
    }
    const [r] = await tx
      .update(repairOrders)
      .set({ status: 'done', closedAt: null, closeDocId: null, paid: null, debt: null })
      .where(eq(repairOrders.id, ro.id))
      .returning();
    await audit(tx, { actor: p.actor, action: 'reopen', entity: 'repair_orders', entityId: ro.id, before: snapshot(ro), after: { reason: p.reason, reversal: rev.doc.docNo, keptAsDeposit: keptSum.plus(credit).toFixed(0), gcNo } });
    await syncWorkshopAlerts(tx, p.branchId, p.now);
    return { ro: r!, duplicate: false, reversalNo: rev.doc.docNo, keptAsDeposit: keptSum.plus(credit).toFixed(0), depositDocNo: gcNo };
  });
}

/** Hủy lệnh chưa đóng: phụ tùng đã xuất phải trả về kho trước. */
export async function cancelRo(db: Db, p: { roId: string; branchId: string; actor: string; reason: string; now: Date }) {
  return db.transaction(async (tx) => {
    const ro = await lockRo(tx, p.branchId, p.roId);
    if (!OPEN.includes(ro.status as (typeof OPEN)[number])) throw new DomainError('RO_CLOSED', 'Lệnh đã đóng hoặc đã hủy.');
    const stuck = (await linesOf(tx, ro.id)).filter((l) => netQty(l).gt(0));
    if (stuck.length) throw new DomainError('RO_HAS_PARTS', `Còn phụ tùng đã xuất (${stuck.map((l) => l.productCode).join(', ')}): trả về kho trước khi hủy.`);
    const [r] = await tx.update(repairOrders).set({ status: 'cancelled', cancelReason: p.reason }).where(eq(repairOrders.id, ro.id)).returning();
    await audit(tx, { actor: p.actor, action: 'cancel', entity: 'repair_orders', entityId: ro.id, before: snapshot(ro), after: { status: 'cancelled', reason: p.reason } });
    await syncWorkshopAlerts(tx, p.branchId, p.now);
    return r!;
  });
}

/** W20: dấu phiên bản dòng lệnh — hai người cùng sửa: người lưu sau (dựa trên bản cũ) bị báo, không xóa dòng của người kia. */
function linesVersion(ls: { lineType: string; productCode: string; payType: string; qty: unknown; unitPrice?: unknown; discount?: unknown }[]) {
  const s = ls.map((l) => [l.lineType, l.productCode, l.payType, String(l.qty), String(l.unitPrice ?? ''), String(l.discount ?? '')].join('|')).join('\n');
  return createHash('sha1').update(s).digest('hex').slice(0, 16);
}

export async function roView(q: Q, branchId: string, id: string) {
  const [ro] = await q.select().from(repairOrders).where(eq(repairOrders.id, id));
  if (!ro || ro.branchId !== branchId) throw new DomainError('RO_NOT_FOUND', 'Không tìm thấy lệnh sửa chữa.', 404);
  const lines = await linesOf(q, id);
  const moves = await q.select().from(roPartMoves).where(eq(roPartMoves.roId, id)).orderBy(asc(roPartMoves.createdAt));
  const tech = await q.select().from(roTechLogs).where(eq(roTechLogs.roId, id)).orderBy(asc(roTechLogs.at));
  const mismatch = partsMismatch(lines.filter((l) => l.lineType === 'part').map(partLine)).map((m) => ({ productCode: m.productCode, used: m.used.toString(), issued: m.net.toString() }));
  return { ...ro, lines, linesVersion: linesVersion(lines), moves, tech, partsMismatch: mismatch, canClose: !mismatch.length && (ro.status === 'in_progress' || ro.status === 'done') };
}

/** Lệnh đang làm (KTV, thủ kho xem việc): kèm dòng lệnh, lần bấm gần nhất của người hỏi. */
export async function activeJobs(q: Q, branchId: string, userId: string) {
  const ros = await q.select().from(repairOrders).where(and(eq(repairOrders.branchId, branchId), eq(repairOrders.status, 'in_progress'))).orderBy(asc(repairOrders.promisedAt), asc(repairOrders.openedAt)).limit(100);
  if (!ros.length) return [];
  const ids = ros.map((r) => r.id);
  const lines = await q.select().from(repairOrderLines).where(inArray(repairOrderLines.roId, ids)).orderBy(asc(repairOrderLines.lineNo));
  const logs = await q.select().from(roTechLogs).where(and(inArray(roTechLogs.roId, ids), eq(roTechLogs.userId, userId))).orderBy(desc(roTechLogs.at));
  return ros.map((r) => ({
    id: r.id,
    roNo: r.roNo,
    vin: r.vin,
    plateNo: r.plateNo,
    serviceType: r.serviceType,
    promisedAt: r.promisedAt,
    note: r.note,
    myLast: logs.find((l) => l.roId === r.id)?.action ?? null,
    lines: lines
      .filter((l) => l.roId === r.id)
      .map((l) => ({ id: l.id, lineType: l.lineType, productCode: l.productCode, name: l.name, payType: l.payType, qty: l.qty, qtyIssued: l.qtyIssued, qtyReturned: l.qtyReturned })),
  }));
}

export async function listRos(q: Q, branchId: string, o: { status?: string; vin?: string; all?: boolean; mineOnly?: string }) {
  const conds = [eq(repairOrders.branchId, branchId)];
  // Kiểm tra 13/12 (vòng 4, lỗi 7): không được xem giao dịch của người khác → chỉ lệnh mình lập / nhận hoặc mình đã làm (thợ).
  if (o.mineOnly) conds.push(sql`(${repairOrders.advisorId} = ${o.mineOnly} or exists (select 1 from ro_tech_logs g where g.ro_id = ${repairOrders.id} and g.user_id = ${o.mineOnly}))`);
  if (o.status) conds.push(sql`${repairOrders.status} = ${o.status}`);
  else if (!o.all) conds.push(sql`(${repairOrders.status} in ('draft','quoted','in_progress','done') or ${repairOrders.openedAt} > now() - interval '30 days')`);
  if (o.vin) conds.push(eq(repairOrders.vin, o.vin.toUpperCase()));
  // W31: kèm tên khách cho màn danh sách lệnh (tìm theo khách).
  return q
    .select({
      ...getTableColumns(repairOrders),
      customerName: sql<string | null>`(select c.name from customers c where c.id = ${repairOrders.customerId})`,
      customerPhone: sql<string | null>`(select c.phone from customers c where c.id = ${repairOrders.customerId})`,
      // W32: một danh sách gộp Sửa chữa + Bảo hành: lệnh có dòng VinFast trả (bảo hành) là lệnh Bảo hành.
      kind: sql<'repair' | 'warranty'>`case when exists (select 1 from repair_order_lines l where l.ro_id = ${repairOrders.id} and l.pay_type = 'warranty') or ${repairOrders.serviceType} = 'Bảo hành' then 'warranty' else 'repair' end`,
      warrantyAmount: sql<string>`(select coalesce(sum(l.amount), 0)::text from repair_order_lines l where l.ro_id = ${repairOrders.id} and l.pay_type = 'warranty')`,
      // ĐXBH trên DMS (theo số LSC): số, trạng thái nguyên chữ.
      dmsWcNo: sql<string | null>`(select w.dms_wc_no from dms_warranty_claims w where ${repairOrders.dmsRoNo} is not null and w.dms_ro_no = ${repairOrders.dmsRoNo} order by w.dms_created_at desc nulls last limit 1)`,
      dmsWcStatus: sql<string | null>`(select w.dms_status from dms_warranty_claims w where ${repairOrders.dmsRoNo} is not null and w.dms_ro_no = ${repairOrders.dmsRoNo} order by w.dms_created_at desc nulls last limit 1)`,
    })
    .from(repairOrders)
    .where(and(...conds))
    .orderBy(desc(repairOrders.openedAt))
    .limit(o.all ? 2000 : 200);
}

/** Bảng chép sang DMS: `open` = lần ngồi 1 (tạo LSC, Phát hành) · `return` = lần ngồi 2 (Xuất phụ tùng theo LSC, Hoàn thành, Xuất phiếu thu). */
export async function roDmsCopy(q: Q, branchId: string, id: string, stage: 'open' | 'return') {
  const ro = await roView(q, branchId, id);
  const [c] = ro.customerId ? await q.select().from(customers).where(eq(customers.id, ro.customerId)) : [];
  const f = (key: DmsFieldKey, value: string | number | null | undefined) => ({ key, label: dmsLabel(key), value: value === null || value === undefined ? '' : String(value) });
  const head = [f('vin', ro.vin), f('plateNo', ro.plateNo), f('serviceType', ro.serviceType), f('odometer', ro.odometer), f('driverName', c?.name), f('driverPhone', c?.phone)];
  const lineRows = ro.lines.map((l) => [
    f('lineType', l.lineType === 'labor' ? 'Công việc' : 'Phụ tùng'),
    f('itemCode', l.productCode),
    f('itemName', l.name),
    f('payType', PAY_TYPE_LABEL[l.payType]),
    f('qty', D(l.qty).toString()),
    f('unitPrice', D(l.unitPrice).toFixed(0)),
    f('discount', D(l.discount).toFixed(0)),
    ...(stage === 'return' && l.lineType === 'part' ? [f('qtyIssued', D(l.qtyIssued).toString()), f('qtyReturned', D(l.qtyReturned).toString())] : []),
  ]);
  if (stage === 'open') return { roId: ro.id, roNo: ro.roNo, stage, title: 'Lần ngồi 1: Tạo LSC theo bảng này, rồi Phát hành', head, lines: lineRows };
  if (ro.status !== 'closed' && ro.status !== 'done') throw new DomainError('RO_BAD_STATUS', 'Bảng chép trả xe có khi lệnh đã xong hoặc đã đóng.');
  return {
    roId: ro.id,
    roNo: ro.roNo,
    dmsRoNo: ro.dmsRoNo,
    stage,
    title: 'Lần ngồi 2: Xuất phụ tùng theo LSC (xuất − trả từng dòng), Hoàn thành, Xuất phiếu thu',
    head,
    lines: lineRows,
    totals: [f('totalAmount', D(ro.customerTotal).toFixed(0))],
    hasWarranty: ro.lines.some((l) => l.payType === 'warranty'),
  };
}

// ---------------------------------------------------------------- gói mẫu

export async function createTemplate(db: Db, branchId: string, dto: { code: string; name: string; lines: { lineType: string; productCode: string; qty: string; payType: string }[] }, actor: string) {
  const companyId = await companyOfBranch(db, branchId);
  return db.transaction(async (tx) => {
    const [t] = await tx
      .insert(serviceTemplates)
      .values({ companyId, code: dto.code, name: dto.name, lines: dto.lines })
      .onConflictDoUpdate({ target: [serviceTemplates.companyId, serviceTemplates.code], set: { name: dto.name, lines: dto.lines } })
      .returning();
    await audit(tx, { actor, action: 'upsert', entity: 'service_templates', entityId: t!.id });
    return t!;
  });
}
export async function listTemplates(q: Q, branchId: string) {
  return q.select().from(serviceTemplates).where(eq(serviceTemplates.companyId, await companyOfBranch(q, branchId))).orderBy(asc(serviceTemplates.code));
}

// ---------------------------------------------------------------- cảnh báo

export async function syncWorkshopAlerts(tx: Tx, branchId: string, now: Date) {
  const ros = await tx
    .select()
    .from(repairOrders)
    .where(and(eq(repairOrders.branchId, branchId), sql`(${repairOrders.status} in ('draft','quoted','in_progress','done') or (${repairOrders.status} = 'closed' and ${repairOrders.debt} > 0))`));
  const debts = new Map<string, Decimal>();
  for (const r of ros) if (r.customerId && r.status === 'closed' && !debts.has(r.customerId)) debts.set(r.customerId, await customerDebt(tx, r.customerId));
  const current = workshopAlerts(
    ros.map((r) => ({ id: r.id, roNo: r.roNo, vin: r.vin, status: r.status, promisedAt: r.promisedAt, closedAt: r.closedAt, debt: D(r.debt), customerDebt: r.customerId ? (debts.get(r.customerId) ?? new Decimal(0)) : new Decimal(0) })),
    now,
  );
  await syncAlerts(tx, { branchId, codes: WORKSHOP_ALERTS, current, now, resolvedBy: 'tự động (xưởng)' });
}

export const newKey = () => randomUUID();
