/**
 * T12A — Bảng tiền VinFast còn nợ (QC-13). Chỉ đọc ảnh chụp file DMS, không ghi sổ.
 *
 * TỰ ĐẶT (chờ file T12A, 04): ngưỡng ngày, cách nhận "đã duyệt/từ chối/khóa/đã thanh toán" từ chữ trạng thái DMS
 * (danh sách trạng thái ĐXBH, WCS, GSM đầy đủ chưa biết — Quy chuẩn D). Tiền đã về chưa biết từ file DMS:
 * T13 sẽ đóng khoản khi sổ công nợ có tiền.
 */
import { Decimal, vnDay } from '@vin/shared';

export type ReceivableKind = 'dc' | 'warranty' | 'wcs' | 'gsm';

export const KIND_LABEL: Record<ReceivableKind, string> = {
  dc: 'Hỗ trợ bán xe (DC)',
  warranty: 'Bảo hành (ĐXBH chưa vào WCS)',
  wcs: 'Bảo hành (WCS)',
  gsm: 'Hỗ trợ GSM',
};

export interface DcRow {
  dmsDcNo: string;
  dmsStatus: string;
  txnDate: Date | null;
  dmsCreatedAt: Date | null;
  claimTotal: Decimal;
  ocrStatus: string | null;
  reason: string | null;
}
export interface WcRow {
  dmsWcNo: string;
  dmsStatus: string;
  dmsRoNo: string | null;
  dmsCreatedAt: Date | null;
  totalRequested: Decimal;
  approvedAmount: Decimal | null;
  approvedAt: Date | null;
  locked: string | null;
  reason: string | null;
  dmsWcsNo: string | null;
}
export interface WcsRow {
  dmsWcsNo: string;
  settlementPeriod: string;
  dmsCreatedAt: Date | null;
  laborTotal: Decimal | null;
  partsTotal: Decimal | null;
  requestStatus: string;
  lockStatus: string | null;
}
export interface GsmRow {
  dmsGsmNo: string;
  dmsStatus: string;
  paymentPeriod: string | null;
  dmsCreatedAt: Date | null;
  amount: Decimal;
  invoiceNoToVf: string | null;
  dmsSapFiDoc: string | null;
}

export interface ReceivableItem {
  kind: ReceivableKind;
  dmsRef: string;
  /** Số tiền đã đề nghị (theo DMS). */
  requested: Decimal | null;
  /** Số tiền VinFast duyệt (nếu có). */
  approved: Decimal | null;
  /** Số tiền tính là VinFast còn nợ. */
  owed: Decimal;
  dmsStatus: string;
  /** Đang ở bước nào, câu cho người đọc. */
  stage: string;
  daysPending: number | null;
  red: boolean;
  note: string | null;
}

export interface ReceivableAlert {
  code: string;
  dmsRef: string;
  message: string;
}

export const THRESHOLDS = {
  /** Chờ HO xử lý quá số ngày này → DC_WAITING_LONG (QC-08). */
  dcWaitingDays: 15,
};

const norm = (s: string | null | undefined) => (s ?? '').normalize('NFC').toLowerCase();
const isRejected = (s: string) => /từ chối/.test(norm(s));
const isCancelled = (s: string) => /hủy|huỷ/.test(norm(s));
const isPaid = (s: string) => /đã thanh toán|hoàn thành/.test(norm(s));
const isLocked = (s: string | null) => {
  const v = norm(s).trim();
  return v !== '' && !/^(không|no|false|0|chưa|không khoá|không khóa|mở khoá|mở khóa)$/.test(v);
};

function days(from: Date | null, now: Date): number | null {
  if (!from) return null;
  return Math.max(0, Math.round((Date.parse(vnDay(now)) - Date.parse(vnDay(from))) / 86_400_000));
}

const fmt = (d: Decimal) => d.toFixed(0).replace(/\B(?=(\d{3})+(?!\d))/g, '.') + ' ₫';

/** "11/2026" → số tháng tuyệt đối; sai định dạng → null. */
function periodIndex(p: string | null): number | null {
  const m = (p ?? '').match(/^(\d{1,2})\/(\d{4})$/);
  return m ? Number(m[2]) * 12 + Number(m[1]) - 1 : null;
}

// eslint-disable-next-line complexity -- nợ kỹ thuật W51 (docs/no-ky-thuat.md)
export function buildReceivables(input: { dc: DcRow[]; wc: WcRow[]; wcs: WcsRow[]; gsm: GsmRow[] }, now: Date) {
  const items: ReceivableItem[] = [];
  const alerts: ReceivableAlert[] = [];

  // ---- Hỗ trợ bán xe (DC)
  for (const r of input.dc) {
    if (isCancelled(r.dmsStatus)) continue;
    const d = days(r.txnDate ?? r.dmsCreatedAt, now);
    const sapOk = /sap phê duyệt/.test(norm(r.dmsStatus));
    const rejected = isRejected(r.dmsStatus);
    const waitingLong = /chờ ho/.test(norm(r.dmsStatus)) && d !== null && d > THRESHOLDS.dcWaitingDays;
    const ocrBad = /không khớp/.test(norm(r.ocrStatus));
    if (rejected) alerts.push({ code: 'DC_REJECTED', dmsRef: r.dmsDcNo, message: `Đề nghị ${r.dmsDcNo} (${fmt(r.claimTotal)}) bị ${r.dmsStatus}. Lý do: ${r.reason ?? 'chưa rõ'}. Sửa rồi gửi lại.` });
    if (waitingLong) alerts.push({ code: 'DC_WAITING_LONG', dmsRef: r.dmsDcNo, message: `Đề nghị ${r.dmsDcNo} chờ HO xử lý ${d} ngày.` });
    if (ocrBad && !sapOk) alerts.push({ code: 'DC_OCR_MISMATCH', dmsRef: r.dmsDcNo, message: `Đề nghị ${r.dmsDcNo}: AI của DMS báo Không khớp. Kiểm lại thứ tự hóa đơn, chứng từ theo bảng kê.` });
    items.push({
      kind: 'dc',
      dmsRef: r.dmsDcNo,
      requested: r.claimTotal,
      approved: sapOk ? r.claimTotal : null,
      owed: r.claimTotal,
      dmsStatus: r.dmsStatus,
      stage: sapOk ? 'Đã duyệt, chờ tiền' : rejected ? 'Bị từ chối, cần sửa gửi lại' : 'Đang chờ duyệt',
      daysPending: d,
      red: rejected || waitingLong || (ocrBad && !sapOk),
      note: rejected ? r.reason : ocrBad ? 'OCR: Không khớp' : null,
    });
  }

  // ---- Bảo hành: ĐXBH chưa vào WCS
  const wcsNos = new Set(input.wcs.map((w) => w.dmsWcsNo));
  for (const r of input.wc) {
    if (isCancelled(r.dmsStatus)) continue;
    if (r.dmsWcsNo && wcsNos.has(r.dmsWcsNo)) continue; // đã tính trong WCS
    const rejected = isRejected(r.dmsStatus) || isLocked(r.locked);
    const approved = !rejected && r.approvedAmount !== null;
    const less = approved && r.approvedAmount!.lt(r.totalRequested);
    if (rejected) alerts.push({ code: 'WTY_REJECTED', dmsRef: r.dmsWcNo, message: `ĐXBH ${r.dmsWcNo} bị ${isLocked(r.locked) ? 'khóa' : r.dmsStatus}. Lý do: ${r.reason ?? 'chưa rõ'}. Quản lý chọn khách trả hoặc đại lý chịu.` });
    if (approved && !r.dmsWcsNo) alerts.push({ code: 'WTY_NOT_IN_WCS', dmsRef: r.dmsWcNo, message: `ĐXBH ${r.dmsWcNo} đã duyệt ${fmt(r.approvedAmount!)} mà chưa vào Yêu cầu thanh toán (WCS).` });
    if (less) alerts.push({ code: 'WTY_APPROVED_LESS', dmsRef: r.dmsWcNo, message: `ĐXBH ${r.dmsWcNo} duyệt ${fmt(r.approvedAmount!)}, ít hơn yêu cầu ${fmt(r.totalRequested)}.` });
    items.push({
      kind: 'warranty',
      dmsRef: r.dmsWcNo,
      requested: r.totalRequested,
      approved: approved ? r.approvedAmount : null,
      owed: approved ? r.approvedAmount! : r.totalRequested,
      dmsStatus: r.dmsStatus,
      stage: rejected ? 'Bị từ chối/khóa' : approved ? 'Đã duyệt, chưa vào WCS' : 'Đang chờ duyệt',
      daysPending: days(r.approvedAt ?? r.dmsCreatedAt, now),
      red: rejected || less,
      note: rejected ? r.reason : null,
    });
  }

  // ---- Bảo hành: WCS
  const nowIdx = periodIndex(`${vnDay(now).slice(5, 7)}/${vnDay(now).slice(0, 4)}`)!;
  for (const r of input.wcs) {
    if (isPaid(r.requestStatus) || isCancelled(r.requestStatus)) continue;
    const owed = (r.laborTotal ?? new Decimal(0)).plus(r.partsTotal ?? 0);
    const p = periodIndex(r.settlementPeriod);
    const late = /^mở$/.test(norm(r.requestStatus).trim()) && p !== null && nowIdx - p >= 2;
    if (late) alerts.push({ code: 'WCS_OPEN_LATE', dmsRef: r.dmsWcsNo, message: `Yêu cầu thanh toán ${r.dmsWcsNo} kỳ ${r.settlementPeriod} vẫn Mở (${fmt(owed)} trước VAT).` });
    items.push({
      kind: 'wcs',
      dmsRef: r.dmsWcsNo,
      requested: owed,
      approved: null,
      owed,
      dmsStatus: r.requestStatus + (r.lockStatus ? ` · ${r.lockStatus}` : ''),
      stage: `Kỳ ${r.settlementPeriod}, chờ VinFast thanh toán`,
      daysPending: days(r.dmsCreatedAt, now),
      red: late,
      note: 'Số trước VAT',
    });
  }

  // ---- GSM
  for (const r of input.gsm) {
    if (isPaid(r.dmsStatus) || isCancelled(r.dmsStatus)) continue;
    const rejected = isRejected(r.dmsStatus);
    const approved = !rejected && (!!r.dmsSapFiDoc || (/duyệt/.test(norm(r.dmsStatus)) && !/chờ/.test(norm(r.dmsStatus))));
    const noInvoice = approved && !r.invoiceNoToVf;
    if (noInvoice) alerts.push({ code: 'GSM_NO_INVOICE', dmsRef: r.dmsGsmNo, message: `Hồ sơ GSM ${r.dmsGsmNo} đã duyệt mà chưa có Số HĐ xuất cho VF. Kế toán xuất hóa đơn rồi ghi số trên DMS.` });
    items.push({
      kind: 'gsm',
      dmsRef: r.dmsGsmNo,
      requested: r.amount,
      approved: approved ? r.amount : null,
      owed: r.amount,
      dmsStatus: r.dmsStatus,
      stage: rejected ? 'Bị từ chối' : r.dmsSapFiDoc ? 'VinFast đã ghi nhận, chờ tiền' : approved ? 'Đã duyệt, cần xuất hóa đơn cho VF' : 'Đang chờ duyệt',
      daysPending: days(r.dmsCreatedAt, now),
      red: rejected || noInvoice,
      note: null,
    });
  }

  items.sort((a, b) => Number(b.red) - Number(a.red) || (b.daysPending ?? 0) - (a.daysPending ?? 0));
  const totals = (Object.keys(KIND_LABEL) as ReceivableKind[]).map((k) => {
    const its = items.filter((i) => i.kind === k);
    return {
      kind: k,
      label: KIND_LABEL[k],
      count: its.length,
      owed: its.reduce((s, i) => s.plus(i.owed), new Decimal(0)),
      red: its.filter((i) => i.red).reduce((s, i) => s.plus(i.owed), new Decimal(0)),
    };
  });
  const grand = totals.reduce((s, t) => s.plus(t.owed), new Decimal(0));
  return { items, totals, grand, alerts };
}

/** Mã cảnh báo T12A (đăng ký với trung tâm cảnh báo). */
export const RECEIVABLE_ALERT_CODES = ['DC_REJECTED', 'DC_WAITING_LONG', 'DC_OCR_MISMATCH', 'WTY_REJECTED', 'WTY_NOT_IN_WCS', 'WTY_APPROVED_LESS', 'WCS_OPEN_LATE', 'GSM_NO_INVOICE'] as const;
