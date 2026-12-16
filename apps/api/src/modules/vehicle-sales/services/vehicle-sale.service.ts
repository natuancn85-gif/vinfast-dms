/**
 * T08 / QT-04 — bán xe trên PM. Khai DMS ngay lúc khách ngồi bằng bảng chép (`dmsCopy`); PM không gọi DMS.
 * Chứng từ: TX thu cọc / tiền xe (Nợ tiền, Có Tiền cọc của khách) · HX hoàn cọc khi hủy · BX giao xe
 * (xuất kho số khung theo giá vốn; Nợ Tiền cọc của khách [+ Khách hàng nợ], Có doanh thu bán xe + thuế GTGT đầu ra; Nợ giá vốn / Có hàng tồn).
 */
import { randomUUID } from 'node:crypto';
import { and, desc, eq, gte, inArray, isNotNull, isNull, lte, or, sql } from 'drizzle-orm';
import { financeCompanies, moneyLedger, warehouses, branches, claimBatches, claimPolicies, claimBatchLines, customers, dmsSalesOrders, documents, items, payments, receiptLines, serialUnits, users, vehicleSales, type Db, type Tx } from '@vin/db';
import { Decimal, dmsLabel, money, type InstallmentIn, needsOwner, vnDay, vnToUtc, toTwoLevelAddress, type DmsFieldKey } from '@vin/shared';
import { DomainError } from '../../../common/domain-error.js';
import { syncAlerts } from '../../alerts/index.js';
import { companyOfBranch, customerCard, depositLines, recordPayments, refKey, sameBankRefs, tillRows, type PaymentIn } from '../../cash/index.js';
import { bookForGroup, pricesAt } from '../../catalog/index.js';
import { branchWarehouse, issueLines, lockStocks, qtyIn, warehouseOf, whereIsSerial } from '../../inventory/index.js';
import type { MoneyLine, PostingEngine, StockLine } from '../../ledger/index.js';
import { assertApproveDomain, assertApproveLevel, hasBranchPermission, requireApproval } from '../../approvals/index.js';
import { audit, sellerOf, snapshot } from '../../platform/index.js';
import { financeCollectedFor, financeCompanyOf } from '../../finance/index.js';
import { matchDmsOrders, priceVehicle, VEHICLE_SALE_ALERTS, VEHICLE_SALE_THRESHOLDS, vehicleSaleAlerts } from './vehicle-sale-rules.js';

type Q = Db | Tx;
type Sale = typeof vehicleSales.$inferSelect;
type Pay = { method: 'cash' | 'bank' | 'deposit'; amount: string; ref?: string; bankAccountId?: string };

export interface VehicleSaleIn {
  customerId: string;
  productCode: string;
  model: string;
  color?: string;
  batteryService: string;
  batteryProductCode?: string;
  priceDate?: string;
  discount?: string;
  vfProgramCode?: string;
  dueDate?: string;
  vin?: string;
  payments: Pay[];
  /** W24: hàng bán kèm / quà tặng. */
  extras?: { kind: 'accessory' | 'gift'; productCode: string; qty: string; discount?: string }[];
  attachments?: { ref: string; name: string }[];
  approvalId?: string;
  priceBookId?: string;
  /** W34: người bán; trống = người tạo. */
  sellerId?: string;
  /** W47: trả góp (đơn vị trả góp + số tiền đơn vị đó trả). Không có = trả thẳng. */
  installment?: InstallmentIn;
}

/** W24: một dòng hàng bán kèm / quà trên đơn xe (lưu jsonb). */
export interface SaleExtra {
  kind: 'accessory' | 'gift';
  productCode: string;
  name: string;
  qty: string;
  unitPrice: string;
  discount: string;
  amount: string;
  vatRate: number;
  /** W43: phần ưu đãi không nằm ở ô "giảm": quà tặng (giá bán lẻ thường) hoặc bảng giá riêng thấp hơn giá thường. Tính vào ngưỡng duyệt. */
  hidden?: string;
}
/** W43 (thử nghiệm 09/12): tổng ưu đãi của hàng bán kèm + quà = giảm từng dòng + phần ẩn (quà, bảng giá thấp). */
export const extrasOffer = (list: readonly Pick<SaleExtra, 'discount' | 'hidden'>[]) => list.reduce((a, e) => a.plus(e.discount ?? '0').plus(e.hidden ?? '0'), new Decimal(0));
const STOCK_KINDS = ['part', 'accessory', 'external', 'battery'];

/** W24: kiểm và tính tiền hàng bán kèm / quà. Bán kèm theo giá bán lẻ ngày lấy giá; quà phải là mã đánh dấu quà, 0đ. */
async function priceExtras(tx: Tx, companyId: string, branchId: string, at: Date, list: NonNullable<VehicleSaleIn['extras']>, bookId?: string) {
  if (!list.length) return { extras: [] as SaleExtra[], total: new Decimal(0) };
  const codes = [...new Set(list.map((l) => l.productCode))];
  const found = await tx.select().from(items).where(and(eq(items.companyId, companyId), inArray(items.productCode, codes)));
  const prices = await pricesAt(tx, found.map((i) => i.id), { branchId, at, bookId });
  const normal = bookId ? await pricesAt(tx, found.map((i) => i.id), { branchId, at }) : prices;
  const out: SaleExtra[] = [];
  for (const l of list) {
    const it = found.find((i) => i.productCode === l.productCode);
    if (!it || !STOCK_KINDS.includes(it.kind)) throw new DomainError('EXTRA_ITEM_INVALID', `Mã ${l.productCode} không phải hàng trong kho (phụ tùng, phụ kiện, hàng ngoài).`);
    if (!it.active) throw new DomainError('ITEM_INACTIVE', `Mã ${l.productCode} đã ngừng bán.`);
    const qty = new Decimal(l.qty);
    if (qty.lte(0)) throw new DomainError('VALIDATION_FAILED', `Mã ${l.productCode}: số lượng phải lớn hơn 0.`);
    if (it.tracking === 'serial') throw new DomainError('EXTRA_ITEM_INVALID', `Mã ${l.productCode} quản lý theo serial: bán ở mục pin.`);
    if (l.kind === 'gift') {
      if (!it.isGift) throw new DomainError('GIFT_ITEM_INVALID', `Mã ${l.productCode} chưa được đánh dấu là quà tặng (Danh mục → Sửa → Quà tặng).`);
      // Kiểm tra 13/12 (vòng 6, lỗi 2): quà chưa có giá bán lẻ thì tính theo giá vốn lần nhập gần nhất (trước: coi là 0đ → tặng bao nhiêu
      // cũng không tính vào ưu đãi cần duyệt). Không có cả hai thì chặn.
      let unit = normal.get(it.id);
      if (!unit || unit.lte(0)) {
        const c = await tx.execute<{ u: string }>(sql`
          select (sl.value / sl.qty)::text u from stock_ledger sl join branches b on b.id = sl.branch_id join documents d on d.id = sl.doc_id
          where b.company_id = ${companyId} and sl.product_code = ${it.productCode} and sl.qty > 0 and sl.value > 0
            -- Kiểm tra 14/12 (vòng 22, lỗi 1): không lấy giá từ phiếu nhập đã hủy / chứng từ đảo (nhập quà giá 1đ rồi hủy phiếu → quà tính 1đ, né ngưỡng ưu đãi).
            and d.status <> 'cancelled' and d.reverses_id is null
          order by sl.txn_time desc limit 1`);
        unit = c.rows[0] ? new Decimal(c.rows[0].u) : undefined;
      }
      if (!unit || unit.lte(0)) throw new DomainError('GIFT_NO_VALUE', `Quà ${l.productCode} chưa có giá bán lẻ và chưa từng nhập kho có giá vốn: đặt giá ở Danh mục để tính giá trị ưu đãi.`);
      const worth = unit.mul(qty).toDecimalPlaces(0, Decimal.ROUND_HALF_UP);
      out.push({ kind: 'gift', productCode: it.productCode, name: it.name, qty: qty.toString(), unitPrice: '0', discount: '0', amount: '0', vatRate: it.vatRate ?? 10, hidden: worth.toFixed(0) });
      continue;
    }
    const price = prices.get(it.id);
    if (!price) throw new DomainError('PRICE_MISSING', `Mã ${l.productCode} chưa có giá bán lẻ.`);
    const gross = price.mul(qty).toDecimalPlaces(0, Decimal.ROUND_HALF_UP);
    const discount = money(l.discount ?? '0');
    if (discount.gt(gross)) throw new DomainError('DISCOUNT_INVALID', `Mã ${l.productCode}: giảm giá lớn hơn thành tiền.`);
    const below = Decimal.max(0, (normal.get(it.id) ?? price).minus(price).mul(qty).toDecimalPlaces(0, Decimal.ROUND_HALF_UP));
    out.push({ kind: 'accessory', productCode: it.productCode, name: it.name, qty: qty.toString(), unitPrice: price.toFixed(0), discount: discount.toFixed(0), amount: gross.minus(discount).toFixed(0), vatRate: it.vatRate ?? 10, hidden: below.toFixed(0) });
  }
  return { extras: out, total: out.reduce((a, e) => a.plus(e.amount), new Decimal(0)) };
}

/** W25: chương trình VinFast (chính sách claim DC) áp được cho mã xe vào ngày lấy giá. */
async function vfProgramFor(tx: Q, companyId: string, code: string, productCode: string, day: string) {
  const [pol] = await tx.select().from(claimPolicies).where(and(eq(claimPolicies.companyId, companyId), eq(claimPolicies.code, code)));
  if (!pol) throw new DomainError('VF_PROGRAM_NOT_FOUND', `Không có chương trình VinFast mã ${code}.`);
  if (pol.validFrom > day || (pol.validTo && pol.validTo < day)) throw new DomainError('VF_PROGRAM_EXPIRED', `Chương trình ${pol.name} không áp dụng ngày ${day}.`);
  if (pol.modelPrefix && !productCode.toUpperCase().startsWith(pol.modelPrefix.toUpperCase())) throw new DomainError('VF_PROGRAM_WRONG_MODEL', `Chương trình ${pol.name} không áp cho mã xe ${productCode}.`);
  return pol;
}

/** W25: các chương trình VinFast áp được cho mã xe vào ngày (cho ô chọn ở màn bán xe). */
export async function vfProgramsFor(q: Q, branchId: string, productCode: string, day: string) {
  const companyId = await companyOfBranch(q, branchId);
  const code = productCode.toUpperCase();
  const rows = await q
    .select({ code: claimPolicies.code, name: claimPolicies.name, amount: claimPolicies.amount, modelPrefix: claimPolicies.modelPrefix, validTo: claimPolicies.validTo })
    .from(claimPolicies)
    .where(and(eq(claimPolicies.companyId, companyId), lte(claimPolicies.validFrom, day), or(isNull(claimPolicies.validTo), gte(claimPolicies.validTo, day))));
  return rows.filter((r) => !r.modelPrefix || code.startsWith(r.modelPrefix.toUpperCase())).map((r) => ({ ...r, amount: new Decimal(r.amount).toFixed(0) }));
}

/**
 * W25: xe còn trong kho chi nhánh, chưa ghép đơn nào (bán được ngay): số khung, số máy, mã xe, màu, kho.
 * Màn bán xe lọc theo dòng xe + màu khách chọn, như DMS.
 */
export async function sellableVehicles(q: Q, branchId: string, productCode?: string) {
  const rows = await q.execute<{ serial: string; product_code: string; warehouse: string; engine_no: string | null; color: string | null; battery: string[] | null }>(sql`
    select sl.serial, sl.product_code, w.name as warehouse, su.engine_no, su.color, su.battery_serials as battery
    from stock_ledger sl
    join warehouses w on w.id = sl.warehouse_id
    join branches b on b.id = w.branch_id
    left join serial_units su on su.serial = sl.serial and su.company_id = b.company_id
    where w.branch_id = ${branchId} and w.kind not in ('in_transit', 'scrap') and sl.item_kind = 'vehicle' and sl.serial is not null
      ${productCode ? sql`and sl.product_code = ${productCode}` : sql``}
      and not exists (select 1 from vehicle_sales v where v.vin = sl.serial and v.status <> 'cancelled')
    group by sl.serial, sl.product_code, w.name, su.engine_no, su.color, su.battery_serials
    having sum(sl.qty) > 0
    order by sl.product_code, sl.serial`);
  return rows.rows.map((r) => ({ vin: r.serial, productCode: r.product_code, engineNo: r.engine_no, color: r.color, batterySerial: r.battery?.[0] ?? null, warehouse: r.warehouse }));
}

/**
 * W46 (anh dặn): màn Tìm xe xem xe ở chi nhánh khác cùng công ty (từng chi nhánh hoặc tất cả).
 * Chỉ thông tin xe (số khung, mã, màu, số máy, kho), không giá. Bán thì vẫn phải có quyền ở chi nhánh giữ xe.
 */
export async function sellableVehiclesAcross(q: Q, branchId: string, which: string) {
  const companyId = await companyOfBranch(q, branchId);
  const list = await q.select({ id: branches.id, name: branches.name }).from(branches).where(and(eq(branches.companyId, companyId), eq(branches.active, true))).orderBy(branches.name);
  const pick = which === 'all' ? list : list.filter((b) => b.id === which);
  if (!pick.length) throw new DomainError('BRANCH_NOT_FOUND', 'Không có chi nhánh này trong cửa hàng.', 404);
  const out = [];
  for (const b of pick) for (const v of await sellableVehicles(q, b.id)) out.push({ ...v, branchId: b.id, branchName: b.name });
  return out;
}

const endOfVnDay = (d: string) => {
  const [y, m, day] = d.split('-').map(Number);
  return vnToUtc(y!, m!, day!, 23, 59, 59);
};

async function lockSale(tx: Tx, branchId: string, id: string): Promise<Sale> {
  const [s] = await tx.select().from(vehicleSales).where(eq(vehicleSales.id, id)).for('update');
  if (!s || s.branchId !== branchId) throw new DomainError('VEHICLE_SALE_NOT_FOUND', 'Không tìm thấy đơn bán xe.', 404);
  return s;
}

/** W26 (anh dặn): số khai lên VinFast là giá bán xe cố định (xe + pin), CHƯA trừ khoản giảm nào; không có hàng bán kèm. */
const dmsTotal = (s: Sale) => new Decimal(s.listPrice).plus(s.batteryPrice);

const pendingApproval = (s: Sale) => s.needsApproval && !s.approvedBy;

/** Chốt đơn khi khách ngồi tại bàn: giá theo Ngày lấy giá, ưu đãi vượt ngưỡng chờ duyệt, thu cọc (nếu có), ghép số khung (nếu xe có sẵn). */
export async function createVehicleSale(db: Db, engine: PostingEngine, p: { id: string; branchId: string; userId: string; actor: string; canApprove: boolean; dto: VehicleSaleIn; now: Date }) {
  // eslint-disable-next-line complexity -- nợ kỹ thuật W51 (docs/no-ky-thuat.md)
  return db.transaction(async (tx) => {
    const old = await tx.query.vehicleSales.findFirst({ where: eq(vehicleSales.id, p.id) });
    if (old) {
      // Kiểm tra 13/12 (vòng 3, lỗi 7): cùng khóa gửi mà khác khách / khác xe → báo rõ, không trả đơn cũ như thể đã ghi đơn mới.
      if (old.branchId !== p.branchId || old.customerId !== p.dto.customerId || old.productCode !== p.dto.productCode)
        throw new DomainError('IDEMPOTENCY_CONFLICT', 'Lần bấm trước đã ghi một đơn khác với khóa này. Tải lại trang, xem đơn vừa ghi rồi mới lập đơn mới.', 409);
      // Kiểm tra 14/12 (QA lỗi 3): cùng khách, cùng xe nhưng đã sửa ưu đãi / tiền thu sau khi rớt mạng → báo, không coi như đã ghi theo nội dung mới.
      const payNow = p.dto.payments.reduce((a, x) => a.plus(money(x.amount)), new Decimal(0));
      if (old.status !== 'cancelled' && (!money(p.dto.discount ?? '0').eq(old.discount) || !payNow.eq(old.paid)))
        throw new DomainError('IDEMPOTENCY_CONFLICT', 'Lần bấm trước đã ghi đơn này với ưu đãi / số tiền thu khác. Tải lại trang, mở đơn vừa ghi để thu thêm hoặc sửa.', 409);
      // QA 14/12 vòng 7 (lỗi 6): đã đổi người bán → báo (doanh số, hoa hồng xe tính cho người cũ).
      if (p.dto.sellerId && old.salespersonId && old.salespersonId !== p.dto.sellerId)
        throw new DomainError('IDEMPOTENCY_CONFLICT', 'Lần bấm trước đã ghi đơn này cho người bán khác. Tải lại trang, mở đơn vừa ghi để sửa.', 409);
      // QA 14/12 vòng 6 (lỗi 10): cùng khách, cùng xe nhưng đã đổi trả thẳng ↔ trả góp (đơn vị, số tiền trả góp) hay hàng bán kèm / quà → báo.
      // Trước trả "đã ghi": đơn trên sổ vẫn trả thẳng (khách nợ toàn bộ), hay thiếu phụ kiện đã hứa với khách.
      const inst = p.dto.installment;
      const sameInst = inst ? old.paymentMode === 'installment' && old.financeCompanyId === inst.financeCompanyId && money(inst.amount).eq(old.financeAmount) : old.paymentMode !== 'installment';
      const exSig = (xs: readonly { kind: string; productCode: string; qty: string | number }[] = []) => {
        const m = new Map<string, Decimal>();
        for (const x of xs) m.set(`${x.kind}:${x.productCode.toUpperCase()}`, (m.get(`${x.kind}:${x.productCode.toUpperCase()}`) ?? new Decimal(0)).plus(x.qty));
        return [...m].map(([k, q]) => `${k}:${q.toString()}`).sort().join('|');
      };
      if (old.status !== 'cancelled' && (!sameInst || exSig(((old.extras ?? []) as SaleExtra[]).map((x) => ({ kind: x.kind, productCode: x.productCode, qty: x.qty }))) !== exSig(p.dto.extras)))
        throw new DomainError('IDEMPOTENCY_CONFLICT', 'Lần bấm trước đã ghi đơn này với cách trả (trả góp) / hàng bán kèm khác. Tải lại trang, mở đơn vừa ghi để sửa.', 409);
      return { sale: old, duplicate: true };
    }
    const companyId = await companyOfBranch(tx, p.branchId);
    const cust = await customerCard(tx, p.branchId, p.dto.customerId);
    if (!cust.phone) throw new DomainError('CUSTOMER_PHONE_REQUIRED', 'Khách mua xe phải có SĐT (DMS gửi OTP về số này).');

    const codes = [p.dto.productCode, ...(p.dto.batteryProductCode ? [p.dto.batteryProductCode] : [])];
    const found = await tx.select().from(items).where(and(eq(items.companyId, companyId), inArray(items.productCode, codes)));
    const veh = found.find((i) => i.productCode === p.dto.productCode);
    if (!veh || veh.kind !== 'vehicle') throw new DomainError('VEHICLE_ITEM_INVALID', `Mã ${p.dto.productCode} không phải xe trong danh mục.`);
    if (!veh.active) throw new DomainError('ITEM_INACTIVE', `Mã ${p.dto.productCode} đã ngừng bán.`);
    const bat = p.dto.batteryProductCode ? found.find((i) => i.productCode === p.dto.batteryProductCode) : undefined;
    if (p.dto.batteryProductCode && (!bat || bat.kind !== 'battery')) throw new DomainError('BATTERY_ITEM_INVALID', `Mã ${p.dto.batteryProductCode} không phải pin trong danh mục.`);

    const today = vnDay(p.now);
    const priceDate = p.dto.priceDate ?? today;
    if (priceDate > today) throw new DomainError('PRICE_DATE_FUTURE', 'Ngày lấy giá không được sau hôm nay.');
    const prices = await pricesAt(tx, found.map((i) => i.id), { branchId: p.branchId, at: endOfVnDay(priceDate) });
    const listPrice = prices.get(veh.id);
    if (!listPrice) throw new DomainError('PRICE_MISSING', `Mã ${veh.productCode} chưa có giá bán ngày ${priceDate}.`);
    const batteryPrice = bat ? prices.get(bat.id) : new Decimal(0);
    if (!batteryPrice) throw new DomainError('PRICE_MISSING', `Pin ${bat!.productCode} chưa có giá bán ngày ${priceDate}.`);
    // Lấy giá ngày cũ (lùi quá vài ngày) mà giá đó thấp hơn hôm nay: phần chênh như một khoản ưu đãi, cần quản lý duyệt.
    if (priceDate < vnDay(new Date(p.now.getTime() - VEHICLE_SALE_THRESHOLDS.priceDateBackDays * 86_400_000))) {
      const nowPrices = await pricesAt(tx, found.map((i) => i.id), { branchId: p.branchId, at: p.now });
      const nowTotal = (nowPrices.get(veh.id) ?? listPrice).plus(bat ? (nowPrices.get(bat.id) ?? batteryPrice) : 0);
      const gap = nowTotal.minus(listPrice.plus(batteryPrice));
      if (gap.gt(0))
        await requireApproval(tx, {
          branchId: p.branchId,
          userId: p.userId,
          canApprove: p.canApprove,
          approvalId: p.dto.approvalId,
          kind: 'price_date',
          amount: gap,
          summary: `Bán xe ${veh.productCode} lấy giá ngày ${priceDate}, thấp hơn giá hôm nay ${gap.toFixed(0)}đ`,
          code: 'PRICE_DATE_NEEDS_APPROVAL',
          message: `Giá ngày ${priceDate} thấp hơn giá hôm nay ${gap.toFixed(0)}đ: cần quản lý duyệt.`,
          now: p.now,
        });
    }
    const vatRate = veh.vatRate ?? VEHICLE_SALE_THRESHOLDS.defaultVat;
    // W25: chương trình giảm giá VinFast: phải còn hạn ngày lấy giá và áp cho mã xe này.
    const vfPolicy = p.dto.vfProgramCode ? await vfProgramFor(tx, companyId, p.dto.vfProgramCode, veh.productCode, priceDate) : null;
    const vfDiscount = vfPolicy ? new Decimal(vfPolicy.amount) : new Decimal(0);
    // W51 (tiêu chí 2.13): khách thuộc nhóm có bảng giá riêng → hàng bán kèm tự theo bảng đó khi người bán không chọn bảng.
    let extrasBook = p.dto.priceBookId;
    if (!extrasBook && p.dto.extras?.length && p.dto.customerId) {
      const [c] = await tx.select({ g: customers.groupName }).from(customers).where(eq(customers.id, p.dto.customerId));
      extrasBook = (await bookForGroup(tx, p.branchId, c?.g, endOfVnDay(priceDate))) ?? undefined;
    }
    const ex = await priceExtras(tx, companyId, p.branchId, endOfVnDay(priceDate), p.dto.extras ?? [], extrasBook);
    // W24: giảm giá dòng bán kèm cũng tính vào ngưỡng duyệt ưu đãi (không lách duyệt bằng cách giảm ở dòng bán kèm).
    // W43: tính cả giá trị quà tặng và phần bảng giá riêng thấp hơn giá thường (trước chỉ tính ô giảm → dồn ưu đãi vào quà / bảng giá để tự duyệt).
    const extrasDiscount = extrasOffer(ex.extras);
    let priced;
    try {
      priced = priceVehicle({ listPrice, batteryPrice, discount: money(p.dto.discount ?? '0'), vfDiscount, vatRate });
      if (extrasDiscount.gt(0)) priced = { ...priced, needsApproval: priced.needsApproval || money(p.dto.discount ?? '0').plus(extrasDiscount).gt(listPrice.mul(VEHICLE_SALE_THRESHOLDS.discountPct).div(100)) };
    } catch (e) {
      if (e instanceof RangeError) throw new DomainError('DISCOUNT_INVALID', e.message);
      throw e;
    }

    // W47: trả góp: đơn vị còn dùng; số tiền trả góp + tiền khách trả lúc chốt không vượt tổng đơn.
    const fin = p.dto.installment ? await financeCompanyOf(tx, p.branchId, p.dto.installment.financeCompanyId) : null;
    const finAmount = p.dto.installment ? money(p.dto.installment.amount) : new Decimal(0);
    const orderTotal = priced.total.plus(ex.total);
    const payNow = p.dto.payments.reduce((a, x) => a.plus(money(x.amount)), new Decimal(0));
    if (finAmount.gt(orderTotal)) throw new DomainError('FINANCE_OVER_TOTAL', `Số tiền trả góp ${finAmount.toFixed(0)}đ lớn hơn tổng đơn ${orderTotal.toFixed(0)}đ.`);
    if (finAmount.plus(payNow).gt(orderTotal))
      throw new DomainError('FINANCE_OVER_TOTAL', `Trả góp ${finAmount.toFixed(0)}đ + khách trả ${payNow.toFixed(0)}đ vượt tổng đơn ${orderTotal.toFixed(0)}đ.`);

    const [sale] = await tx
      .insert(vehicleSales)
      .values({
        id: p.id,
        branchId: p.branchId,
        customerId: p.dto.customerId,
        salespersonId: await sellerOf(tx, p.branchId, p.userId, p.dto.sellerId),
        productCode: veh.productCode,
        model: p.dto.model,
        color: p.dto.color ?? null,
        batteryService: p.dto.batteryService,
        batteryProductCode: bat?.productCode ?? null,
        priceDate,
        listPrice: listPrice.toFixed(0),
        batteryPrice: batteryPrice.toFixed(0),
        discount: money(p.dto.discount ?? '0').toFixed(0),
        vfPolicyId: vfPolicy?.id ?? null,
        vfDiscount: vfDiscount.toFixed(0),
        extras: ex.extras,
        extrasTotal: ex.total.toFixed(0),
        attachments: p.dto.attachments ?? [],
        total: priced.total.plus(ex.total).toFixed(0),
        vatRate,
        dueDate: p.dto.dueDate ?? null,
        paymentMode: fin ? 'installment' : 'full',
        financeCompanyId: fin?.id ?? null,
        financeAmount: finAmount.toFixed(0),
        financeContractNo: p.dto.installment?.contractNo?.trim() || null,
        needsApproval: priced.needsApproval,
        // Quản lý tự duyệt ưu đãi chỉ trong ngưỡng của quản lý; vượt thì chờ chủ đại lý (W10).
        // W40 (Gemini vòng 3): cấp duyệt tính cả giảm giá dòng bán kèm.
        approvedBy: priced.needsApproval && p.canApprove && (!needsOwner('vehicle_discount', money(p.dto.discount ?? '0').plus(extrasDiscount)) || (await hasBranchPermission(tx, p.userId, p.branchId, 'approve.owner'))) ? p.userId : null,
        createdBy: p.userId,
        createdAt: p.now,
        updatedAt: p.now,
      })
      .returning();
    let s = sale!;
    if (p.dto.vin) s = await assignVin(tx, s, p.dto.vin, p.now);
    let docNo: string | null = null;
    if (p.dto.payments.some((x) => money(x.amount).gt(0))) {
      const r = await collect(tx, engine, { docId: randomUUID(), sale: s, userId: p.userId, rows: p.dto.payments });
      s = r.sale;
      docNo = r.docNo;
    }
    await audit(tx, { actor: p.actor, action: 'create', entity: 'vehicle_sales', entityId: s.id, after: { total: s.total, discount: s.discount, needsApproval: s.needsApproval, ...(fin ? { installment: { financeCompany: fin.name, amount: finAmount.toFixed(0) } } : {}) } });
    await syncVehicleSaleAlerts(tx, p.branchId, p.now);
    return { sale: s, duplicate: false, paymentDocNo: docNo, pendingApproval: pendingApproval(s) };
  });
}

/** Thu cọc / tiền xe: vào ca của người thu; không thu quá tổng đơn. */
async function collect(tx: Tx, engine: PostingEngine, p: { docId: string; sale: Sale; userId: string; rows: Pay[] }) {
  const rows = p.rows.filter((r) => money(r.amount).gt(0));
  const sum = rows.reduce((a, r) => a.plus(money(r.amount)), new Decimal(0));
  const paid = new Decimal(p.sale.paid).plus(sum);
  if (paid.gt(p.sale.total)) throw new DomainError('PAID_TOO_MUCH', `Thu thêm ${sum.toFixed(0)}đ thì vượt tổng đơn ${new Decimal(p.sale.total).toFixed(0)}đ (đã thu ${new Decimal(p.sale.paid).toFixed(0)}đ).`);
  // W47: đơn trả góp: khách chỉ trả phần còn lại sau tiền đơn vị trả góp.
  if (paid.plus(p.sale.financeAmount).gt(p.sale.total))
    throw new DomainError('PAID_TOO_MUCH', `Đơn trả góp: đơn vị trả góp trả ${new Decimal(p.sale.financeAmount).toFixed(0)}đ, khách chỉ còn phải trả ${Decimal.max(0, new Decimal(p.sale.total).minus(p.sale.financeAmount).minus(p.sale.paid)).toFixed(0)}đ. Sửa số tiền trả góp nếu khách trả thêm.`);
  const lines: MoneyLine[] = tillRows(rows).map((r) => ({ account: r.method, amount: money(r.amount), memo: 'Thu tiền xe' }));
  lines.push(...(await depositLines(tx, { customerId: p.sale.customerId, rows, memo: 'Thu tiền xe: trừ tiền cọc còn lại' })));
  lines.push({ account: 'customer_deposit', partner: p.sale.customerId, amount: sum.neg(), memo: 'Thu tiền xe' });
  const doc = await engine.post({ id: p.docId, docType: 'TX', branchId: p.sale.branchId, createdBy: p.userId, stock: [], money: lines, payload: { vehicleSaleId: p.sale.id } }, tx);
  if (doc.duplicate) return { sale: p.sale, docNo: doc.doc.docNo, duplicate: true };
  await recordPayments(tx, {
    branchId: p.sale.branchId,
    userId: p.userId,
    docId: doc.doc.id,
    rows: tillRows(rows).map((r) => ({ direction: 'in', method: r.method, amount: money(r.amount), source: 'vehicle_sale', refId: p.sale.id, customerId: p.sale.customerId, bankRef: r.ref, bankAccountId: r.bankAccountId })),
  });
  const [s] = await tx.update(vehicleSales).set({ paid: paid.toFixed(0), updatedAt: new Date() }).where(eq(vehicleSales.id, p.sale.id)).returning();
  return { sale: s!, docNo: doc.doc.docNo, duplicate: false };
}

export async function payVehicleSale(db: Db, engine: PostingEngine, p: { key: string; saleId: string; branchId: string; userId: string; rows: Pay[]; now: Date }) {
  return db.transaction(async (tx) => {
    const s = await lockSale(tx, p.branchId, p.saleId);
    const [old] = await tx.select({ id: documents.id, docNo: documents.docNo, payload: documents.payload }).from(documents).where(eq(documents.id, p.key));
    if (old) {
      if ((old.payload as { vehicleSaleId?: string } | null)?.vehicleSaleId !== s.id) throw new DomainError('IDEMPOTENCY_CONFLICT', 'Khóa gửi trùng đã dùng cho chứng từ khác', 409);
      // QA 14/12 vòng 2 (lỗi 2): bấm lại sau rớt mạng mà đã sửa số tiền / cách trả → báo, không coi là đã thu theo số mới.
      const got = await tx.select({ method: payments.method, amount: payments.amount, bankRef: payments.bankRef, source: payments.source }).from(payments).where(and(eq(payments.docId, old.id), eq(payments.direction, 'in')));
      const sumBy = (xs: { method: string; amount: string | Decimal }[], m: string) => xs.filter((x) => x.method === m).reduce((a, x) => a.plus(x.amount), new Decimal(0));
      const want = tillRows(p.rows).map((r) => ({ method: r.method, amount: money(r.amount) }));
      if (!sumBy(got, 'cash').eq(sumBy(want, 'cash')) || !sumBy(got, 'bank').eq(sumBy(want, 'bank')))
        throw new DomainError('IDEMPOTENCY_CONFLICT', `Lần bấm trước đã thu phiếu ${old.docNo} với số tiền / cách trả khác. Tải lại đơn để xem số đã thu.`, 409);
      // QA 14/12 vòng 6 (lỗi 4): cùng số tiền nhưng đã sửa mã giao dịch chuyển khoản → báo.
      if (!sameBankRefs(got.filter((x) => x.source !== 'method_fix' && x.source !== 'cancel'), p.rows))
        throw new DomainError('IDEMPOTENCY_CONFLICT', `Lần bấm trước đã thu phiếu ${old.docNo} với mã giao dịch chuyển khoản khác. Tải lại đơn để xem mã đã ghi.`, 409);
      return { sale: s, docNo: old.docNo, duplicate: true };
    }
    if (s.status === 'cancelled' || s.status === 'delivered') throw new DomainError('VEHICLE_SALE_CLOSED', 'Đơn đã giao hoặc đã hủy: không thu thêm trên đơn này.');
    const r = await collect(tx, engine, { docId: p.key, sale: s, userId: p.userId, rows: p.rows });
    await syncVehicleSaleAlerts(tx, p.branchId, p.now);
    return r;
  });
}

/**
 * Ghép số khung: xe phải đang có trong kho của chi nhánh (không ở kho Đang chuyển), đúng mã xe của đơn,
 * chưa ghép cho đơn khác; nếu file Kho XMĐ cho thấy xe đang thuộc đại lý khác trên DMS (điều chuyển chưa duyệt) thì chặn.
 */
const colorKey = (c: string) => c.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const sameColor = (a: string, b: string) => {
  const x = colorKey(a);
  const y = colorKey(b);
  return x === y || x.includes(y) || y.includes(x);
};

async function assignVin(tx: Tx, s: Sale, vinIn: string, now: Date): Promise<Sale> {
  const vin = vinIn.trim().toUpperCase();
  // W40 (Gemini vòng 4): hai người ghép cùng một số khung cùng lúc → người sau chờ rồi thấy VIN_TAKEN (cùng khóa với nhận xe).
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'vin:' + vin}))`);
  const at = await whereIsSerial(tx, vin);
  if (!at || at.itemKind !== 'vehicle') throw new DomainError('VIN_NOT_IN_STOCK', `Số khung ${vin} không có trong kho.`);
  if (at.branchId !== s.branchId) throw new DomainError('VIN_OTHER_BRANCH', `Xe ${vin} đang ở chi nhánh khác: chuyển kho trước.`);
  const wh = await warehouseOf(tx, at.warehouseId);
  if (wh.kind === 'in_transit' || wh.kind === 'scrap') throw new DomainError('VIN_NOT_SELLABLE', `Xe ${vin} đang ở ${wh.name}.`);
  if (at.productCode !== s.productCode) throw new DomainError('VIN_WRONG_MODEL', `Xe ${vin} là mã ${at.productCode}, đơn bán mã ${s.productCode}.`);
  const [unit] = await tx.select().from(serialUnits).where(and(eq(serialUnits.companyId, wh.companyId), eq(serialUnits.serial, vin)));
  if (unit?.dmsDealerCode && wh.dealerCode && unit.dmsDealerCode !== wh.dealerCode)
    throw new DomainError('VIN_DMS_OTHER_DEALER', `Trên DMS xe ${vin} còn thuộc đại lý ${unit.dmsDealerCode}: chờ duyệt điều chuyển rồi mới bán.`);
  // W24: xe khác màu với màu đã chốt cho khách: không ghép (tránh giao nhầm màu).
  // W25: màu trên đơn là nhãn dễ hiểu "Xanh lá (Marble Green)", màu DMS có thể chỉ là "Marble Green": chứa nhau thì coi là cùng màu.
  if (unit?.color && s.color && !sameColor(unit.color, s.color))
    throw new DomainError('VIN_WRONG_COLOR', `Xe ${vin} màu ${unit.color}, đơn chốt màu ${s.color}.`);
  const [taken] = await tx
    .select({ id: vehicleSales.id })
    .from(vehicleSales)
    .where(and(eq(vehicleSales.vin, vin), sql`${vehicleSales.status} <> 'cancelled'`, sql`${vehicleSales.id} <> ${s.id}`));
  if (taken) throw new DomainError('VIN_TAKEN', `Xe ${vin} đã ghép cho đơn khác.`, 409);
  const [r] = await tx.update(vehicleSales).set({ vin, vinMatchedAt: now, warehouseId: wh.id, status: 'vin_matched', updatedAt: now }).where(eq(vehicleSales.id, s.id)).returning();
  return r!;
}

export async function matchVin(db: Db, p: { saleId: string; branchId: string; vin: string; actor: string; now: Date }) {
  return db.transaction(async (tx) => {
    const s = await lockSale(tx, p.branchId, p.saleId);
    if (s.status !== 'ordered' && s.status !== 'vin_matched') throw new DomainError('VEHICLE_SALE_CLOSED', 'Đơn đã giao hoặc đã hủy.');
    const r = await assignVin(tx, s, p.vin, p.now);
    await audit(tx, { actor: p.actor, action: 'match_vin', entity: 'vehicle_sales', entityId: s.id, before: { vin: s.vin }, after: { vin: r.vin } });
    await syncVehicleSaleAlerts(tx, p.branchId, p.now);
    return r;
  });
}

export async function approveVehicleSale(db: Db, p: { saleId: string; branchId: string; userId: string; actor: string }) {
  return db.transaction(async (tx) => {
    const s = await lockSale(tx, p.branchId, p.saleId);
    if (!pendingApproval(s)) throw new DomainError('NOTHING_TO_APPROVE', 'Đơn không chờ duyệt.');
    if (s.createdBy === p.userId) throw new DomainError('SELF_APPROVE', 'Không tự duyệt ưu đãi của đơn mình lập.', 403);
    const exDisc = extrasOffer((s.extras ?? []) as SaleExtra[]);
    // W43 (Gemini G1): người duyệt phải phụ trách bán xe (như mọi loại duyệt khác), không chỉ có quyền "duyệt quản lý".
    await assertApproveDomain(tx, { userId: p.userId, branchId: p.branchId, kind: 'vehicle_discount' });
    await assertApproveLevel(tx, { userId: p.userId, branchId: p.branchId, kind: 'vehicle_discount', amount: new Decimal(s.discount).plus(exDisc) });
    const [r] = await tx.update(vehicleSales).set({ approvedBy: p.userId, updatedAt: new Date() }).where(eq(vehicleSales.id, s.id)).returning();
    await audit(tx, { actor: p.actor, action: 'approve_discount', entity: 'vehicle_sales', entityId: s.id, after: { discount: s.discount } });
    return r!;
  });
}

/**
 * W47: đổi trả thẳng ↔ trả góp, đổi đơn vị trả góp / số tiền trả góp trên đơn chưa giao (VD ngân hàng duyệt vay ít hơn dự kiến).
 * Đã giao xe thì công nợ trả góp đã ghi: không đổi ở đây.
 */
export async function setInstallment(db: Db, p: { saleId: string; branchId: string; actor: string; installment: InstallmentIn | null; now: Date }) {
  return db.transaction(async (tx) => {
    const s = await lockSale(tx, p.branchId, p.saleId);
    if (s.status === 'delivered' || s.status === 'cancelled') throw new DomainError('VEHICLE_SALE_CLOSED', 'Đơn đã giao hoặc đã hủy: không đổi cách trả được.');
    const fin = p.installment ? await financeCompanyOf(tx, p.branchId, p.installment.financeCompanyId) : null;
    const amount = p.installment ? money(p.installment.amount) : new Decimal(0);
    const room = new Decimal(s.total).minus(s.paid);
    if (amount.gt(room)) throw new DomainError('FINANCE_OVER_TOTAL', `Khách đã trả ${new Decimal(s.paid).toFixed(0)}đ: trả góp tối đa ${room.toFixed(0)}đ.`);
    const v = { paymentMode: fin ? 'installment' : 'full', financeCompanyId: fin?.id ?? null, financeAmount: amount.toFixed(0), financeContractNo: p.installment?.contractNo?.trim() || null };
    const [r] = await tx.update(vehicleSales).set({ ...v, updatedAt: p.now }).where(eq(vehicleSales.id, s.id)).returning();
    await audit(tx, {
      actor: p.actor,
      action: 'set_installment',
      entity: 'vehicle_sales',
      entityId: s.id,
      before: { paymentMode: s.paymentMode, financeCompanyId: s.financeCompanyId, financeAmount: s.financeAmount, financeContractNo: s.financeContractNo },
      after: { ...v, financeCompany: fin?.name ?? null },
    });
    return r!;
  });
}

/** Giao xe: checklist, ảnh, chữ ký → xuất kho số khung, ghi doanh thu. Khách còn nợ chỉ khi quản lý cho phép. */
export async function deliverVehicleSale(
  db: Db,
  engine: PostingEngine,
  p: { key: string; saleId: string; branchId: string; userId: string; actor: string; canApprove: boolean; approvalId?: string; handover: { checklist: string[]; photos: string[]; signature: string }; now: Date },
) {
  // eslint-disable-next-line complexity -- nợ kỹ thuật W51 (docs/no-ky-thuat.md)
  return db.transaction(async (tx) => {
    const s = await lockSale(tx, p.branchId, p.saleId);
    if (s.status === 'delivered' && s.deliveryDocId === p.key) return { sale: s, duplicate: true };
    if (s.status !== 'vin_matched' || !s.vin) throw new DomainError('VEHICLE_SALE_NO_VIN', s.status === 'ordered' ? 'Chưa ghép số khung.' : 'Đơn đã giao hoặc đã hủy.');
    // Xe nhận tạm (quét lúc mất mạng / chưa có trên đơn giao hàng DMS) chưa có giá vốn: không giao cho tới khi có giá (W10).
    // W52 (anh dặn 16/12/2026): không phải chờ file DMS, gõ giá nhập ở phiếu nhập là giao được.
    const [stub] = await tx
      .select({ id: receiptLines.id })
      .from(receiptLines)
      .where(and(eq(receiptLines.serial, s.vin), eq(receiptLines.stub, true), eq(receiptLines.voided, false), isNull(receiptLines.stubResolvedAt)));
    if (stub) throw new DomainError('VIN_STUB_PENDING', `Xe ${s.vin} đang "nhận tạm", chưa có giá nhập. Vào Mua hàng → Nhập hàng, mở phiếu nhập xe này, gõ giá nhập rồi giao xe.`);
    if (pendingApproval(s)) throw new DomainError('VEHICLE_SALE_NEEDS_APPROVAL', 'Ưu đãi vượt ngưỡng chưa được quản lý duyệt.', 403);
    const total = new Decimal(s.total);
    const paid = new Decimal(s.paid);
    // W47: phần trả góp là công nợ của đơn vị trả góp, không phải khách nợ.
    const financed = new Decimal(s.financeAmount);
    if (financed.gt(0) && !s.financeCompanyId) throw new DomainError('FINANCE_COMPANY_MISSING', 'Đơn trả góp chưa chọn đơn vị trả góp.');
    if (paid.plus(financed).gt(total)) throw new DomainError('FINANCE_OVER_TOTAL', `Khách đã trả ${paid.toFixed(0)}đ + trả góp ${financed.toFixed(0)}đ vượt tổng đơn ${total.toFixed(0)}đ: sửa số tiền trả góp trước khi giao xe.`);
    const due = total.minus(paid).minus(financed);
    // Kiểm tra 14/12 (vòng 18, lỗi 1) rồi anh dặn lại (14/12 15:55): đơn có đơn vị trả góp thì KHÔNG cần duyệt khi giao xe;
    // phần trả góp là nợ của đơn vị trả góp, anh đòi sau. Chỉ phần KHÁCH còn nợ mới cần duyệt.
    // Kiểm tra 14/12 (vòng 18, lỗi 1) rồi anh dặn lại (14/12 15:55): đơn có đơn vị trả góp thì KHÔNG cần duyệt khi giao xe;
    // phần trả góp là nợ của đơn vị trả góp, anh đòi sau. Chỉ phần KHÁCH còn nợ mới cần duyệt.
    // (QA 14/12 lỗi 1 đã thêm duyệt khi chưa có số HĐ vay: gỡ ở vòng QA 2 vì trái lời anh.)
    if (due.gt(0))
      await requireApproval(tx, {
        branchId: p.branchId,
        userId: p.userId,
        canApprove: p.canApprove,
        approvalId: p.approvalId,
        kind: 'vehicle_debt',
        amount: due,
        summary: `Giao xe ${s.vin} khi khách còn nợ ${due.toFixed(0)}đ`,
        code: 'VEHICLE_SALE_NOT_PAID',
        message: `Khách còn ${due.toFixed(0)}đ: thu đủ hoặc quản lý cho nợ.`,
        now: p.now,
      });
    const at = await whereIsSerial(tx, s.vin);
    if (!at || at.branchId !== s.branchId) throw new DomainError('VIN_NOT_IN_STOCK', `Xe ${s.vin} không còn trong kho chi nhánh.`);
    // Kiểm tra 13/12 (vòng 7, lỗi 6): lúc ghép số khung đã chặn kho Đang chuyển / Kho xác; lúc giao kiểm lại (xe có thể đã bị chuyển kho sau khi ghép).
    const atWh = await warehouseOf(tx, at.warehouseId);
    if (atWh.kind === 'in_transit' || atWh.kind === 'scrap') throw new DomainError('VIN_NOT_SELLABLE', `Xe ${s.vin} đang ở ${atWh.name}: chuyển xe về Kho xe rồi giao.`);

    // W24/W26: hàng bán kèm xuất từ Kho phụ tùng; quà xuất từ Kho quà tặng (còn đủ), không thì từ Kho phụ tùng (quà nhập trước khi có Kho quà).
    // Bán kèm: doanh thu bán quầy + giá vốn; quà: chi phí đại lý chịu.
    const extras = (s.extras ?? []) as SaleExtra[];
    const extraStock: StockLine[] = [];
    const extraMoney: MoneyLine[] = [];
    if (extras.length) {
      const partsWh = await branchWarehouse(tx, s.branchId, 'main');
      const giftWh = await branchWarehouse(tx, s.branchId, 'gift');
      await lockStocks(tx, partsWh, [...new Set(extras.map((e) => e.productCode))].sort());
      await lockStocks(tx, giftWh, [...new Set(extras.map((e) => e.productCode))].sort());
      // W43 (Gemini G1): 2 dòng cùng mã (quà + bán kèm): dòng sau phải trừ phần dòng trước đã lấy (chưa ghi sổ) khi chọn kho.
      const taken = new Map<string, Decimal>();
      const accByRate = new Map<number, Decimal>();
      const left = async (wh: string, code: string) => (await qtyIn(tx, wh, code)).minus(taken.get(`${wh}|${code}`) ?? 0);
      for (const e of extras) {
        // W27: quà ưu tiên Kho quà tặng; hàng bán kèm ưu tiên Kho phụ tùng, không đủ mà Kho quà tặng đủ thì lấy Kho quà tặng.
        const inGift = (await left(giftWh, e.productCode)).gte(e.qty);
        const inParts = (await left(partsWh, e.productCode)).gte(e.qty);
        const from = e.kind === 'gift' ? (inGift ? giftWh : partsWh) : !inParts && inGift ? giftWh : partsWh;
        // W43 (Gemini G6): issueLines đọc tồn từ sổ (chưa trừ dòng trước của cùng đơn): tự kiểm phần còn lại sau các dòng trước.
        const rest = await left(from, e.productCode);
        if (rest.lt(e.qty)) throw new DomainError('STOCK_NOT_ENOUGH', `Mã ${e.productCode}: kho còn ${Decimal.max(rest, 0).toString()} sau các dòng trước của đơn, không đủ ${new Decimal(e.qty).toString()}.`);
        taken.set(`${from}|${e.productCode}`, (taken.get(`${from}|${e.productCode}`) ?? new Decimal(0)).plus(e.qty));
        const r = await issueLines(tx, from, e.productCode, new Decimal(e.qty));
        extraStock.push(...r.lines);
        const memo = e.kind === 'gift' ? `Quà tặng kèm xe: ${e.productCode}` : `Bán kèm xe: ${e.productCode}`;
        if (r.value.gt(0)) extraMoney.push({ account: e.kind === 'gift' ? 'dealer_expense' : 'cogs', amount: r.value, memo }, { account: 'inventory', amount: r.value.neg(), memo });
        if (e.kind === 'accessory' && new Decimal(e.amount).gt(0)) accByRate.set(e.vatRate, (accByRate.get(e.vatRate) ?? new Decimal(0)).plus(e.amount));
      }
      // Kiểm tra 14/12 (QA lỗi 8): thuế hàng bán kèm tính trên tổng từng thuế suất (như bán quầy, hóa đơn điện tử), không làm tròn từng dòng.
      for (const [rate, amt] of accByRate) {
        const n = amt.mul(100).div(100 + rate).toDecimalPlaces(0, Decimal.ROUND_HALF_UP);
        extraMoney.push({ account: 'revenue_retail', amount: n.neg(), memo: `Bán kèm xe (thuế ${rate}%)` });
        if (amt.minus(n).gt(0)) extraMoney.push({ account: 'vat_output', amount: amt.minus(n).neg(), memo: `Bán kèm xe (thuế ${rate}%)` });
      }
    }
    // W40 (Gemini vòng 4): đơn mua đứt pin → xuất luôn pin gắn với số khung này (nếu pin có trong kho chi nhánh), ghi giá vốn pin.
    if (s.batteryProductCode) {
      const [su] = await tx.select({ bs: serialUnits.batterySerials }).from(serialUnits).where(eq(serialUnits.serial, s.vin));
      let batteryOut = false;
      for (const bsn of su?.bs ?? []) {
        const b = await whereIsSerial(tx, bsn);
        if (!b || b.branchId !== s.branchId || b.itemKind !== 'battery' || b.productCode !== s.batteryProductCode) continue;
        extraStock.push({ warehouseId: b.warehouseId, itemKind: 'battery', productCode: b.productCode, serial: bsn, qty: new Decimal(-1), value: b.value.neg() });
        if (b.value.gt(0)) extraMoney.push({ account: 'cogs', amount: b.value, memo: `Giá vốn pin ${bsn}` }, { account: 'inventory', amount: b.value.neg(), memo: `Giá vốn pin ${bsn}` });
        batteryOut = true;
        break;
      }
      // Kiểm tra 13/12 (vòng 14, lỗi 1): pin nhận theo đơn giao hàng vào kho theo SỐ LƯỢNG (không theo serial), nên không thấy
      // serial pin của xe thì xuất 1 pin cùng mã theo số lượng: ưu tiên kho đang giữ xe, rồi các kho khác của chi nhánh.
      if (!batteryOut) {
        const whs = await tx
          .select({ id: warehouses.id, kind: warehouses.kind })
          .from(warehouses)
          .where(eq(warehouses.branchId, s.branchId));
        const order = whs.filter((w) => w.kind !== 'in_transit' && w.kind !== 'scrap').sort((a, b) => Number(b.id === at.warehouseId) - Number(a.id === at.warehouseId) || Number(b.kind === 'main') - Number(a.kind === 'main') || a.id.localeCompare(b.id));
        // Kiểm tra 14/12 (vòng 17, lỗi 1): khóa tồn pin ở mọi kho theo MỘT thứ tự cố định (id kho) trước khi chọn kho, để hai đơn giao
        // cùng lúc (xe ở hai kho khác nhau) không khóa chéo nhau rồi bị CSDL hủy một lệnh.
        for (const w of [...order].sort((a, b) => a.id.localeCompare(b.id))) await lockStocks(tx, w.id, [s.batteryProductCode]);
        for (const w of order) {
          const taken = extraStock.filter((l) => !l.serial && l.warehouseId === w.id && l.productCode === s.batteryProductCode).reduce((a, l) => a.plus(l.qty), new Decimal(0));
          if ((await qtyIn(tx, w.id, s.batteryProductCode)).plus(taken).lt(1)) continue;
          const r = await issueLines(tx, w.id, s.batteryProductCode, new Decimal(1));
          extraStock.push(...r.lines);
          if (r.value.gt(0)) extraMoney.push({ account: 'cogs', amount: r.value, memo: `Giá vốn pin ${s.batteryProductCode}` }, { account: 'inventory', amount: r.value.neg(), memo: `Giá vốn pin ${s.batteryProductCode}` });
          batteryOut = true;
          break;
        }
      }
      // Kiểm tra 13/12 (vòng 1, lỗi 6; anh bảo sửa): chi nhánh không còn pin mã này thì dừng, không ghi doanh thu pin mà không xuất pin.
      if (!batteryOut)
        throw new DomainError('BATTERY_NOT_IN_STOCK', `Đơn mua đứt pin ${s.batteryProductCode} nhưng kho chi nhánh không còn pin mã này (cũng không thấy pin theo serial của xe ${s.vin}). Nhập pin vào kho rồi mới giao xe.`);
    }
    const vehTotal = total.minus(s.extrasTotal);
    const net = vehTotal.mul(100).div(100 + s.vatRate).toDecimalPlaces(0, Decimal.ROUND_HALF_UP);
    const vat = vehTotal.minus(net);
    const lines: MoneyLine[] = [...extraMoney];
    if (paid.gt(0)) lines.push({ account: 'customer_deposit', partner: s.customerId, amount: paid, memo: 'Giao xe: trừ tiền khách đã trả' });
    if (due.gt(0)) lines.push({ account: 'ar_customer', partner: s.customerId, amount: due, memo: 'Giao xe: khách còn nợ' });
    if (financed.gt(0)) lines.push({ account: 'ar_finance', partner: s.financeCompanyId!, amount: financed, dmsRef: s.vin, memo: `Giao xe ${s.vin}: đơn vị trả góp còn nợ` });
    if (net.gt(0)) lines.push({ account: 'revenue_vehicle', amount: net.neg(), memo: 'Bán xe' });
    if (vat.gt(0)) lines.push({ account: 'vat_output', amount: vat.neg(), memo: 'Bán xe' });
    if (at.value.gt(0)) {
      lines.push({ account: 'cogs', amount: at.value, memo: 'Giá vốn xe' });
      lines.push({ account: 'inventory', amount: at.value.neg(), memo: 'Giá vốn xe' });
    }
    const doc = await engine.post(
      {
        id: p.key,
        docType: 'BX',
        branchId: s.branchId,
        createdBy: p.userId,
        stock: [{ warehouseId: at.warehouseId, itemKind: 'vehicle', productCode: at.productCode, serial: s.vin, qty: new Decimal(-1), value: at.value.neg() }, ...extraStock],
        money: lines,
        payload: { vehicleSaleId: s.id },
      },
      tx,
    );
    const [r] = await tx
      .update(vehicleSales)
      .set({ status: 'delivered', deliveredAt: p.now, deliveryDocId: doc.doc.id, cost: at.value.toFixed(0), handover: p.handover, updatedAt: p.now })
      .where(eq(vehicleSales.id, s.id))
      .returning();
    await audit(tx, { actor: p.actor, action: 'deliver', entity: 'vehicle_sales', entityId: s.id, after: { vin: s.vin, docNo: doc.doc.docNo, debt: due.toFixed(0), ...(financed.gt(0) ? { financeDebt: financed.toFixed(0) } : {}) } });
    await syncVehicleSaleAlerts(tx, p.branchId, p.now);
    return { sale: r!, duplicate: false, docNo: doc.doc.docNo };
  });
}

/** Hủy đơn chưa giao. `refund`: trả lại toàn bộ tiền đã thu (ra ca người hủy, theo hình thức đã thu); không thì tiền giữ ở Tiền cọc của khách. */
export async function cancelVehicleSale(
  db: Db,
  engine: PostingEngine,
  p: { key: string; saleId: string; branchId: string; userId: string; actor: string; reason: string; refund: boolean; refundBankRef?: string; now: Date },
) {
  return db.transaction(async (tx) => {
    const s = await lockSale(tx, p.branchId, p.saleId);
    // W22: bấm lại sau khi mạng rớt (cùng khóa / cùng lý do) → trả kết quả cũ, không báo lỗi.
    if (s.status === 'cancelled') {
      const [doc] = await tx.select({ docNo: documents.docNo, payload: documents.payload }).from(documents).where(eq(documents.id, p.key));
      // QA 14/12 vòng 5 (lỗi 1): khóa của chứng từ khác không phải "đã hủy đơn này"; bấm lại mà đổi "hoàn tiền" ↔ "giữ cọc" thì báo,
      // không trả "đã hủy" như thể đã làm theo lựa chọn mới (thu ngân đưa tiền cho khách mà sổ ghi giữ cọc, hoặc ngược lại).
      if (doc && (doc.payload as { vehicleSaleId?: string } | null)?.vehicleSaleId !== s.id) throw new DomainError('IDEMPOTENCY_CONFLICT', 'Khóa gửi trùng đã dùng cho chứng từ khác', 409);
      if (doc || s.cancelReason === p.reason) {
        if ((doc && !p.refund) || (!doc && p.refund && new Decimal(s.paid).gt(0)))
          throw new DomainError('IDEMPOTENCY_CONFLICT', doc ? `Đơn đã hủy và ĐÃ HOÀN tiền (phiếu ${doc.docNo}).` : 'Đơn đã hủy và tiền khách đã trả đang GIỮ Ở TIỀN CỌC (chưa hoàn). Muốn trả lại khách thì lập phiếu trả cọc.', 409);
        // QA 14/12 vòng 7 (lỗi 3): hoàn chuyển khoản mà đã sửa mã giao dịch hoàn → báo.
        if (doc && p.refundBankRef?.trim()) {
          const refs = await tx.select({ bankRef: payments.bankRef }).from(payments).where(and(eq(payments.docId, p.key), eq(payments.method, 'bank')));
          if (refs.some((x) => x.bankRef && refKey(x.bankRef) !== refKey(p.refundBankRef!)))
            throw new DomainError('IDEMPOTENCY_CONFLICT', `Đơn đã hủy, tiền hoàn ghi với mã ${refs[0]!.bankRef}. Mã sai thì sửa ở Sổ quỹ.`, 409);
        }
        return { sale: s, refundDocNo: doc?.docNo ?? null, duplicate: true };
      }
      throw new DomainError('VEHICLE_SALE_CANCELLED', 'Đơn đã hủy.');
    }
    if (s.status === 'delivered') throw new DomainError('VEHICLE_SALE_DELIVERED', 'Xe đã giao: làm phiếu trả xe, không hủy đơn.');
    let docNo: string | null = null;
    const paid = new Decimal(s.paid);
    let refunded = new Decimal(0);
    if (p.refund && paid.gt(0)) {
      const rows = await tx
        .select({ method: payments.method, account: payments.bankAccountId, s: sql<string>`sum(case when ${payments.direction} = 'in' then ${payments.amount} else -${payments.amount} end)` })
        .from(payments)
        // W22: tính cả dòng sửa hình thức (tiền mặt ↔ chuyển khoản) của các khoản thu đơn này: hoàn đúng hình thức thật.
        .where(
          or(
            and(eq(payments.refId, s.id), inArray(payments.source, ['vehicle_sale', 'vehicle_refund'])),
            and(eq(payments.source, 'method_fix'), sql`${payments.refId} in (select p2.id from payments p2 where p2.ref_id = ${s.id} and p2.source = 'vehicle_sale')`),
          ),
        )
        // Kiểm tra 14/12 (QA lỗi 2): tách theo tài khoản ngân hàng đã nhận: hoàn đúng tài khoản đó (trước: về tài khoản mặc định → số dư từng tài khoản lệch).
        .groupBy(payments.method, payments.bankAccountId);
      const back = rows.map((r) => ({ method: r.method, account: r.method === 'bank' ? r.account : null, amount: new Decimal(r.s) })).filter((r) => r.amount.gt(0));
      // Hoàn theo hình thức đã thu vào két; phần khách trả bằng tiền cọc cũ (W10) vẫn nằm ở Tiền cọc của khách.
      const backSum = back.reduce((a, b) => a.plus(b.amount), new Decimal(0));
      // W22: hoàn qua ngân hàng là một lần chuyển khoản mới: ghi mã giao dịch chuyển trả để đối chiếu sao kê.
      if (back.some((b) => b.method === 'bank') && (p.refundBankRef ?? '').trim().length < 6)
        throw new DomainError('REFUND_BANK_REF_REQUIRED', `Hoàn ${back.find((b) => b.method === 'bank')!.amount.toFixed(0)}đ qua chuyển khoản: chuyển cho khách xong, ghi mã giao dịch chuyển trả rồi hủy đơn.`);
      // Kiểm tra 13/12 (vòng 1, lỗi 2): hủy đơn hoàn tiền là tiền rời đại lý như phiếu trả cọc → quá ngưỡng quản lý thì chủ đại lý hủy
      // (trước: ai có quyền hủy đơn cũng hoàn được số tiền bất kỳ, lách ngưỡng của phiếu trả cọc).
      await assertApproveLevel(tx, { userId: p.userId, branchId: p.branchId, kind: 'deposit_refund', amount: backSum });
      refunded = backSum;
      if (backSum.gt(0)) {
        const lines: MoneyLine[] = [{ account: 'customer_deposit', partner: s.customerId, amount: backSum, memo: 'Hoàn tiền xe' }, ...back.map((b) => ({ account: b.method, amount: b.amount.neg(), memo: 'Hoàn tiền xe' }))];
        const doc = await engine.post({ id: p.key, docType: 'HX', branchId: s.branchId, createdBy: p.userId, stock: [], money: lines, payload: { vehicleSaleId: s.id, reason: p.reason } }, tx);
        const out: PaymentIn[] = back.map((b) => ({ direction: 'out', method: b.method, amount: b.amount, source: 'vehicle_refund', refId: s.id, customerId: s.customerId, note: p.reason, bankRef: b.method === 'bank' ? p.refundBankRef!.trim() : undefined, bankAccountId: b.account ?? undefined }));
        await recordPayments(tx, { branchId: s.branchId, userId: p.userId, docId: doc.doc.id, rows: out });
        docNo = doc.doc.docNo;
      }
    }
    const [r] = await tx
      .update(vehicleSales)
      .set({ status: 'cancelled', cancelReason: p.reason, paid: p.refund ? '0' : s.paid, updatedAt: p.now })
      .where(eq(vehicleSales.id, s.id))
      .returning();
    await audit(tx, { actor: p.actor, action: 'cancel', entity: 'vehicle_sales', entityId: s.id, before: snapshot(s), after: { status: 'cancelled', reason: p.reason, refund: p.refund, docNo } });
    await syncVehicleSaleAlerts(tx, p.branchId, p.now);
    // W43 (Gemini G3): phần đã trả không qua quầy của đơn (tiền cọc cũ, trả nợ trước khi nhận lại xe) không hoàn ở đây mà giữ ở tiền cọc
    // của khách: báo rõ số này để màn hình không nói "đã trả lại toàn bộ".
    const keptAsDeposit = p.refund ? Decimal.max(paid.minus(refunded), 0).toFixed(0) : '0';
    return { sale: r!, refundDocNo: docNo, refunded: refunded.toFixed(0), keptAsDeposit };
  });
}

/**
 * Nhận lại xe đã giao (W10): giao nhầm xe, sai khách, khách trả xe ngay… Hủy chứng từ giao xe (BX) bằng chứng từ đảo:
 * xe về lại kho, doanh thu và giá vốn đảo, tiền khách đã trả về lại Tiền cọc của khách, phần nợ xóa. Đơn về "đã ghép số khung":
 * giao lại, đổi xe, hoặc hủy đơn (hoàn tiền / giữ cọc) như đơn chưa giao. Xe đã vào đợt claim DC thì mở lại đợt trước.
 * DMS: PM không ghi DMS; người khai làm thủ tục trả xe / hủy hóa đơn trên DMS và phần mềm hóa đơn.
 */
export async function returnDelivery(db: Db, engine: PostingEngine, p: { key: string; saleId: string; branchId: string; userId: string; actor: string; reason: string; now: Date }) {
  return db.transaction(async (tx) => {
    const s = await lockSale(tx, p.branchId, p.saleId);
    const [again] = await tx.select({ id: documents.id, branchId: documents.branchId, reversesId: documents.reversesId }).from(documents).where(eq(documents.id, p.key));
    // Kiểm tra 13/12 (vòng 8, lỗi 5): khóa trùng chỉ coi là "đã nhận lại" khi đúng là chứng từ đảo của chi nhánh này.
    if (again && (again.branchId !== p.branchId || !again.reversesId)) throw new DomainError('IDEMPOTENCY_CONFLICT', 'Khóa gửi trùng đã dùng cho chứng từ khác', 409);
    if (again) {
      // QA 14/12 vòng 5 (lỗi 8): chứng từ đảo của đơn KHÁC (khóa dùng lại) không phải "đã nhận lại xe của đơn này".
      const [orig] = await tx.select({ payload: documents.payload }).from(documents).where(eq(documents.id, again.reversesId!));
      if ((orig?.payload as { vehicleSaleId?: string } | null)?.vehicleSaleId !== s.id) throw new DomainError('IDEMPOTENCY_CONFLICT', 'Khóa gửi trùng đã dùng cho chứng từ khác', 409);
      return { sale: s, duplicate: true };
    }
    if (s.status !== 'delivered' || !s.deliveryDocId) throw new DomainError('VEHICLE_SALE_NOT_DELIVERED', 'Chỉ nhận lại xe của đơn đã giao.');
    const [inBatch] = await tx
      .select({ no: claimBatches.batchNo })
      .from(claimBatchLines)
      .innerJoin(claimBatches, eq(claimBatches.id, claimBatchLines.batchId))
      .where(and(eq(claimBatchLines.vehicleSaleId, s.id), eq(claimBatchLines.included, true), sql`${claimBatches.status} <> 'cancelled'`));
    // Kiểm tra 13/12 (vòng 3, lỗi 4): chặn cả đợt NHÁP / bị từ chối (trước chỉ chặn đợt đã tạo hồ sơ trở đi → xe nhận lại vẫn nằm trong đợt, gửi claim được).
    // W47: đơn vị trả góp đã chuyển tiền cho xe này: hủy phiếu tiền về (hoặc xử lý với đơn vị trả góp) trước khi nhận lại xe.
    if ((await financeCollectedFor(tx, s.id)).gt(0)) throw new DomainError('VEHICLE_SALE_FINANCE_PAID', 'Đơn vị trả góp đã chuyển tiền cho xe này: hủy phiếu tiền trả góp về trước rồi mới nhận lại xe.');
    if (inBatch) throw new DomainError('VEHICLE_SALE_IN_CLAIM', `Xe đang nằm trong đợt claim DC ${inBatch.no}: bỏ tick xe này ở đợt claim trước (đợt đã gửi thì mở lại đợt).`);
    // W43 (Gemini H2): cùng khóa nợ khách với phiếu thu nợ (postVoucher): đang thu nợ đúng lúc nhận lại xe thì làm lần lượt.
    if (s.customerId) await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'debt:' + s.customerId}))`);
    // Kiểm tra 13/12 (vòng 7, lỗi 5): nhận lại xe xóa khoản nợ đã ghi lúc giao. Giao xe cho nợ quá ngưỡng phải chủ đại lý duyệt,
    // nên xóa khoản nợ đó cũng xét cùng ngưỡng (trước: ai có quyền hủy đơn cũng xóa được khoản nợ bất kỳ bằng "nhận lại xe").
    const [owedAtDelivery] = await tx.select({ s: sql<string>`coalesce(sum(${moneyLedger.amount}), 0)` }).from(moneyLedger).where(and(eq(moneyLedger.docId, s.deliveryDocId), eq(moneyLedger.account, 'ar_customer')));
    await assertApproveLevel(tx, { userId: p.userId, branchId: p.branchId, kind: 'vehicle_debt', amount: new Decimal(owedAtDelivery!.s) });
    const rev = await engine.cancel({ id: p.key, docId: s.deliveryDocId, reason: `Nhận lại xe ${s.vin}: ${p.reason}`, by: p.userId }, tx);
    // W40 (Gemini vòng 3): khách đã trả bớt nợ của lần giao này thì sau khi đảo, nợ khách thành âm (cửa hàng giữ tiền khách).
    // Chuyển phần đó thành tiền khách đã trả của đơn (GC) để hủy đơn thì hoàn đủ, giao lại thì không tính nợ lần nữa.
    const [ar] = await tx.select({ s: sql<string>`coalesce(sum(${moneyLedger.amount}), 0)` }).from(moneyLedger).where(and(eq(moneyLedger.account, 'ar_customer'), eq(moneyLedger.partner, s.customerId)));
    const credit = Decimal.min(new Decimal(ar!.s).neg(), new Decimal(s.total).minus(s.paid).minus(s.financeAmount));
    let paid = new Decimal(s.paid);
    if (credit.gt(0)) {
      await engine.post({ id: randomUUID(), docType: 'GC', branchId: p.branchId, createdBy: p.userId, stock: [],
        money: [{ account: 'ar_customer', partner: s.customerId, amount: credit, memo: `Nhận lại xe ${s.vin}: tiền khách đã trả nợ` }, { account: 'customer_deposit', partner: s.customerId, amount: credit.neg(), memo: `Nhận lại xe ${s.vin}: giữ làm tiền khách đã trả của đơn` }],
        payload: { saleId: s.id } }, tx);
      paid = paid.plus(credit);
    }
    const [r] = await tx
      .update(vehicleSales)
      .set({ status: 'vin_matched', deliveredAt: null, deliveryDocId: null, handover: null, paid: paid.toFixed(0), updatedAt: p.now })
      .where(eq(vehicleSales.id, s.id))
      .returning();
    await audit(tx, { actor: p.actor, action: 'return_delivery', entity: 'vehicle_sales', entityId: s.id, after: { reason: p.reason, vin: s.vin, reversal: rev.doc.docNo } });
    await syncVehicleSaleAlerts(tx, p.branchId, p.now);
    return { sale: r!, duplicate: false, reversalNo: rev.doc.docNo };
  });
}

/** Bảng chép sang form Tạo mới đơn hàng XMĐ & Pin (3 bước), tên ô theo Từ điển trường DMS. Có nút chép từng ô ở giao diện. */
export async function dmsCopy(q: Q, branchId: string, saleId: string) {
  const [s] = await q.select().from(vehicleSales).where(eq(vehicleSales.id, saleId));
  if (!s || s.branchId !== branchId) throw new DomainError('VEHICLE_SALE_NOT_FOUND', 'Không tìm thấy đơn bán xe.', 404);
  const [c] = await q.select().from(customers).where(eq(customers.id, s.customerId));
  const [sp] = s.salespersonId ? await q.select({ name: users.fullName }).from(users).where(eq(users.id, s.salespersonId)) : [];
  const [vp] = s.vfPolicyId ? await q.select({ name: claimPolicies.name }).from(claimPolicies).where(eq(claimPolicies.id, s.vfPolicyId)) : [];
  const vfName = vp?.name;
  // W40 (Gemini vòng 3): khách đã lưu riêng Tỉnh / Phường thì chép đúng ô đó; chưa có thì mới tách từ địa chỉ.
  const addr = toTwoLevelAddress(c!.address ?? '');
  const d = (iso: string | null) => (iso ? iso.split('-').reverse().join('/') : '');
  const f = (key: DmsFieldKey, value: string | null | undefined) => ({ key, label: dmsLabel(key), value: value ?? '' });
  const steps = [
    {
      title: 'Bước 1: Khách hàng (khách đọc OTP, soát tên, CCCD, địa chỉ: DMS chỉ cho sửa khách một lần)',
      fields: [
        f('customerPhone', c!.phone),
        f('customerName', c!.name),
        f('customerIdNo', c!.idNo),
        f('customerBirthDate', d(c!.birthDate)),
        f('customerGender', c!.gender),
        f('customerProvince', c!.province || addr.province),
        f('customerWard', c!.ward || addr.ward),
        f('customerAddress', c!.province || c!.ward ? c!.address : addr.street),
      ],
    },
    {
      title: 'Bước 2: Xe và dịch vụ pin',
      fields: [f('priceDate', d(s.priceDate)), f('model', s.model), f('productCode', s.productCode), f('exteriorColor', s.color), f('batteryService', s.batteryService), f('salesperson', sp?.name)],
    },
    {
      title: vfName ? `Bước 3: Tiền (chương trình VinFast: ${vfName}, giảm ${new Decimal(s.vfDiscount).toFixed(0).replace(/\B(?=(\d{3})+(?!\d))/g, '.')}đ — chọn đúng chương trình này trên DMS)` : 'Bước 3: Tiền',
      // W26: khai giá bán xe cố định, chưa trừ giảm giá (giảm VinFast, giảm cửa hàng chỉ ghi ở PM).
      fields: [f('deposit', new Decimal(s.paid).toFixed(0)), f('totalAmount', dmsTotal(s).toFixed(0))],
    },
  ];
  const later = s.batteryPrice !== '0' ? [{ title: 'Sau khi Ghép xe: Điều chỉnh hóa đơn (xe bán kèm pin), Gửi đến VF', fields: [f('batterySaleAmount', new Decimal(s.batteryPrice).toFixed(0))] }] : [];
  return { saleId: s.id, addressNeedsCheck: addr.needsCheck, steps: [...steps, ...later] };
}

/** `mineOnly` (kiểm tra 13/12, vòng 1 lỗi 5): tắt cờ "xem giao dịch nhân viên khác" → chỉ đơn mình lập hoặc mình là người bán. */
export async function listVehicleSales(q: Q, branchId: string, o: { status?: string; days?: number; now: Date; mineOnly?: string }) {
  const since = new Date(o.now.getTime() - (o.days ?? 60) * 86_400_000);
  const conds = [eq(vehicleSales.branchId, branchId), or(gte(vehicleSales.createdAt, since), inArray(vehicleSales.status, ['ordered', 'vin_matched']))!];
  if (o.status) conds.push(sql`${vehicleSales.status} = ${o.status}`);
  if (o.mineOnly) conds.push(or(eq(vehicleSales.createdBy, o.mineOnly), eq(vehicleSales.salespersonId, o.mineOnly))!);
  const rows = await q
    .select({ s: vehicleSales, customerName: customers.name, customerPhone: customers.phone })
    .from(vehicleSales)
    .innerJoin(customers, eq(customers.id, vehicleSales.customerId))
    .where(and(...conds))
    .orderBy(desc(vehicleSales.createdAt));
  return rows.map(({ s, ...c }) => ({ ...s, ...c, due: new Decimal(s.total).minus(s.paid).minus(s.financeAmount).toFixed(0), pendingApproval: pendingApproval(s) }));
}

/** Một đơn (màn hình chi tiết): như dòng danh sách. */
export async function getVehicleSale(q: Q, branchId: string, id: string, mineOnly?: string) {
  const [r] = await q
    .select({ s: vehicleSales, customerName: customers.name, customerPhone: customers.phone })
    .from(vehicleSales)
    .innerJoin(customers, eq(customers.id, vehicleSales.customerId))
    .where(and(eq(vehicleSales.branchId, branchId), eq(vehicleSales.id, id)));
  if (!r || (mineOnly && r.s.createdBy !== mineOnly && r.s.salespersonId !== mineOnly)) throw new DomainError('VEHICLE_SALE_NOT_FOUND', 'Không tìm thấy đơn bán xe.', 404);
  const { s, ...c } = r;
  // W24: số máy cạnh số khung (đối chiếu tem trên xe, tránh nhầm).
  const [u] = s.vin ? await q.select({ engineNo: serialUnits.engineNo }).from(serialUnits).where(eq(serialUnits.serial, s.vin)).limit(1) : [];
  // W47: trả góp: tên đơn vị, tiền đơn vị đã chuyển về; "khách còn phải trả" không tính phần trả góp.
  const [fc] = s.financeCompanyId ? await q.select({ name: financeCompanies.name }).from(financeCompanies).where(eq(financeCompanies.id, s.financeCompanyId)) : [];
  const financeCollected = s.financeCompanyId ? await financeCollectedFor(q, s.id) : new Decimal(0);
  return {
    ...s,
    ...c,
    engineNo: u?.engineNo ?? null,
    due: new Decimal(s.total).minus(s.paid).minus(s.financeAmount).toFixed(0),
    financeCompanyName: fc?.name ?? null,
    financeCollected: financeCollected.toFixed(0),
    pendingApproval: pendingApproval(s),
  };
}

/** W24: xe trong kho chi nhánh đúng mã của đơn, chưa ghép đơn khác: chọn từ danh sách (số khung + số máy + kho), không gõ. */
export async function vinCandidates(q: Q, branchId: string, saleId: string) {
  const s = await getVehicleSale(q, branchId, saleId);
  const rows = await q.execute<{ serial: string; warehouse_id: string; warehouse: string; engine_no: string | null; color: string | null }>(sql`
    select sl.serial, sl.warehouse_id, w.name as warehouse, su.engine_no, su.color
    from stock_ledger sl
    join warehouses w on w.id = sl.warehouse_id
    left join serial_units su on su.serial = sl.serial
    where w.branch_id = ${branchId} and w.kind not in ('in_transit', 'scrap') and sl.product_code = ${s.productCode} and sl.serial is not null
      and not exists (select 1 from vehicle_sales v where v.vin = sl.serial and v.status <> 'cancelled' and v.id <> ${s.id})
    group by sl.serial, sl.warehouse_id, w.name, su.engine_no, su.color
    having sum(sl.qty) > 0
    order by sl.serial`);
  return rows.rows.map((r) => ({ vin: r.serial, engineNo: r.engine_no, color: r.color, warehouse: r.warehouse }));
}

/** W24: gắn thêm tài liệu chương trình VinFast (ảnh / PDF đã tải lên) vào đơn chưa hủy. */
export async function attachToSale(db: Db, p: { saleId: string; branchId: string; actor: string; file: { ref: string; name: string } }) {
  return db.transaction(async (tx) => {
    const s = await lockSale(tx, p.branchId, p.saleId);
    if (s.status === 'cancelled') throw new DomainError('VEHICLE_SALE_CANCELLED', 'Đơn đã hủy.');
    const list = (s.attachments ?? []) as { ref: string; name: string }[];
    if (list.some((a) => a.ref === p.file.ref)) return s;
    if (list.length >= 10) throw new DomainError('VALIDATION_FAILED', 'Mỗi đơn tối đa 10 tài liệu.');
    const [r] = await tx.update(vehicleSales).set({ attachments: [...list, p.file], updatedAt: new Date() }).where(eq(vehicleSales.id, s.id)).returning();
    await audit(tx, { actor: p.actor, action: 'attach', entity: 'vehicle_sales', entityId: s.id, after: p.file });
    return r!;
  });
}

// ---------------------------------------------------------------- file DMS, cảnh báo

/** File Đơn hàng XMĐ & Pin về: ghép đơn (số khung, rồi SĐT + Mẫu xe + ngày), điền Mã đơn hàng, trạng thái, ngày hóa đơn, ngày giao. */
export async function syncVehicleSalesFromDms(tx: Tx, branchId: string, now: Date) {
  const since = new Date(now.getTime() - 120 * 86_400_000);
  const sales = await tx
    .select({ s: vehicleSales, phone: customers.phone })
    .from(vehicleSales)
    .innerJoin(customers, eq(customers.id, vehicleSales.customerId))
    .where(and(eq(vehicleSales.branchId, branchId), or(gte(vehicleSales.createdAt, since), isNotNull(vehicleSales.dmsSoCode))));
  const orders = await tx.select().from(dmsSalesOrders).where(eq(dmsSalesOrders.branchId, branchId));
  const pairs = matchDmsOrders(
    sales.map(({ s, phone }) => ({ id: s.id, status: s.status, phone, model: s.model, vin: s.vin, createdAt: s.createdAt, dmsSoCode: s.dmsSoCode })),
    orders.map((o) => ({ dmsSoCode: o.dmsSoCode, customerPhone: o.customerPhone, model: o.model, vin: o.vin, dmsCreatedAt: o.dmsCreatedAt })),
  );
  const byCode = new Map(orders.map((o) => [o.dmsSoCode, o]));
  let linked = 0;
  for (const { s } of sales) {
    const code = pairs.get(s.id);
    const o = code ? byCode.get(code) : undefined;
    if (!o) continue;
    if (!s.dmsSoCode) linked++;
    await tx
      .update(vehicleSales)
      .set({ dmsSoCode: o.dmsSoCode, dmsStatus: o.dmsStatus, dmsInvoicedAt: o.invoicedAt, dmsDeliveredAt: o.deliveredAt, dmsSeenAt: now })
      .where(eq(vehicleSales.id, s.id));
  }
  await syncVehicleSaleAlerts(tx, branchId, now);
  return linked;
}

export async function syncVehicleSaleAlerts(tx: Tx, branchId: string, now: Date) {
  const [b] = await tx.select().from(branches).where(eq(branches.id, branchId));
  const since = new Date(now.getTime() - 120 * 86_400_000);
  const sales = await tx
    .select()
    .from(vehicleSales)
    .where(and(eq(vehicleSales.branchId, branchId), or(gte(vehicleSales.createdAt, since), inArray(vehicleSales.status, ['ordered', 'vin_matched']))));
  const orders = await tx.select().from(dmsSalesOrders).where(eq(dmsSalesOrders.branchId, branchId));
  const byCode = new Map(orders.map((o) => [o.dmsSoCode, o]));
  const dec = (v: string | null) => (v === null ? null : new Decimal(v));
  const current = vehicleSaleAlerts({
    sales: sales.map((s) => {
      const o = s.dmsSoCode ? byCode.get(s.dmsSoCode) : undefined;
      return {
        id: s.id,
        status: s.status,
        model: s.model,
        createdAt: s.createdAt,
        vin: s.vin,
        // W24: tổng trên DMS chỉ có xe + pin, không có hàng bán kèm. W25: và chưa trừ chương trình VinFast.
        total: dmsTotal(s),
        // W26: không khai ưu đãi lên DMS.
        discount: new Decimal(0),
        batteryService: s.batteryService,
        paid: new Decimal(s.paid),
        financed: new Decimal(s.financeAmount),
        dueDate: s.dueDate,
        vinMatchedAt: s.vinMatchedAt,
        batteryPrice: new Decimal(s.batteryPrice),
        dmsSoCode: s.dmsSoCode,
        dmsInvoicedAt: s.dmsInvoicedAt,
        dms: o ? { vin: o.vin, totalAmount: dec(o.totalAmount), dealerDiscount: dec(o.dealerDiscount), batteryService: o.batteryService } : null,
      };
    }),
    dmsOrders: orders.map((o) => ({ dmsSoCode: o.dmsSoCode, dmsCreatedAt: o.dmsCreatedAt, dmsStatus: o.dmsStatus })),
    alertsFrom: b!.dmsAlertsFrom,
    now,
  });
  await syncAlerts(tx, { branchId, codes: VEHICLE_SALE_ALERTS, current, now, resolvedBy: 'tự động (bán xe / file Đơn hàng XMĐ & Pin)' });
}

export const newKey = () => randomUUID();
