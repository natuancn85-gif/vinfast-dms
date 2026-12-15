/** Hiển thị theo quy ước 05 mục 4: tiền 1.234.567 ₫, ngày dd/mm/yyyy giờ Việt Nam, số lượng bỏ số 0 thừa. */
import { formatDate, formatMoney, money, VN_OFFSET_MIN } from '@vin/shared';

/** API trả tiền dạng chuỗi ("1234567", "-50000"). */
export function fmtMoney(v: string | null | undefined): string {
  if (v === null || v === undefined || v === '') return '';
  try {
    return formatMoney(money(v));
  } catch {
    return v;
  }
}

export function fmtDate(v: string | Date | null | undefined): string {
  if (!v) return '';
  const d = typeof v === 'string' ? new Date(v) : v;
  return Number.isNaN(d.getTime()) ? '' : formatDate(d);
}

export function fmtDateTime(v: string | Date | null | undefined): string {
  if (!v) return '';
  const d = typeof v === 'string' ? new Date(v) : v;
  if (Number.isNaN(d.getTime())) return '';
  const t = new Date(d.getTime() + VN_OFFSET_MIN * 60_000).toISOString().slice(11, 16);
  return `${formatDate(d)} ${t}`;
}

export function fmtQty(v: string | number | null | undefined): string {
  if (v === null || v === undefined || v === '') return '';
  const s = String(v);
  if (!s.includes('.')) return s;
  return s.replace(/\.?0+$/, '').replace('.', ',');
}

const VIN_RE = /^[A-HJ-NPR-Z0-9]{17}$/;
export const normalizeCode = (s: string) => s.normalize('NFC').replace(/\s+/g, '').toUpperCase();
export const isVin = (s: string) => VIN_RE.test(normalizeCode(s));

/** Che số điện thoại khi hiện ở danh sách chung: 0912***678. */
export const maskPhone = (p: string | null | undefined) => (p && p.length >= 7 ? `${p.slice(0, 4)}***${p.slice(-3)}` : (p ?? ''));

/**
 * W48 (cẩm nang mục 9): số tiền làm tròn để đọc nhanh, tách đơn vị để hiện nhỏ hơn số.
 * "359860000" → { num: "359,9", unit: "triệu ₫" }; dưới 1 triệu giữ đủ số: { num: "850.000", unit: "₫" }.
 */
export function moneyParts(v: string | null | undefined): { num: string; unit: string } {
  const x = Number(v ?? 0) || 0;
  const a = Math.abs(x);
  const sign = x < 0 ? '−' : '';
  const one = (y: number) => {
    const r = Math.round(y * 10) / 10;
    return (Number.isInteger(r) ? String(r) : r.toFixed(1)).replace('.', ',');
  };
  if (a >= 1e9) return { num: sign + one(a / 1e9), unit: 'tỷ ₫' };
  if (a >= 1e6) return { num: sign + one(a / 1e6), unit: 'triệu ₫' };
  return { num: sign + fmtMoney(String(Math.round(a))).replace(/\s*₫$/, ''), unit: '₫' };
}
