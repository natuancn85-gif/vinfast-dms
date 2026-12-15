/**
 * T08 / QT-04 — luật thuần của bán xe: tính tiền, ghép đơn DMS, so lệch, cảnh báo. Không đọc CSDL.
 */
import { Decimal, vnDay, type AlertDto as Alert } from '@vin/shared';
import { splitVat } from '../../cash/index.js';

/** Ngưỡng BẢN TẠM (chưa có file T08). */
export const VEHICLE_SALE_THRESHOLDS = {
  /** Ưu đãi đại lý quá % giá xe → quản lý duyệt. */
  discountPct: 5,
  /** TẠM: lấy giá lùi quá số ngày này (và giá cũ thấp hơn) thì cần quản lý duyệt. */
  priceDateBackDays: 3,
  /** Đơn PM quá số giờ chưa thấy trên file DMS → SALE_NOT_IN_DMS. */
  notInDmsHours: 36,
  /** Ghép đơn theo SĐT + mẫu xe: ngày tạo trên DMS lệch ngày chốt đơn PM tối đa (ngày). */
  matchWindowDays: 1,
  /** Đã thu đủ mà chưa giao quá số ngày → PAID_NOT_DELIVERED. */
  paidNotDeliveredDays: 3,
  /** Xe bán kèm pin đã ghép số khung mà DMS chưa xuất hóa đơn quá số ngày → MAX_ADJ_NOT_APPROVED. */
  maxAdjDays: 3,
  defaultVat: 10,
} as const;

export const VEHICLE_SALE_ALERTS = ['SALE_NOT_IN_DMS', 'DMS_SALE_NOT_IN_APP', 'SALE_DMS_MISMATCH', 'MAX_ADJ_NOT_APPROVED', 'DEPOSIT_DUE', 'PAID_NOT_DELIVERED'] as const;

const DAY = 86_400_000;

export interface VehiclePrice {
  total: Decimal;
  net: Decimal;
  vat: Decimal;
  needsApproval: boolean;
}

/**
 * Tổng = giá gốc VinFast (xe + pin xe MAX) − giảm theo chương trình VinFast (W25) − giảm của cửa hàng; tách thuế theo thuế suất của xe.
 * Ngưỡng duyệt chỉ tính phần cửa hàng giảm (phần VinFast giảm thì VinFast trả lại qua claim).
 */
export function priceVehicle(p: { listPrice: Decimal; batteryPrice: Decimal; discount: Decimal; vfDiscount?: Decimal; vatRate: number }): VehiclePrice {
  const gross = p.listPrice.plus(p.batteryPrice);
  const vf = p.vfDiscount ?? new Decimal(0);
  if (vf.lt(0) || vf.gt(p.listPrice)) throw new RangeError('Giảm giá chương trình VinFast lớn hơn giá xe.');
  if (p.discount.lt(0) || p.discount.plus(vf).gt(gross)) throw new RangeError('Ưu đãi không hợp lệ.');
  const total = gross.minus(vf).minus(p.discount);
  const { net, vat } = splitVat(total, p.vatRate);
  return { total, net, vat, needsApproval: p.discount.gt(p.listPrice.mul(VEHICLE_SALE_THRESHOLDS.discountPct).div(100)) };
}

/** W25: dòng xe trên PM ("Feliz 2025", tách từ tên phiên bản) và Mẫu xe trên DMS có thể viết khác nhau: so phần chữ số, chứa nhau là cùng mẫu. */
export function sameModel(a: string | null | undefined, b: string | null | undefined) {
  const k = (v: string | null | undefined) => (v ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const x = k(a);
  const y = k(b);
  return !!x && !!y && (x === y || x.includes(y) || y.includes(x));
}

export interface SaleForMatch {
  id: string;
  status: string;
  phone: string | null;
  model: string;
  vin: string | null;
  createdAt: Date;
  dmsSoCode: string | null;
}
export interface DmsOrder {
  dmsSoCode: string;
  customerPhone: string | null;
  model: string;
  vin: string | null;
  dmsCreatedAt: Date | null;
}

/**
 * Ghép đơn PM ↔ đơn DMS. Đã ghép thì giữ. Rồi theo số khung. Rồi SĐT khách + Mẫu xe + ngày tạo gần nhất (trong cửa sổ);
 * hai ứng viên cách đều thì bỏ qua (người làm chọn tay).
 */
export function matchDmsOrders(sales: readonly SaleForMatch[], orders: readonly DmsOrder[]): Map<string, string> {
  const out = new Map<string, string>(); // saleId → dmsSoCode
  const usedSo = new Set<string>();
  const live = sales.filter((s) => s.status !== 'cancelled');
  for (const s of live) if (s.dmsSoCode) (out.set(s.id, s.dmsSoCode), usedSo.add(s.dmsSoCode));
  const byVin = new Map(orders.filter((o) => o.vin).map((o) => [o.vin!, o]));
  for (const s of live) {
    if (out.has(s.id) || !s.vin) continue;
    const o = byVin.get(s.vin);
    if (o && !usedSo.has(o.dmsSoCode)) (out.set(s.id, o.dmsSoCode), usedSo.add(o.dmsSoCode));
  }
  const w = VEHICLE_SALE_THRESHOLDS.matchWindowDays * DAY;
  const rest = [...live].filter((s) => !out.has(s.id) && s.phone).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  for (const s of rest) {
    const cands = orders
      .filter((o) => !usedSo.has(o.dmsSoCode) && o.customerPhone === s.phone && sameModel(o.model, s.model) && o.dmsCreatedAt && Math.abs(o.dmsCreatedAt.getTime() - s.createdAt.getTime()) <= w)
      .filter((o) => !(s.vin && o.vin && o.vin !== s.vin))
      .map((o) => ({ o, d: Math.abs(o.dmsCreatedAt!.getTime() - s.createdAt.getTime()) }))
      .sort((a, b) => a.d - b.d);
    if (!cands.length || (cands[1] && cands[1].d === cands[0]!.d)) continue;
    out.set(s.id, cands[0]!.o.dmsSoCode);
    usedSo.add(cands[0]!.o.dmsSoCode);
  }
  return out;
}

export interface SaleCompare {
  vin: string | null;
  total: Decimal;
  discount: Decimal;
  batteryService: string;
}
export interface DmsCompare {
  vin: string | null;
  totalAmount: Decimal | null;
  dealerDiscount: Decimal | null;
  batteryService: string | null;
}

const norm = (s: string | null) => (s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');

/** Khác nhau giữa đơn PM và đơn DMS (chỉ so ô DMS có số). */
export function compareSaleDms(s: SaleCompare, d: DmsCompare): string[] {
  const diffs: string[] = [];
  if (s.vin && d.vin && s.vin !== d.vin) diffs.push(`số khung PM ${s.vin}, DMS ${d.vin}`);
  if (d.totalAmount && !d.totalAmount.eq(s.total)) diffs.push(`tổng tiền PM ${s.total.toFixed(0)}đ, DMS ${d.totalAmount.toFixed(0)}đ`);
  if (d.dealerDiscount && !d.dealerDiscount.eq(s.discount)) diffs.push(`ưu đãi PM ${s.discount.toFixed(0)}đ, DMS ${d.dealerDiscount.toFixed(0)}đ`);
  if (d.batteryService && norm(d.batteryService) !== norm(s.batteryService)) diffs.push(`dịch vụ pin PM "${s.batteryService}", DMS "${d.batteryService}"`);
  return diffs;
}

export interface SaleForAlert extends SaleCompare {
  id: string;
  model: string;
  status: string;
  createdAt: Date;
  paid: Decimal;
    /** W47: phần đơn vị trả góp trả (không phải khách còn nợ). */
    financed?: Decimal;
  dueDate: string | null;
  vinMatchedAt: Date | null;
  batteryPrice: Decimal;
  dmsSoCode: string | null;
  dmsInvoicedAt: Date | null;
  dms: DmsCompare | null;
}
export interface DmsOrderForAlert {
  dmsSoCode: string;
  dmsCreatedAt: Date | null;
  dmsStatus: string;
}

/** Cảnh báo bán xe của một chi nhánh. `alertsFrom` trống = chưa bật DMS_SALE_NOT_IN_APP (chưa nhập đơn cũ, T07). */
export function vehicleSaleAlerts(p: { sales: readonly SaleForAlert[]; dmsOrders: readonly DmsOrderForAlert[]; alertsFrom: Date | null; now: Date }): Alert[] {
  const t = VEHICLE_SALE_THRESHOLDS;
  const out: Alert[] = [];
  const linked = new Set(p.sales.filter((s) => s.dmsSoCode && s.status !== 'cancelled').map((s) => s.dmsSoCode!));
  const today = vnDay(p.now);
  for (const s of p.sales) {
    if (s.status === 'cancelled') continue;
    if (!s.dmsSoCode && p.now.getTime() - s.createdAt.getTime() > t.notInDmsHours * 3_600_000)
      out.push({ code: 'SALE_NOT_IN_DMS', refId: s.id, message: `Đơn bán xe ${s.model} chốt ngày ${vnDay(s.createdAt)} chưa thấy trên DMS (Đơn hàng XMĐ & Pin).` });
    if (s.dmsSoCode && s.dms) {
      const d = compareSaleDms(s, s.dms);
      if (d.length) out.push({ code: 'SALE_DMS_MISMATCH', refId: s.id, dmsRef: s.dmsSoCode, message: `Đơn ${s.dmsSoCode} lệch DMS: ${d.join('; ')}.` });
    }
    if (s.status === 'delivered') continue;
    if (s.batteryPrice.gt(0) && s.vinMatchedAt && !s.dmsInvoicedAt && p.now.getTime() - s.vinMatchedAt.getTime() > t.maxAdjDays * DAY)
      out.push({ code: 'MAX_ADJ_NOT_APPROVED', refId: s.id, dmsRef: s.dmsSoCode ?? undefined, message: `Xe ${s.vin} bán kèm pin: ghép xe quá ${t.maxAdjDays} ngày mà DMS chưa xuất hóa đơn (Điều chỉnh hóa đơn chưa được VinFast duyệt?).` });
    const due = s.total.minus(s.paid).minus(s.financed ?? 0);
    if (due.gt(0) && s.dueDate && s.dueDate < today) out.push({ code: 'DEPOSIT_DUE', refId: s.id, message: `Đơn xe quá hẹn ${s.dueDate}: khách còn ${due.toFixed(0)}đ.` });
    if (due.lte(0) && s.vinMatchedAt && p.now.getTime() - s.vinMatchedAt.getTime() > t.paidNotDeliveredDays * DAY)
      out.push({ code: 'PAID_NOT_DELIVERED', refId: s.id, message: `Xe ${s.vin}: khách đã trả đủ, ghép xe quá ${t.paidNotDeliveredDays} ngày chưa giao.` });
  }
  if (p.alertsFrom)
    for (const o of p.dmsOrders)
      if (!linked.has(o.dmsSoCode) && o.dmsCreatedAt && o.dmsCreatedAt >= p.alertsFrom && !/hủy|huỷ/i.test(o.dmsStatus))
        out.push({ code: 'DMS_SALE_NOT_IN_APP', dmsRef: o.dmsSoCode, message: `Đơn ${o.dmsSoCode} có trên DMS mà chưa có đơn trên PM.` });
  return out;
}
