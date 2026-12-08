/**
 * T04 — luật thuần của kho (không đọc DB).
 *
 * TỰ ĐẶT (chờ file T04, 04): ngưỡng TRANSFER_STUCK 3 ngày; lịch đếm xoay vòng (kệ quá 30 ngày chưa đếm, tối đa 3 kệ/ngày;
 * 10 mã bán chạy 4 tuần chưa đếm trong 7 ngày); so tồn phụ tùng chưa trừ phần bán quầy chưa khai DMS (Q4).
 */
import { Decimal, type AlertDto as Alert } from '@vin/shared';

export const INVENTORY_THRESHOLDS = {
  transferStuckDays: 3,
  shelfEveryDays: 30,
  shelvesPerDay: 3,
  fastMovers: 10,
  fastMoverEveryDays: 7,
  /** TẠM (Q4, W10): bán quầy không khai DMS, nên tồn DMS còn cả phần đã bán quầy. Anh chốt khai thì đổi thành false. */
  posNotOnDms: true,
};
const DAY = 86_400_000;

// ---------------------------------------------------------------- giá vốn khi xuất

/** Giá trị xuất (số dương) cho `qty` từ tồn (`onQty`, `onValue`): bình quân; xuất hết thì lấy hết giá trị (không lệch làm tròn). */
export function costOf(qty: Decimal, onQty: Decimal, onValue: Decimal): Decimal {
  if (onQty.lte(0)) return new Decimal(0);
  if (qty.gte(onQty)) return onValue;
  return onValue.mul(qty).div(onQty).toDecimalPlaces(0, Decimal.ROUND_HALF_UP);
}

export interface LocStock {
  locationId: string | null;
  qty: Decimal;
}

/** Chia số xuất cho các kệ: kệ nhiều hàng trước. Thiếu hàng → null. */
export function allocate(qty: Decimal, stock: readonly LocStock[]): { locationId: string | null; qty: Decimal }[] | null {
  const total = stock.reduce((s, l) => s.plus(l.qty.gt(0) ? l.qty : 0), new Decimal(0));
  if (total.lt(qty)) return null;
  const out: { locationId: string | null; qty: Decimal }[] = [];
  let left = qty;
  for (const l of [...stock].filter((x) => x.qty.gt(0)).sort((a, b) => b.qty.comparedTo(a.qty))) {
    if (left.lte(0)) break;
    const take = Decimal.min(left, l.qty);
    out.push({ locationId: l.locationId, qty: take });
    left = left.minus(take);
  }
  return out;
}

/** Chia một giá trị cho các phần theo số lượng; phần cuối nhận phần dư làm tròn. */
export function splitValue(total: Decimal, parts: readonly Decimal[]): Decimal[] {
  const sum = parts.reduce((s, p) => s.plus(p), new Decimal(0));
  let used = new Decimal(0);
  return parts.map((p, i) => {
    if (i === parts.length - 1) return total.minus(used);
    const v = sum.isZero() ? new Decimal(0) : total.mul(p).div(sum).toDecimalPlaces(0, Decimal.ROUND_HALF_UP);
    used = used.plus(v);
    return v;
  });
}

// ---------------------------------------------------------------- so xe với DMS (Kho Xe máy điện)

export interface PmVehicle {
  vin: string;
  branchId: string;
}
export interface DmsVehicle {
  vin: string;
  branchId: string;
  dealerCode: string | null;
}

/**
 * Xe của chi nhánh `branchId`: so sổ PM với Kho Xe máy điện DMS.
 * `dmsOnlyAlerts` = chi nhánh đã bật cảnh báo "chỉ có trên DMS" (sau khi chuyển đổi tồn đầu kỳ).
 */
export function compareVehicles(p: {
  branchId: string;
  branchName: (id: string) => string;
  pm: readonly PmVehicle[];
  dms: readonly DmsVehicle[];
  dmsOnlyAlerts: boolean;
}): Alert[] {
  const pmBy = new Map(p.pm.map((v) => [v.vin, v]));
  const dmsBy = new Map(p.dms.map((v) => [v.vin, v]));
  const out: Alert[] = [];
  for (const d of p.dms) {
    if (d.branchId !== p.branchId) continue;
    const pm = pmBy.get(d.vin);
    if (pm && pm.branchId !== p.branchId) {
      out.push({ code: 'VEH_DEALER_MISMATCH', dmsRef: d.vin, message: `Xe ${d.vin}: sổ PM ở ${p.branchName(pm.branchId)}, DMS ở Mã đại lý ${d.dealerCode ?? '?'}. Kiểm Điều chuyển xe trên DMS.` });
    } else if (!pm && p.dmsOnlyAlerts) {
      out.push({ code: 'VEH_DMS_NOT_IN_STOCK', dmsRef: d.vin, message: `Xe ${d.vin} có trong Kho Xe máy điện DMS mà không có trong kho PM. Xe đã nhận chưa quét, hoặc đã bán mà DMS chưa trừ.` });
    }
  }
  for (const v of p.pm) {
    if (v.branchId !== p.branchId) continue;
    const d = dmsBy.get(v.vin);
    if (!d) {
      out.push({ code: 'VEH_STOCK_NOT_IN_DMS', dmsRef: v.vin, message: `Xe ${v.vin} có trong kho PM mà không có trong Kho Xe máy điện DMS. Kiểm xe đã bán trên DMS hay chưa xác nhận nhận hàng.` });
    } else if (d.branchId !== p.branchId) {
      out.push({ code: 'VEH_DEALER_MISMATCH', dmsRef: v.vin, message: `Xe ${v.vin}: sổ PM ở ${p.branchName(v.branchId)}, DMS ở Mã đại lý ${d.dealerCode ?? '?'}. Kiểm Điều chuyển xe trên DMS.` });
    }
  }
  return out;
}

// ---------------------------------------------------------------- so phụ tùng với DMS

/**
 * So phụ tùng: DMS phải bằng tồn PM cộng phần bán quầy (trừ trả lại) chưa khai DMS kể từ ngày bật so (W10).
 * `posNet` trống = không cộng (khi đã khai bán quầy lên DMS).
 */
export function compareParts(pm: ReadonlyMap<string, Decimal>, dms: ReadonlyMap<string, number>, posNet: ReadonlyMap<string, Decimal> = new Map()): Alert[] {
  const out: Alert[] = [];
  for (const code of new Set([...pm.keys(), ...dms.keys()])) {
    const a = pm.get(code) ?? new Decimal(0);
    const pos = posNet.get(code) ?? new Decimal(0);
    const want = a.plus(pos);
    const b = new Decimal(dms.get(code) ?? 0);
    if (!want.eq(b)) {
      const posTxt = pos.isZero() ? '' : ` + bán quầy chưa khai DMS ${pos.toString()} = ${want.toString()}`;
      out.push({ code: 'PART_STOCK_MISMATCH', dmsRef: code, message: `Mã ${code}: kho PM ${a.toString()}${posTxt}, DMS ${b.toString()} (lệch ${want.minus(b).toString()}).` });
    }
  }
  return out.sort((x, y) => x.dmsRef!.localeCompare(y.dmsRef!));
}

// ---------------------------------------------------------------- chuyển kho kẹt

export function stuckTransfers(rows: readonly { id: string; docNo: string; createdAt: Date; toBranchId: string }[], branchId: string, now: Date): Alert[] {
  return rows
    .filter((r) => r.toBranchId === branchId && now.getTime() - r.createdAt.getTime() > INVENTORY_THRESHOLDS.transferStuckDays * DAY)
    .map((r) => ({
      code: 'TRANSFER_STUCK',
      refId: r.id,
      message: `Phiếu chuyển ${r.docNo} đang chuyển quá ${INVENTORY_THRESHOLDS.transferStuckDays} ngày, bên nhận chưa quét nhận.`,
    }));
}

// ---------------------------------------------------------------- kiểm kê

export interface CountLine {
  itemKind: string;
  productCode: string;
  locationId: string | null;
  serial: string | null;
  expectedQty: Decimal;
  countedQty: Decimal | null;
}

/** Dòng lệch (đếm − sổ). Phụ tùng chưa đếm coi như không lệch (đếm sót không phải mất hàng). Xe/pin: không quét thấy = thiếu. */
export function countDiffs(lines: readonly CountLine[], serialMode: boolean): (CountLine & { diff: Decimal })[] {
  return lines
    .map((l) => {
      const counted = l.countedQty ?? (serialMode ? new Decimal(0) : null);
      return { ...l, diff: counted === null ? new Decimal(0) : counted.minus(l.expectedQty) };
    })
    .filter((l) => !l.diff.isZero());
}

/** Kệ cần đếm hôm nay: kệ lâu chưa đếm nhất (quá hạn), tối đa N kệ. */
export function shelvesDue(shelves: readonly { id: string; code: string; lastCounted: Date | null }[], now: Date) {
  const t = INVENTORY_THRESHOLDS;
  return shelves
    .filter((s) => !s.lastCounted || now.getTime() - s.lastCounted.getTime() >= t.shelfEveryDays * DAY)
    .sort((a, b) => (a.lastCounted?.getTime() ?? 0) - (b.lastCounted?.getTime() ?? 0) || a.code.localeCompare(b.code))
    .slice(0, t.shelvesPerDay);
}

/** Mã bán chạy cần đếm: xuất nhiều nhất 4 tuần, chưa đếm trong 7 ngày. */
export function fastMoversDue(out4w: readonly { productCode: string; qty: Decimal }[], lastCounted: ReadonlyMap<string, Date>, now: Date) {
  const t = INVENTORY_THRESHOLDS;
  return [...out4w]
    .sort((a, b) => b.qty.comparedTo(a.qty) || a.productCode.localeCompare(b.productCode))
    .slice(0, t.fastMovers)
    .filter((m) => {
      const c = lastCounted.get(m.productCode);
      return !c || now.getTime() - c.getTime() >= t.fastMoverEveryDays * DAY;
    });
}
