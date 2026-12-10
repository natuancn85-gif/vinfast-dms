/**
 * T09 — luật thuần quỹ, bán quầy.
 * TỰ ĐẶT (chờ file T09, 04): lệch kết ca quá 50.000đ phải quản lý duyệt; giảm giá quá 10% một dòng phải có quyền duyệt;
 * thuế GTGT mặc định 10% khi mã chưa ghi; giá bán lẻ là giá đã gồm thuế.
 */
import { Decimal } from '@vin/shared';

/** Ngưỡng TẠM (chờ anh chốt). expensePerDay: tổng phiếu chi một người tự lập trong ngày, vượt thì cần quản lý. shiftShortMonth: tổng thiếu kết ca của một người trong tháng, vượt thì mọi ca thiếu sau đó phải duyệt. */
export const CASH_THRESHOLDS = { shiftDiff: new Decimal(50_000), discountPct: new Decimal(10), defaultVat: 10, expensePerDay: new Decimal(500_000), shiftShortMonth: new Decimal(200_000) };
/**
 * W15 (chờ anh chốt): cách giữ két. 'shared' = cả chi nhánh một két ở quầy — tiền đầu ca so với lần kết ca gần nhất của BẤT KỲ ai;
 * 'per_person' = mỗi thu ngân một két — so với ca trước của chính người đó. Anh chốt két chung (07/12/2026).
 */
export const TILL_MODE = 'shared' as 'shared' | 'per_person';
/**
 * W40 (anh chốt 08/12/2026): mỗi ca bắt đầu từ 0đ — tiền mặt đếm cuối ca rời két, chờ NỘP KẾ TOÁN (kế toán duyệt nộp vào quỹ tiền mặt
 * hoặc ngân hàng theo cách nộp của chi nhánh). Nhiều người mở ca cùng lúc trên két chung vẫn được (bán xe, ít giao dịch).
 */
export const SHIFT_START_ZERO = true;

/** Tách thuế khỏi số tiền đã gồm thuế. */
export function splitVat(amount: Decimal, vatRate: number): { net: Decimal; vat: Decimal } {
  const net = amount.mul(100).div(100 + vatRate).toDecimalPlaces(0, Decimal.ROUND_HALF_UP);
  return { net, vat: amount.minus(net) };
}

export interface PayRow {
  direction: 'in' | 'out';
  method: 'cash' | 'bank';
  amount: Decimal;
}

/** Tiền mặt phải có trong két cuối ca. */
export function expectedCash(opening: Decimal, rows: readonly PayRow[]): Decimal {
  return rows.filter((r) => r.method === 'cash').reduce((s, r) => (r.direction === 'in' ? s.plus(r.amount) : s.minus(r.amount)), opening);
}

export interface SaleLineIn {
  productCode: string;
  qty: Decimal;
  listPrice: Decimal;
  discount: Decimal;
  vatRate: number;
}

/** Tiền từng dòng; giảm giá không vượt thành tiền; trả về dòng cần duyệt (giảm quá ngưỡng). */
export function priceSale(lines: readonly SaleLineIn[]) {
  const out = lines.map((l) => {
    const gross = l.listPrice.mul(l.qty).toDecimalPlaces(0, Decimal.ROUND_HALF_UP);
    if (l.discount.isNeg() || l.discount.gt(gross)) throw new RangeError(`Mã ${l.productCode}: giảm giá không hợp lệ.`);
    const amount = gross.minus(l.discount);
    const pct = gross.isZero() ? new Decimal(0) : l.discount.mul(100).div(gross);
    return { ...l, gross, amount, needsApproval: pct.gt(CASH_THRESHOLDS.discountPct), ...splitVat(amount, l.vatRate) };
  });
  // W14: thuế GTGT tính trên TỔNG từng thuế suất (như hóa đơn điện tử).
  // W17: phần lẻ làm tròn chia mỗi dòng tối đa 1đ, ưu tiên dòng bị làm tròn lệch nhiều nhất (không dồn cả vào một dòng:
  // nhiều dòng nhỏ thì dòng lớn nhất có thể ra thuế âm / tiền trước thuế lớn hơn giá bán).
  for (const rate of new Set(out.map((l) => l.vatRate))) {
    const group = out.filter((l) => l.vatRate === rate);
    const want = splitVat(group.reduce((s, l) => s.plus(l.amount), new Decimal(0)), rate).net;
    let diff = want.minus(group.reduce((s, l) => s.plus(l.net), new Decimal(0))).toNumber();
    if (diff === 0) continue;
    const step = diff > 0 ? 1 : -1;
    // Phần lẻ bị bỏ khi làm tròn từng dòng: dương = dòng bị làm tròn xuống (nhận +1đ trước), âm = làm tròn lên (nhận -1đ trước).
    const rest = (l: (typeof group)[number]) => l.amount.mul(100).div(100 + rate).minus(l.net).toNumber() * step;
    const order = [...group].sort((a, b) => rest(b) - rest(a));
    for (const l of order) {
      if (diff === 0) break;
      const net = l.net.plus(step);
      if (net.isNeg() || net.gt(l.amount)) continue;
      l.net = net;
      l.vat = l.amount.minus(net);
      diff -= step;
    }
  }
  const total = out.reduce((s, l) => s.plus(l.amount), new Decimal(0));
  const discount = out.reduce((s, l) => s.plus(l.discount), new Decimal(0));
  return { lines: out, total, discount };
}
