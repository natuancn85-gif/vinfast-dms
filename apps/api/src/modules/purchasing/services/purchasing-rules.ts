/**
 * T06 — luật thuần đặt hàng.
 *
 * TỰ ĐẶT (chờ file T06, 04): số mặc định = Cần đặt bổ sung của DMS (00 điểm 15: dùng đúng số DMS), PM tính thêm từ tồn thật để so:
 * tồn thật + đang đặt − chờ cho LSC < Điểm đặt lại → đặt lên Max. Ghép PO: PO tạo trong 3 ngày sau lúc ra file, cùng bộ mã và số lượng.
 * Cảnh báo: PO_NOT_CONFIRMED (3 ngày chưa có số SAP xác nhận), PR_NO_PO (ra file 2 ngày chưa thấy PO trên DMS), PO_LATE (quá ngày mong muốn chưa nhận đủ).
 */
import { Decimal, type AlertDto as Alert } from '@vin/shared';

export const PURCHASING_THRESHOLDS = { matchWindowDays: 3, notConfirmedDays: 3, noPoDays: 2 };
export const PURCHASING_ALERTS = ['PO_SHORT_CONFIRMED', 'PO_NOT_CONFIRMED', 'PO_LATE', 'PR_NO_PO'] as const;
const DAY = 86_400_000;

export interface MinmaxRow {
  productCode: string;
  productName: string | null;
  minQty: number | null;
  maxQty: number | null;
  onOrderQty: number | null;
  onRoQty: number | null;
  reorderPoint: number | null;
  suggestedOrderQty: number;
  stockQty: number | null;
}

export interface Suggestion {
  productCode: string;
  productName: string | null;
  dmsStock: number | null;
  pmStock: string;
  onOrder: number;
  waitingForRo: string;
  reorderPoint: number | null;
  max: number | null;
  /** Cần đặt bổ sung của DMS. */
  dmsSuggested: number;
  /** PM tự tính từ tồn thật. */
  pmSuggested: number;
  /** Số mặc định trên phiếu (= số DMS). */
  qty: number;
  /** Số PM khác số DMS: nên xem lại (tồn thật khác DMS). */
  differs: boolean;
}

export function suggest(rows: readonly MinmaxRow[], pmStock: ReadonlyMap<string, Decimal>, waitingForRo: ReadonlyMap<string, Decimal>): Suggestion[] {
  const out: Suggestion[] = [];
  for (const r of rows) {
    const stock = pmStock.get(r.productCode) ?? new Decimal(0);
    const ro = waitingForRo.get(r.productCode) ?? new Decimal(0);
    const onOrder = r.onOrderQty ?? 0;
    const avail = stock.plus(onOrder).minus(ro);
    let pm = 0;
    if (r.reorderPoint !== null && r.maxQty !== null && avail.lt(r.reorderPoint)) pm = Decimal.max(0, new Decimal(r.maxQty).minus(avail)).ceil().toNumber();
    else if (avail.lt(0)) pm = avail.neg().ceil().toNumber();
    if (r.suggestedOrderQty <= 0 && pm <= 0) continue;
    out.push({
      productCode: r.productCode,
      productName: r.productName,
      dmsStock: r.stockQty,
      pmStock: stock.toString(),
      onOrder,
      waitingForRo: ro.toString(),
      reorderPoint: r.reorderPoint,
      max: r.maxQty,
      dmsSuggested: r.suggestedOrderQty,
      pmSuggested: pm,
      qty: r.suggestedOrderQty > 0 ? r.suggestedOrderQty : pm,
      differs: pm !== r.suggestedOrderQty,
    });
  }
  return out.sort((a, b) => Number(b.differs) - Number(a.differs) || a.productCode.localeCompare(b.productCode));
}

export interface PmOrder {
  id: string;
  exportedAt: Date;
  lines: { productCode: string; qty: number }[];
}
export interface DmsPo {
  dmsPoNo: string;
  createdAt: Date | null;
  lines: { productCode: string; qtyOrdered: number }[];
}

const sig = (ls: readonly { productCode: string; qty: number }[]) => {
  const m = new Map<string, number>();
  for (const l of ls) m.set(l.productCode, (m.get(l.productCode) ?? 0) + l.qty);
  return [...m].sort(([a], [b]) => a.localeCompare(b)).map(([c, q]) => `${c}:${q}`).join(',');
};

/** Ghép phiếu đặt PM đã ra file với PO trên DMS: cùng bộ mã + số lượng, PO tạo trong cửa sổ sau lúc ra file. Mỗi PO ghép một phiếu, phiếu cũ trước. */
export function matchPurchaseOrders(orders: readonly PmOrder[], pos: readonly DmsPo[], taken: ReadonlySet<string>): { orderId: string; dmsPoNo: string }[] {
  const w = PURCHASING_THRESHOLDS.matchWindowDays * DAY;
  const used = new Set(taken);
  const out: { orderId: string; dmsPoNo: string }[] = [];
  for (const o of [...orders].sort((a, b) => a.exportedAt.getTime() - b.exportedAt.getTime())) {
    const s = sig(o.lines);
    const cand = pos
      .filter((p) => !used.has(p.dmsPoNo) && p.createdAt && p.createdAt.getTime() >= o.exportedAt.getTime() - 60 * 60_000 && p.createdAt.getTime() - o.exportedAt.getTime() <= w)
      .filter((p) => sig(p.lines.map((l) => ({ productCode: l.productCode, qty: l.qtyOrdered }))) === s)
      .sort((a, b) => a.createdAt!.getTime() - b.createdAt!.getTime());
    if (cand[0]) {
      used.add(cand[0].dmsPoNo);
      out.push({ orderId: o.id, dmsPoNo: cand[0].dmsPoNo });
    }
  }
  return out;
}

export interface PoTrack {
  dmsPoNo: string;
  createdAt: Date | null;
  desiredDate: Date | null;
  lines: { productCode: string; ordered: number; confirmed: number | null; delivered: number; received: Decimal }[];
}

export function purchasingAlerts(p: { unmatched: readonly { id: string; exportedAt: Date }[]; pos: readonly PoTrack[]; now: Date }): Alert[] {
  const t = PURCHASING_THRESHOLDS;
  const out: Alert[] = [];
  for (const o of p.unmatched) {
    if (p.now.getTime() - o.exportedAt.getTime() > t.noPoDays * DAY) {
      out.push({ code: 'PR_NO_PO', refId: o.id, message: `Phiếu đặt phụ tùng ra file ${t.noPoDays} ngày mà chưa thấy PO trên DMS. Nhập file vào DMS (Đặt hàng phụ tùng, Pin) rồi Gửi đến VF.` });
    }
  }
  for (const po of p.pos) {
    const confirmedAny = po.lines.some((l) => l.confirmed !== null);
    if (!confirmedAny) {
      if (po.createdAt && p.now.getTime() - po.createdAt.getTime() > t.notConfirmedDays * DAY) {
        out.push({ code: 'PO_NOT_CONFIRMED', dmsRef: po.dmsPoNo, message: `PO ${po.dmsPoNo} quá ${t.notConfirmedDays} ngày chưa có số SAP xác nhận.` });
      }
      continue;
    }
    const short = po.lines.filter((l) => l.confirmed !== null && l.confirmed < l.ordered);
    if (short.length) {
      out.push({ code: 'PO_SHORT_CONFIRMED', dmsRef: po.dmsPoNo, message: `PO ${po.dmsPoNo}: VinFast xác nhận thiếu ${short.map((l) => `${l.productCode} (${l.confirmed}/${l.ordered})`).join(', ')}. Đặt bù nếu cần.` });
    }
    const target = (l: PoTrack['lines'][number]) => l.confirmed ?? l.ordered;
    const notDone = po.lines.filter((l) => l.received.lt(target(l)));
    if (po.desiredDate && p.now > po.desiredDate && notDone.length) {
      out.push({ code: 'PO_LATE', dmsRef: po.dmsPoNo, message: `PO ${po.dmsPoNo} quá ngày mong muốn nhận hàng, còn ${notDone.length} mã chưa nhận đủ.` });
    }
  }
  return out;
}
