/** T11 / QT-07 — luật thuần bảo hành: hạn xe, hạng mục không bảo hành, hồ sơ thiếu gì, cảnh báo theo từng dòng. */
import { Decimal, type AlertDto as Alert } from '@vin/shared';

export const WARRANTY_THRESHOLDS = {
  /** Chưa có chính sách cho mẫu xe: tạm 36 tháng. */
  defaultMonths: 36,
  /** Lệnh có dòng bảo hành đóng quá số ngày mà chưa thấy ĐXBH trên DMS → WTY_NO_CLAIM. */
  noClaimDays: 3,
  /** Phụ tùng cũ nằm kho xác quá số ngày → SCRAP_AGING. */
  scrapAgingDays: 90,
} as const;
export const WARRANTY_ALERTS = ['WTY_NO_CLAIM', 'SCRAP_MISSING', 'SCRAP_AGING', 'APV_WTY_DIFF'] as const;

/** Hạng mục thường không được bảo hành (06 QT-07 bước 1). Danh mục có cờ riêng; tên chứa các chữ này cũng coi là không bảo hành. */
export const WTY_EXCLUDED_WORDS = ['má phanh', 'lốp', 'săm', 'cầu chì', 'bóng đèn', 'dầu', 'nhớt', 'gạt mưa'];

export function isExcluded(it: { wtyExcluded: boolean; name: string }): boolean {
  if (it.wtyExcluded) return true;
  const n = it.name.toLowerCase();
  return WTY_EXCLUDED_WORDS.some((w) => n.includes(w));
}

export function pickPolicy<T extends { modelPrefix: string }>(policies: readonly T[], productCode: string | null): T | null {
  if (!productCode) return null;
  return [...policies].filter((p) => productCode.toUpperCase().startsWith(p.modelPrefix.toUpperCase())).sort((a, b) => b.modelPrefix.length - a.modelPrefix.length)[0] ?? null;
}

function addMonths(d: Date, m: number): Date {
  const r = new Date(d);
  r.setUTCMonth(r.getUTCMonth() + m);
  return r;
}

export interface WarrantyState {
  status: 'valid' | 'expired' | 'unknown';
  start: Date | null;
  end: Date | null;
  maxKm: number | null;
  reason: string;
}

export function warrantyState(p: { start: Date | null; months: number; maxKm: number | null; odometer: number | null; at: Date }): WarrantyState {
  if (!p.start) return { status: 'unknown', start: null, end: null, maxKm: p.maxKm, reason: 'chưa biết ngày giao xe (xe không bán qua PM, file DMS chưa có ngày giao)' };
  const end = addMonths(p.start, p.months);
  if (p.at > end) return { status: 'expired', start: p.start, end, maxKm: p.maxKm, reason: `hết hạn ngày ${end.toISOString().slice(0, 10)}` };
  if (p.maxKm !== null && p.odometer !== null && p.odometer > p.maxKm) return { status: 'expired', start: p.start, end, maxKm: p.maxKm, reason: `quá ${p.maxKm} km (${p.odometer} km)` };
  return { status: 'valid', start: p.start, end, maxKm: p.maxKm, reason: '' };
}

export interface WtyLine {
  id: string;
  lineType: 'labor' | 'part';
  productCode: string;
  qty: Decimal;
  scrapped: number;
}

/** Hồ sơ ĐXBH còn thiếu gì (màn lệnh báo ngay). */
export function claimMissing(p: { lines: readonly WtyLine[]; odometer: number | null; photos: number; faultCodes: number }): string[] {
  const out: string[] = [];
  if (p.odometer === null) out.push('số km');
  for (const l of p.lines.filter((x) => x.lineType === 'part')) {
    const need = l.qty.toNumber();
    if (l.scrapped < need) out.push(`${l.productCode}: còn ${need - l.scrapped} phụ tùng cũ chưa quét vào kho xác`);
  }
  if (p.lines.some((l) => l.lineType === 'part') && !p.faultCodes) out.push('mã hư hỏng');
  if (!p.photos) out.push('ảnh');
  return out;
}

export interface RoWty {
  id: string;
  roNo: string;
  status: string;
  closedAt: Date | null;
  dmsRoNo: string | null;
  wtyLines: number;
  missingScrap: number;
}
export interface WcRow {
  dmsWcNo: string;
  dmsRoNo: string | null;
  totalRequested: Decimal;
  approvedAmount: Decimal | null;
  rejected: boolean;
}

export function warrantyAlerts(p: { ros: readonly RoWty[]; wcs: readonly WcRow[]; decided: ReadonlySet<string>; scrap: readonly { id: string; productCode: string; oldSerial: string; at: Date }[]; now: Date }): Alert[] {
  const t = WARRANTY_THRESHOLDS;
  const out: Alert[] = [];
  const wcByRo = new Map<string, WcRow[]>();
  for (const w of p.wcs) if (w.dmsRoNo) wcByRo.set(w.dmsRoNo, [...(wcByRo.get(w.dmsRoNo) ?? []), w]);
  const day = 86_400_000;
  for (const r of p.ros) {
    if (!r.wtyLines) continue;
    if (r.status === 'done' && r.missingScrap > 0) out.push({ code: 'SCRAP_MISSING', refId: r.id, message: `Lệnh ${r.roNo}: còn ${r.missingScrap} phụ tùng bảo hành cũ chưa quét vào kho xác.` });
    if (r.status === 'closed' && r.closedAt && p.now.getTime() - r.closedAt.getTime() > t.noClaimDays * day && !(r.dmsRoNo && wcByRo.has(r.dmsRoNo)))
      out.push({ code: 'WTY_NO_CLAIM', refId: r.id, message: `Lệnh ${r.roNo} có dòng bảo hành, đóng quá ${t.noClaimDays} ngày mà chưa thấy ĐXBH trên DMS.` });
    for (const w of r.dmsRoNo ? (wcByRo.get(r.dmsRoNo) ?? []) : []) {
      const less = w.approvedAmount !== null && w.approvedAmount.lt(w.totalRequested);
      if ((w.rejected || less) && !p.decided.has(w.dmsWcNo))
        out.push({ code: 'APV_WTY_DIFF', refId: r.id, dmsRef: w.dmsWcNo, message: `ĐXBH ${w.dmsWcNo} (lệnh ${r.roNo}) ${w.rejected ? 'bị từ chối' : 'duyệt thiếu'}: quản lý chọn khách trả hay đại lý chịu.` });
    }
  }
  for (const s of p.scrap)
    if (p.now.getTime() - s.at.getTime() > t.scrapAgingDays * day) out.push({ code: 'SCRAP_AGING', refId: s.id, message: `Phụ tùng cũ ${s.productCode} serial ${s.oldSerial} nằm kho xác quá ${t.scrapAgingDays} ngày.` });
  return out;
}
