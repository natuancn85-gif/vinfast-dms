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

/** W44 vòng 5 (Gemini): ô số lượng (dòng lệnh xưởng, xuất kho, nhận chuyển kho) chỉ một dấu chấm, tối đa 3 số lẻ ("1.2.3" không thành NaN). */
export const oneDot = (v: string) => {
  const [i = '', ...rest] = v.replace(/,/g, '.').replace(/[^\d.]/g, '').split('.');
  return rest.length ? `${i}.${rest.join('').slice(0, 3)}` : i;
};
