/**
 * T12B (QT-08) — luật thuần của đợt claim hỗ trợ bán xe (DC) và GSM. Không đọc DB.
 *
 * TỰ ĐẶT (chờ file T12, 04 và file xuất thật): ngưỡng ngày, chữ trạng thái "Chưa tạo" của Danh sách đơn hàng claim,
 * cách nhận số hóa đơn trong tên file PDF, giới hạn 10MB mỗi file (06 QT-08 bước 2).
 */
import { Decimal, vnDay } from '@vin/shared';

export const CLAIM_THRESHOLDS = {
  /** Đơn đã xuất hóa đơn quá số ngày này mà DMS chưa có đề nghị → CLAIM_ORDER_NO_DC. */
  noDcDays: 7,
  /** Mỗi file tải lên DMS không quá 10MB (06 QT-08). */
  maxFileBytes: 10 * 1024 * 1024,
};

export const CLAIM_ALERTS = ['CLAIM_ORDER_NO_DC', 'CLAIM_AMOUNT_DIFF'] as const;

const norm = (s: string | null | undefined) => (s ?? '').normalize('NFC').toLowerCase().trim();

/** Danh sách đơn hàng claim, tab "Chưa tạo" (chữ TẠM). */
export const isClaimNotCreated = (claimStatus: string | null | undefined) => /chưa tạo|chưa claim|^mới$/.test(norm(claimStatus));

export type DcStage = 'pending' | 'rejected' | 'approved' | 'cancelled';
/** Cùng cách đọc chữ trạng thái với bảng tiền VinFast nợ (T12A). */
export function dcStage(dmsStatus: string | null | undefined): DcStage {
  const s = norm(dmsStatus);
  if (/hủy|huỷ/.test(s)) return 'cancelled';
  if (/từ chối/.test(s)) return 'rejected';
  if (/sap phê duyệt|đã thanh toán|hoàn thành/.test(s)) return 'approved';
  return 'pending';
}

/** GSM coi là VinFast đã duyệt (ghi nhận được) khi trạng thái có "duyệt"/"hoàn thành"/"đã thanh toán" và không phải chờ / từ chối. */
export function gsmApproved(dmsStatus: string | null | undefined): boolean {
  const s = norm(dmsStatus);
  if (/từ chối|hủy|huỷ|chờ/.test(s)) return false;
  return /duyệt|hoàn thành|đã thanh toán/.test(s);
}

export interface PolicyLite {
  id: string;
  code: string;
  modelPrefix: string | null;
  amount: string;
  validFrom: string;
  validTo: string | null;
  needsThanks: boolean;
}

/** Chính sách áp cho xe: còn hiệu lực ngày xuất hóa đơn, đầu mã khớp; nhiều cái thì đầu mã dài nhất, rồi bắt đầu muộn nhất. */
export function pickClaimPolicy<P extends PolicyLite>(policies: P[], productCode: string, invoiceDay: string): P | null {
  const code = productCode.toUpperCase();
  const ok = policies.filter((p) => p.validFrom <= invoiceDay && (!p.validTo || invoiceDay <= p.validTo) && (!p.modelPrefix || code.startsWith(p.modelPrefix.toUpperCase())));
  ok.sort((a, b) => (b.modelPrefix?.length ?? 0) - (a.modelPrefix?.length ?? 0) || b.validFrom.localeCompare(a.validFrom));
  return ok[0] ?? null;
}

const stripZeros = (s: string) => s.replace(/^0+/, '') || '0';

/**
 * Số hóa đơn trong tên file: lấy các cụm số (≥ 4 chữ số), so với danh sách số hóa đơn cần (bỏ số 0 đầu).
 * Khớp đúng một số → trả số đó; không khớp hoặc khớp nhiều → null (người làm gắn tay).
 */
export function invoiceNoFromFileName(fileName: string, wanted: string[]): string | null {
  // W21: hai số hóa đơn khác ký hiệu nhưng trùng phần số (1C25TAA-0001234 / 1C26TAA-0001234) → không đoán, để gắn tay.
  const byKey = new Map<string, string | null>();
  for (const w of wanted) {
    const k = stripZeros(w.replace(/\D/g, ''));
    byKey.set(k, byKey.has(k) && byKey.get(k) !== w ? null : w);
  }
  const hits = new Set<string>();
  for (const m of fileName.matchAll(/\d{4,}/g)) {
    const k = stripZeros(m[0]);
    if (byKey.has(k) && byKey.get(k) === null) return null;
    const w = byKey.get(k);
    if (w) hits.add(w);
  }
  return hits.size === 1 ? [...hits][0]! : null;
}

/** Số khung (17 ký tự) trong tên file chứng từ tri ân. */
export function vinFromFileName(fileName: string, vins: string[]): string | null {
  const up = fileName.toUpperCase();
  const hits = vins.filter((v) => up.includes(v.toUpperCase()));
  return hits.length === 1 ? hits[0]! : null;
}

/** Chia các phần (theo thứ tự) thành nhóm, mỗi nhóm tổng ≤ max (một phần to hơn max thì đứng riêng). */
export function chunkBySize<T>(parts: T[], size: (t: T) => number, max: number): T[][] {
  const out: T[][] = [];
  let cur: T[] = [];
  let sum = 0;
  for (const p of parts) {
    const n = size(p);
    if (cur.length && sum + n > max) {
      out.push(cur);
      cur = [];
      sum = 0;
    }
    cur.push(p);
    sum += n;
  }
  if (cur.length) out.push(cur);
  return out;
}

export interface LineCheck {
  hasPolicy: boolean;
  invoiceNo: string | null;
  hasInvoiceFile: boolean;
  needsThanks: boolean;
  hasThanksFile: boolean;
  /** Số tiền DMS (Danh sách đơn hàng claim) nếu có. */
  dmsAmount: string | null;
  amount: string;
}

/** Vì sao dòng chưa đủ để tạo hồ sơ. Câu cho người đọc. */
export function lineProblems(c: LineCheck): string[] {
  const p: string[] = [];
  if (!c.hasPolicy) p.push('Không có chính sách hỗ trợ khớp mẫu xe / ngày hóa đơn');
  if (!c.invoiceNo) p.push('Chưa có số hóa đơn');
  else if (!c.hasInvoiceFile) p.push('Chưa có file PDF hóa đơn');
  if (c.needsThanks && !c.hasThanksFile) p.push('Chưa có chứng từ tri ân');
  if (c.dmsAmount !== null && !new Decimal(c.dmsAmount).eq(c.amount)) p.push(`Số tiền khác DMS (${c.dmsAmount})`);
  return p;
}

/** Vấn đề chặn tạo hồ sơ (khác số tiền DMS chỉ là cảnh báo). */
export const isBlocking = (problem: string) => !problem.startsWith('Số tiền khác DMS');

export interface ClaimOrderRow {
  dmsSoCode: string;
  vin: string | null;
  claimStatus: string;
  dmsDcNo: string | null;
  invoicedAt: Date | null;
  dmsAmount: string | null;
  /** Số tiền theo chính sách PM (dòng đợt claim còn hiệu lực), nếu có. */
  pmAmount: string | null;
}

export function claimAlerts(rows: ClaimOrderRow[], now: Date) {
  const out: { code: string; dmsRef: string; message: string }[] = [];
  const today = Date.parse(vnDay(now));
  for (const r of rows) {
    if (isClaimNotCreated(r.claimStatus) && !r.dmsDcNo && r.invoicedAt) {
      const d = Math.round((today - Date.parse(vnDay(r.invoicedAt))) / 86_400_000);
      if (d > CLAIM_THRESHOLDS.noDcDays) out.push({ code: 'CLAIM_ORDER_NO_DC', dmsRef: r.dmsSoCode, message: `Đơn ${r.dmsSoCode}${r.vin ? ` (xe ${r.vin})` : ''} đã xuất hóa đơn ${d} ngày mà chưa có đề nghị hỗ trợ. Đưa vào đợt claim tuần.` });
    }
    if (r.dmsAmount !== null && r.pmAmount !== null && !new Decimal(r.dmsAmount).eq(r.pmAmount)) {
      out.push({ code: 'CLAIM_AMOUNT_DIFF', dmsRef: r.dmsSoCode, message: `Đơn ${r.dmsSoCode}: DMS ghi hỗ trợ ${r.dmsAmount}đ, chính sách trên PM ${r.pmAmount}đ. Kiểm lại chính sách.` });
    }
  }
  return out;
}
