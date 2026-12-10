/**
 * Ghép dữ liệu DMS vào chứng từ phần mềm (nguyên tắc 5: không gõ mã DMS vào phần mềm)
 * và báo lệch (mã cảnh báo theo file 04).
 */
import { formatMoney, type Decimal } from '@vin/shared';
import { vnDay } from './normalize.js';
import { LSC_STATUS_PAID } from './screens.js';

export interface Alert {
  code: string;
  /** Chứng từ phần mềm liên quan (nếu có). */
  refId?: string;
  /** Mã DMS liên quan (nếu có). */
  dmsRef?: string;
  message: string;
}

const DAY = 86_400_000;

function dayDiff(a: Date, b: Date): number {
  return Math.round((Date.parse(vnDay(a)) - Date.parse(vnDay(b))) / DAY);
}

// ------------------------------------------------------------------
// Lệnh sửa chữa (QT-06): tự gắn Số LSC DMS vào lệnh phần mềm
// ------------------------------------------------------------------

export interface PmRepairOrder {
  id: string;
  vin: string;
  openedAt: Date;
  /** Lệnh đã đóng (đã thu tiền, trả xe) trên phần mềm. */
  closedAt: Date | null;
  dmsRoNo: string | null;
  /** Tổng tiền theo phần mềm (đồng), để so với DMS. */
  total: Decimal | null;
}

export interface DmsLsc {
  roNo: string;
  vin: string;
  openedAt: Date;
  dmsStatus: string;
  total: Decimal | null;
}

export interface WorkOrderReconcileOptions {
  now: Date;
  /**
   * Chỉ báo DMS_RO_NOT_IN_APP cho LSC mở từ ngày này. Rà soát 06/12: 42 LSC đang treo ở Phát hành
   * từ trước khi có phần mềm → dọn xong mới bật, hoặc đặt ngày bắt đầu dùng phần mềm.
   */
  alertsFrom: Date;
  /** Lệnh phần mềm quá số ngày này mà DMS chưa có → RO_NOT_IN_DMS. Mặc định 1. */
  notInDmsAfterDays?: number;
  /** Lệnh phần mềm đóng quá số ngày này mà DMS chưa Hoàn thành thanh toán → RO_DMS_NOT_CLOSED. Mặc định 1. */
  notClosedAfterDays?: number;
}

export interface WorkOrderReconcileResult {
  /** Lệnh phần mềm vừa được gắn Số LSC. */
  links: { roId: string; roNo: string }[];
  /** Trạng thái DMS mới nhất cho mọi lệnh đã gắn. */
  statuses: { roId: string; roNo: string; dmsStatus: string }[];
  alerts: Alert[];
}

/** Ghép DMS → phần mềm khi DMS mở cùng ngày hoặc ngày sau (lần ngồi 1 có thể lỡ sang hôm sau). */
const MAX_OPEN_LAG_DAYS = 1;

export function reconcileWorkOrders(pm: PmRepairOrder[], dms: DmsLsc[], opt: WorkOrderReconcileOptions): WorkOrderReconcileResult {
  const notInDms = opt.notInDmsAfterDays ?? 1;
  const notClosed = opt.notClosedAfterDays ?? 1;
  const links: WorkOrderReconcileResult['links'] = [];
  const alerts: Alert[] = [];

  const dmsByNo = new Map(dms.map((d) => [d.roNo, d]));
  const roToLsc = new Map<string, DmsLsc>();
  const takenLsc = new Set<string>();

  for (const ro of pm) {
    if (ro.dmsRoNo) {
      takenLsc.add(ro.dmsRoNo);
      const d = dmsByNo.get(ro.dmsRoNo);
      if (d) roToLsc.set(ro.id, d);
    }
  }

  // Ghép lệnh chưa có Số LSC theo Số khung, cặp có giờ mở gần nhau nhất ghép trước (W10b): một xe vào hai lần gần nhau
  // thì LSC về đúng lệnh mở gần giờ nó nhất, lệnh còn lại báo "chưa thấy trên DMS" thay vì nhận nhầm LSC.
  const free = dms.filter((d) => !takenLsc.has(d.roNo));
  const unlinked = pm.filter((r) => !r.dmsRoNo);
  const pairs: { ro: PmRepairOrder; d: DmsLsc; gap: number }[] = [];
  for (const ro of unlinked)
    for (const d of free) {
      if (d.vin !== ro.vin) continue;
      const lag = dayDiff(d.openedAt, ro.openedAt);
      if (lag >= 0 && lag <= MAX_OPEN_LAG_DAYS) pairs.push({ ro, d, gap: Math.abs(d.openedAt.getTime() - ro.openedAt.getTime()) });
    }
  pairs.sort((a, b) => a.gap - b.gap || a.ro.openedAt.getTime() - b.ro.openedAt.getTime());
  for (const { ro, d } of pairs) {
    if (roToLsc.has(ro.id) || takenLsc.has(d.roNo)) continue;
    takenLsc.add(d.roNo);
    roToLsc.set(ro.id, d);
    links.push({ roId: ro.id, roNo: d.roNo });
  }
  const freeLeft = free.filter((d) => !takenLsc.has(d.roNo));

  const statuses: WorkOrderReconcileResult['statuses'] = [];
  for (const ro of pm) {
    const d = roToLsc.get(ro.id);
    if (!d) {
      if (dayDiff(opt.now, ro.openedAt) >= notInDms) {
        alerts.push({
          code: 'RO_NOT_IN_DMS',
          refId: ro.id,
          message: `Lệnh ${ro.id} (xe ${ro.vin}) mở ngày ${vnDay(ro.openedAt)} chưa thấy trên DMS. Cần tạo LSC và Phát hành.`,
        });
      }
      continue;
    }
    statuses.push({ roId: ro.id, roNo: d.roNo, dmsStatus: d.dmsStatus });
    if (ro.closedAt && d.dmsStatus !== LSC_STATUS_PAID && dayDiff(opt.now, ro.closedAt) >= notClosed) {
      alerts.push({
        code: 'RO_DMS_NOT_CLOSED',
        refId: ro.id,
        dmsRef: d.roNo,
        message: `Lệnh ${ro.id} đã trả xe trên phần mềm nhưng LSC ${d.roNo} trên DMS còn "${d.dmsStatus}". Cần Quyết toán và Hoàn thành thanh toán.`,
      });
    }
    if (ro.total !== null && d.total !== null && !ro.total.eq(d.total)) {
      alerts.push({
        code: 'RO_DMS_MISMATCH',
        refId: ro.id,
        dmsRef: d.roNo,
        message: `Tổng tiền lệnh ${ro.id} là ${formatMoney(ro.total)}, LSC ${d.roNo} trên DMS là ${formatMoney(d.total)}.`,
      });
    }
  }

  for (const d of freeLeft) {
    if (d.openedAt.getTime() < opt.alertsFrom.getTime()) continue;
    alerts.push({
      code: 'DMS_RO_NOT_IN_APP',
      dmsRef: d.roNo,
      message: `DMS có LSC ${d.roNo} (xe ${d.vin}, ${d.dmsStatus}) mà phần mềm không có lệnh. Phụ tùng của lệnh này chưa trừ kho.`,
    });
  }

  return { links, statuses, alerts };
}

// ------------------------------------------------------------------
// Đơn bán xe (QT-04): tự gắn Mã đơn hàng DMS vào đơn phần mềm
// ------------------------------------------------------------------

export interface PmSale {
  id: string;
  customerPhone: string;
  model: string;
  createdAt: Date;
  vin: string | null;
  dmsSoCode: string | null;
  /** Đã chốt đơn (khách ngồi tại bàn, lần 1). */
  confirmedAt: Date | null;
}

export interface DmsSale {
  soCode: string;
  customerPhone: string | null;
  model: string;
  createdAt: Date | null;
  vin: string | null;
  dmsStatus: string;
}

export interface SalesReconcileResult {
  links: { saleId: string; soCode: string }[];
  statuses: { saleId: string; soCode: string; dmsStatus: string; vin: string | null }[];
  alerts: Alert[];
}

export function reconcileSales(pm: PmSale[], dms: DmsSale[], opt: { now: Date; alertsFrom: Date }): SalesReconcileResult {
  const links: SalesReconcileResult['links'] = [];
  const alerts: Alert[] = [];
  const byNo = new Map(dms.map((d) => [d.soCode, d]));
  const taken = new Set(pm.map((p) => p.dmsSoCode).filter((x): x is string => !!x));
  const saleToDms = new Map<string, DmsSale>();
  for (const p of pm) if (p.dmsSoCode && byNo.has(p.dmsSoCode)) saleToDms.set(p.id, byNo.get(p.dmsSoCode)!);

  const free = () => dms.filter((d) => !taken.has(d.soCode));
  // Cặp ứng viên (W10b): theo Số khung trước (chắc chắn), rồi SĐT + Mẫu xe với ngày tạo gần nhất. Khách đặt hai đơn
  // cùng mẫu trong ngày thì đơn DMS tạo gần giờ đơn phần mềm nhất về đúng đơn đó, không lấy đơn DMS đầu tiên tìm thấy.
  const pairs: { p: PmSale; d: DmsSale; rank: number; gap: number }[] = [];
  for (const p of pm.filter((x) => !x.dmsSoCode))
    for (const d of free()) {
      // W44 vòng 1 (Gemini): đơn DMS đã hủy (VD đơn cũ cùng số khung) không ghép vào đơn đang bán, kẻo giữ mất chỗ của đơn DMS mới.
      if (d.dmsStatus === 'Đã hủy') continue;
      if (p.vin && d.vin === p.vin) pairs.push({ p, d, rank: 0, gap: 0 });
      else if (d.customerPhone === p.customerPhone && d.model === p.model && d.createdAt && Math.abs(dayDiff(d.createdAt, p.createdAt)) <= 1)
        pairs.push({ p, d, rank: 1, gap: Math.abs(d.createdAt.getTime() - p.createdAt.getTime()) });
    }
  pairs.sort((a, b) => a.rank - b.rank || a.gap - b.gap || a.p.createdAt.getTime() - b.p.createdAt.getTime());
  for (const { p, d: hit } of pairs) {
    if (saleToDms.has(p.id) || taken.has(hit.soCode)) continue;
    taken.add(hit.soCode);
    saleToDms.set(p.id, hit);
    links.push({ saleId: p.id, soCode: hit.soCode });
  }

  const statuses: SalesReconcileResult['statuses'] = [];
  for (const p of pm) {
    const d = saleToDms.get(p.id);
    if (!d) {
      if (p.confirmedAt && dayDiff(opt.now, p.confirmedAt) >= 1) {
        alerts.push({ code: 'SALE_NOT_IN_DMS', refId: p.id, message: `Đơn ${p.id} đã chốt ngày ${vnDay(p.confirmedAt)} mà DMS chưa có đơn khớp (SĐT ${p.customerPhone}, ${p.model}).` });
      }
      continue;
    }
    statuses.push({ saleId: p.id, soCode: d.soCode, dmsStatus: d.dmsStatus, vin: d.vin });
    if (p.vin && d.vin && p.vin !== d.vin) {
      alerts.push({ code: 'SALE_DMS_MISMATCH', refId: p.id, dmsRef: d.soCode, message: `Đơn ${p.id} ghép xe ${p.vin}, DMS ${d.soCode} ghép xe ${d.vin}.` });
    }
  }
  for (const d of free()) {
    if (d.createdAt && d.createdAt.getTime() < opt.alertsFrom.getTime()) continue;
    if (d.dmsStatus === 'Đã hủy') continue;
    alerts.push({ code: 'DMS_SALE_NOT_IN_APP', dmsRef: d.soCode, message: `DMS có đơn ${d.soCode} (${d.model}, ${d.dmsStatus}) mà phần mềm không có đơn bán.` });
  }
  return { links, statuses, alerts };
}

// ------------------------------------------------------------------
// Nhận xe (QT-02): quét số khung → biết xe thuộc DO nào
// ------------------------------------------------------------------

export interface DoLine {
  doNo: string;
  vin: string | null;
  productCode: string;
  dmsStatus: string | null;
  receivedAt: Date | null;
}

export type VinLookup =
  | { ok: true; doNo: string; productCode: string }
  | { ok: false; code: 'VEH_NOT_IN_ANY_DO' | 'VEH_ALREADY_RECEIVED'; message: string };

/** DO đã hủy trên DMS (chữ trạng thái có "hủy"). */
export const isCancelledDo = (status: string | null | undefined) => !!status && /h[uủ]y/i.test(status);

/**
 * Số khung → dòng DO (W10b): bỏ dòng DO đã hủy; một xe nằm ở nhiều DO thì ưu tiên dòng chưa nhận, rồi dòng đến sau
 * trong danh sách (file mới hơn). Không ghi đè dòng còn hiệu lực bằng dòng đã hủy.
 */
export function indexDeliveryVins(lines: DoLine[]): Map<string, DoLine> {
  const m = new Map<string, DoLine>();
  for (const l of lines) {
    if (!l.vin || isCancelledDo(l.dmsStatus)) continue;
    const old = m.get(l.vin);
    if (old && !old.receivedAt && l.receivedAt) continue;
    m.set(l.vin, l);
  }
  return m;
}

export function lookupVin(index: Map<string, DoLine>, vin: string, receivedVins: Set<string>): VinLookup {
  if (receivedVins.has(vin)) return { ok: false, code: 'VEH_ALREADY_RECEIVED', message: `Xe ${vin} đã nhận kho rồi.` };
  const l = index.get(vin);
  if (!l) return { ok: false, code: 'VEH_NOT_IN_ANY_DO', message: `Xe ${vin} không có trong đơn giao hàng nào của cửa hàng. Không nhận.` };
  return { ok: true, doNo: l.doNo, productCode: l.productCode };
}
