/**
 * T05 — luật thuần của nhận hàng.
 * TỰ ĐẶT (chờ file T05, 04): DO đã xuất kho (PGI) quá 2 ngày chưa nhận → DO_NOT_RECEIVED; PM nhận quá 1 ngày mà file DO chưa có
 * Thời gian nhận hàng → DO_NOT_CONFIRMED_DMS; lệch số nhận báo trong 30 ngày. Đơn giá bán buôn trên DO = giá vốn (chưa rõ trước/sau VAT).
 */
import { Decimal, type AlertDto as Alert } from '@vin/shared';

export const RECEIVING_THRESHOLDS = { notReceivedDays: 2, notConfirmedDays: 1, diffDays: 30 };
export const RECEIVING_ALERTS = ['DO_NOT_RECEIVED', 'DO_NOT_CONFIRMED_DMS', 'RECEIPT_QTY_DIFF', 'VEH_STUB_PENDING'] as const;
const DAY = 86_400_000;

/** Số khung xe máy điện: 17 ký tự, không có I, O, Q. */
export const isVin = (s: string) => /^[A-HJ-NPR-Z0-9]{17}$/.test(s);

export interface DoLine {
  dmsDoNo: string;
  lineKey: string;
  productCode: string;
  vin: string | null;
  qtyDelivered: number;
  pgiAt: Date | null;
  receivedAt: Date | null;
}
export interface ReceivedLine {
  receiptId: string;
  receiptAt: Date;
  dmsDoNo: string | null;
  doLineKey: string | null;
  productCode: string;
  serial: string | null;
  qtyExpected: Decimal | null;
  qtyReceived: Decimal;
  stub: boolean;
  stubResolvedAt: Date | null;
}

/** Dòng phiếu nhận đủ/lệch cho một DO phụ tùng: dòng không sửa = nhận đủ; dòng sửa khác số giao phải có lý do. */
export function planPartsReceipt(
  doLines: readonly DoLine[],
  edits: readonly { productCode: string; qty: Decimal; reason?: string }[],
): { lineKey: string; productCode: string; expected: Decimal; received: Decimal; reason: string | null }[] {
  const byCode = new Map<string, DoLine[]>();
  for (const l of doLines) byCode.set(l.productCode, [...(byCode.get(l.productCode) ?? []), l]);
  for (const e of edits) if (!byCode.has(e.productCode)) throw new ReceivingRuleError('RECEIPT_CODE_NOT_IN_DO', `Mã ${e.productCode} không có trên đơn giao hàng này.`);
  const out: { lineKey: string; productCode: string; expected: Decimal; received: Decimal; reason: string | null }[] = [];
  for (const [code, lines] of byCode) {
    const e = edits.find((x) => x.productCode === code);
    const expected = lines.reduce((s, l) => s.plus(l.qtyDelivered), new Decimal(0));
    const received = e ? e.qty : expected;
    if (received.isNeg()) throw new ReceivingRuleError('VALIDATION_FAILED', `Mã ${code}: số nhận không được âm.`);
    if (!received.eq(expected) && !e?.reason?.trim()) throw new ReceivingRuleError('RECEIPT_DIFF_NO_REASON', `Mã ${code}: nhận ${received.toString()} khác số giao ${expected.toString()}, cần ghi lý do.`);
    // Mã lặp nhiều dòng DO: chia số nhận lần lượt theo từng dòng; dòng cuối nhận phần thừa (nếu nhận hơn số giao).
    let left = received;
    lines.forEach((l, i) => {
      const q = i === lines.length - 1 ? left : Decimal.min(left, l.qtyDelivered);
      left = left.minus(q);
      out.push({ lineKey: l.lineKey, productCode: code, expected: new Decimal(l.qtyDelivered), received: q, reason: e?.reason?.trim() || null });
    });
  }
  return out;
}

export class ReceivingRuleError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/** Cảnh báo nhận hàng của một chi nhánh. `alertsFrom` = ngày bật cảnh báo DMS của chi nhánh (trống = chưa bật DO_NOT_RECEIVED). */
export function receivingAlerts(p: { doLines: readonly DoLine[]; received: readonly ReceivedLine[]; alertsFrom: Date | null; now: Date }): Alert[] {
  const t = RECEIVING_THRESHOLDS;
  const out: Alert[] = [];
  const got = new Set(p.received.filter((r) => r.doLineKey).map((r) => `${r.dmsDoNo}|${r.doLineKey}`));
  const gotVin = new Set(p.received.filter((r) => r.serial).map((r) => r.serial!));
  const doByNo = new Map<string, DoLine[]>();
  for (const l of p.doLines) doByNo.set(l.dmsDoNo, [...(doByNo.get(l.dmsDoNo) ?? []), l]);

  if (p.alertsFrom) {
    for (const [no, lines] of doByNo) {
      const pending = lines.filter((l) => l.pgiAt && l.pgiAt >= p.alertsFrom! && p.now.getTime() - l.pgiAt.getTime() > t.notReceivedDays * DAY && !got.has(`${no}|${l.lineKey}`) && !(l.vin && gotVin.has(l.vin)));
      if (pending.length) out.push({ code: 'DO_NOT_RECEIVED', dmsRef: no, message: `Đơn giao hàng ${no}: ${pending.length} dòng đã xuất kho VinFast quá ${t.notReceivedDays} ngày mà chưa nhận trên PM.` });
    }
  }
  const confirmed = new Map<string, boolean>();
  for (const [no, lines] of doByNo) confirmed.set(no, lines.every((l) => l.receivedAt));
  const late = new Set<string>();
  for (const r of p.received) {
    if (!r.dmsDoNo || late.has(r.dmsDoNo)) continue;
    if (p.now.getTime() - r.receiptAt.getTime() > t.notConfirmedDays * DAY && confirmed.get(r.dmsDoNo) === false) late.add(r.dmsDoNo);
  }
  for (const no of late) out.push({ code: 'DO_NOT_CONFIRMED_DMS', dmsRef: no, message: `Đơn giao hàng ${no} đã nhận trên PM mà DMS chưa có Thời gian nhận hàng. Xác nhận đã nhận hàng trên app DMS.` });

  for (const r of p.received) {
    if (r.qtyExpected && !r.qtyExpected.eq(r.qtyReceived) && p.now.getTime() - r.receiptAt.getTime() <= t.diffDays * DAY) {
      out.push({
        code: 'RECEIPT_QTY_DIFF',
        refId: r.receiptId,
        dmsRef: `${r.dmsDoNo ?? ''}/${r.productCode}`,
        message: `DO ${r.dmsDoNo}, mã ${r.productCode}: giao ${r.qtyExpected.toString()}, nhận ${r.qtyReceived.toString()}. Làm biên bản, báo VinFast.`,
      });
    }
    if (r.stub && !r.stubResolvedAt) {
      out.push({ code: 'VEH_STUB_PENDING', dmsRef: r.serial!, message: `Xe ${r.serial} nhận tạm, chưa có trên file đơn giao hàng DMS (chưa có giá vốn).` });
    }
  }
  return out;
}
