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
 * Cẩm nang UI "số có nghĩa": tiền làm tròn để đọc nhanh, tách số và đơn vị (đơn vị viết nhỏ hơn số).
 * 91.800.000 → { num: '91,8', unit: 'triệu' }; 1.250.000.000 → { num: '1,25', unit: 'tỷ' }. Chỉ để hiển thị, không dùng để tính.
 */
export function moneyShort(v: string | null | undefined): { num: string; unit: string } {
  const x = Number(v ?? 0) || 0;
  const a = Math.abs(x);
  const fix = (n: number, d: number) => String(Number(n.toFixed(d))).replace('.', ',');
  if (a >= 1e9) return { num: fix(x / 1e9, 2), unit: 'tỷ' };
  if (a >= 1e6) return { num: fix(x / 1e6, a >= 1e8 ? 0 : 1), unit: 'triệu' };
  if (a >= 1e3) return { num: fix(x / 1e3, 0), unit: 'nghìn' };
  return { num: String(x), unit: '₫' };
}
