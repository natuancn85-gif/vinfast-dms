/** T10 / QT-06 — luật thuần của xưởng: kiểm phụ tùng trước khi đóng lệnh, chia xuất cho dòng lệnh, cảnh báo. */
import { Decimal, type AlertDto as Alert } from '@vin/shared';

export const WORKSHOP_THRESHOLDS = {
  /** Lệnh đóng còn khách nợ quá số ngày → WS_DEBT_OPEN. */
  debtDays: 7,
  defaultVat: 10,
} as const;
export const WORKSHOP_ALERTS = ['RO_LATE', 'WS_DEBT_OPEN'] as const;

export interface PartLine {
  id: string;
  productCode: string;
  qty: Decimal;
  qtyIssued: Decimal;
  qtyReturned: Decimal;
}

const net = (l: PartLine) => l.qtyIssued.minus(l.qtyReturned);

/** Dòng phụ tùng có số xuất − trả khác số dùng (chặn đóng lệnh). */
export function partsMismatch(lines: readonly PartLine[]): { productCode: string; used: Decimal; net: Decimal }[] {
  return lines.filter((l) => !net(l).eq(l.qty)).map((l) => ({ productCode: l.productCode, used: l.qty, net: net(l) }));
}

/**
 * Chia số xuất của một mã vào các dòng lệnh cùng mã (theo thứ tự dòng), trong phần còn lại của từng dòng.
 * `over` = phần vượt (không có dòng hoặc quá số lượng): cần quản lý duyệt.
 */
export function allocateIssue(lines: readonly PartLine[], qty: Decimal): { parts: { lineId: string; qty: Decimal }[]; over: Decimal } {
  let left = qty;
  const parts: { lineId: string; qty: Decimal }[] = [];
  for (const l of lines) {
    if (left.lte(0)) break;
    const room = l.qty.minus(net(l));
    if (room.lte(0)) continue;
    const take = Decimal.min(room, left);
    parts.push({ lineId: l.id, qty: take });
    left = left.minus(take);
  }
  return { parts, over: left };
}

/** Chia số trả về kho: trả từ dòng cuối lên (dòng thêm sau trả trước). */
export function allocateReturn(lines: readonly PartLine[], qty: Decimal): { lineId: string; qty: Decimal }[] | null {
  let left = qty;
  const out: { lineId: string; qty: Decimal }[] = [];
  for (const l of [...lines].reverse()) {
    if (left.lte(0)) break;
    const n = net(l);
    if (n.lte(0)) continue;
    const take = Decimal.min(n, left);
    out.push({ lineId: l.id, qty: take });
    left = left.minus(take);
  }
  return left.gt(0) ? null : out;
}

export interface RoForAlert {
  id: string;
  roNo: string;
  vin: string;
  status: string;
  promisedAt: Date | null;
  closedAt: Date | null;
  debt: Decimal;
  customerDebt: Decimal;
}

export function workshopAlerts(ros: readonly RoForAlert[], now: Date): Alert[] {
  const out: Alert[] = [];
  for (const r of ros) {
    if (['draft', 'quoted', 'in_progress', 'done'].includes(r.status) && r.promisedAt && r.promisedAt < now)
      out.push({ code: 'RO_LATE', refId: r.id, message: `Lệnh ${r.roNo} (xe ${r.vin}) quá giờ hẹn trả xe.` });
    if (r.status === 'closed' && r.debt.gt(0) && r.customerDebt.gt(0) && r.closedAt && now.getTime() - r.closedAt.getTime() > WORKSHOP_THRESHOLDS.debtDays * 86_400_000)
      out.push({ code: 'WS_DEBT_OPEN', refId: r.id, message: `Lệnh ${r.roNo}: khách còn nợ ${r.debt.toFixed(0)}đ quá ${WORKSHOP_THRESHOLDS.debtDays} ngày.` });
  }
  return out;
}
