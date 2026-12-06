/**
 * Cách ghi số liệu theo Quy chuẩn dữ liệu, mục A2.
 * - Tiền: đồng, số nguyên, không số lẻ → Decimal (decimal.js, không dùng number cho tiền).
 * - Mã: chữ in hoa, bỏ khoảng trắng thừa; mã toàn số vẫn giữ dạng chữ.
 * - Ngày: ngày/tháng/năm, giờ Việt Nam.
 * - Trạng thái: chép nguyên chữ DMS.
 */

import { Decimal, vnToUtc } from '@vin/shared';
export { vnDay } from '@vin/shared';

export class NormalizeError extends Error {
  constructor(
    readonly field: string,
    readonly raw: unknown,
    message: string,
  ) {
    super(message);
    this.name = 'NormalizeError';
  }
}

export type Cell = string | number | boolean | Date | null | undefined;

export function isBlank(v: Cell): boolean {
  return v === null || v === undefined || (typeof v === 'string' && v.trim() === '');
}

/** Chuỗi gọn: bỏ khoảng trắng hai đầu, gộp khoảng trắng giữa. Giữ nguyên dấu tiếng Việt (NFC). */
export function text(v: Cell): string | null {
  if (isBlank(v)) return null;
  if (v instanceof Date) return v.toISOString();
  return String(v).normalize('NFC').replace(/\s+/g, ' ').trim();
}

/** Trạng thái DMS: chép nguyên chữ (chỉ chuẩn hóa khoảng trắng và Unicode). */
export const status = text;

/**
 * Mã (Mã sản phẩm, Số đơn, Số LSC...): in hoa, bỏ mọi khoảng trắng.
 * Số do Excel trả về (ví dụ Số đơn giao hàng 6013069398) đổi lại thành chữ, không mất số.
 */
export function code(v: Cell, field = 'mã'): string | null {
  if (isBlank(v)) return null;
  if (typeof v === 'number') {
    if (!Number.isSafeInteger(v)) {
      throw new NormalizeError(field, v, `${field}: số quá lớn, Excel đã làm mất chữ số (${v}). Cần lưu cột này dạng chữ.`);
    }
    return String(v);
  }
  return String(v).normalize('NFC').replace(/\s+/g, '').toUpperCase();
}

const VIN_RE = /^[A-HJ-NPR-Z0-9]{17}$/;

/** Số khung: in hoa, không khoảng trắng, đủ 17 ký tự (không có I, O, Q). */
export function vin(v: Cell, field = 'Số khung'): string | null {
  const c = code(v, field);
  if (c === null) return null;
  if (!VIN_RE.test(c)) {
    throw new NormalizeError(field, v, `${field} không hợp lệ: "${c}" (cần 17 ký tự, không có I, O, Q)`);
  }
  return c;
}

/** Số điện thoại VN: chỉ giữ chữ số, đổi +84/84 đầu thành 0. */
export function phone(v: Cell): string | null {
  if (isBlank(v)) return null;
  let d = String(v).replace(/\D/g, '');
  if (d.startsWith('84') && d.length === 11) d = '0' + d.slice(2);
  if (d.length === 9) d = '0' + d; // Excel bỏ số 0 đầu
  return d || null;
}

/**
 * Tiền (đồng, số nguyên). Nhận: 1234567, "1.234.567", "1,234,567", "1 234 567 đ".
 * Có phần lẻ khác 0 → báo lỗi (DMS ghi tiền nguyên đồng).
 */
export function money(v: Cell, field = 'tiền'): Decimal | null {
  if (isBlank(v)) return null;
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) throw new NormalizeError(field, v, `${field}: không phải số`);
    const r = Math.round(v);
    if (Math.abs(v - r) > 1e-6) throw new NormalizeError(field, v, `${field}: có số lẻ (${v}), tiền phải là số nguyên đồng`);
    if (!Number.isSafeInteger(r)) throw new NormalizeError(field, v, `${field}: số quá lớn`);
    return new Decimal(r);
  }
  let s = String(v).trim().replace(/\s|đ|VND|vnđ/gi, '');
  const neg = /^\(.*\)$/.test(s) || s.startsWith('-');
  s = s.replace(/[()\-]/g, '');
  // Dấu phân cách nghìn: '.' hoặc ','. Phần lẻ chỉ chấp nhận khi toàn số 0 (ví dụ "1.000,00").
  const m = s.match(/^(\d{1,3}(?:[.,]\d{3})*|\d+)(?:[.,](\d{1,2}))?$/);
  if (!m) throw new NormalizeError(field, v, `${field}: không đọc được "${v}"`);
  const intPart = m[1]!.replace(/[.,]/g, '');
  const frac = m[2];
  if (frac !== undefined && /[1-9]/.test(frac)) {
    throw new NormalizeError(field, v, `${field}: có số lẻ ("${v}"), tiền phải là số nguyên đồng`);
  }
  const n = new Decimal(intPart);
  return neg ? n.neg() : n;
}

/** Số lượng: số nguyên. */
export function qty(v: Cell, field = 'Số lượng'): number | null {
  if (isBlank(v)) return null;
  const n = typeof v === 'number' ? v : Number(String(v).replace(/[\s.,](?=\d{3}\b)/g, '').replace(',', '.'));
  if (!Number.isFinite(n) || !Number.isInteger(n)) {
    throw new NormalizeError(field, v, `${field}: phải là số nguyên, gặp "${v}"`);
  }
  return n;
}

/** Excel lưu ngày dạng số ngày kể từ 30/12/1899. */
function excelSerialToVn(serial: number): Date {
  const ms = Math.round((serial - 25569) * 86_400_000); // 25569 = 01/01/1970
  const wall = new Date(ms); // giờ "trên tường" ghi trong Excel
  return vnToUtc(wall.getUTCFullYear(), wall.getUTCMonth() + 1, wall.getUTCDate(), wall.getUTCHours(), wall.getUTCMinutes(), wall.getUTCSeconds());
}

/**
 * Ngày / ngày giờ. Nhận: "06/12/2026", "06/12/2026 14:05", "2026-12-06", số ngày Excel, Date.
 * Date do thư viện Excel trả về mang giờ "trên tường" ở UTC → coi là giờ Việt Nam.
 */
export function dateTime(v: Cell, field = 'ngày'): Date | null {
  if (isBlank(v)) return null;
  if (v instanceof Date) {
    return vnToUtc(v.getUTCFullYear(), v.getUTCMonth() + 1, v.getUTCDate(), v.getUTCHours(), v.getUTCMinutes(), v.getUTCSeconds());
  }
  if (typeof v === 'number') return excelSerialToVn(v);
  const s = String(v).trim();
  let m = s.match(/^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{4})(?:[ T,]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
  if (m) {
    const [d, mo, y, h, mi, sec] = [m[1], m[2], m[3], m[4], m[5], m[6]].map((x) => (x === undefined ? 0 : Number(x)));
    if (mo! < 1 || mo! > 12 || d! < 1 || d! > 31) throw new NormalizeError(field, v, `${field}: ngày sai "${s}"`);
    return vnToUtc(y!, mo!, d!, h, mi, sec);
  }
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/);
  if (m) {
    const [y, mo, d, h, mi, sec] = [m[1], m[2], m[3], m[4], m[5], m[6]].map((x) => (x === undefined ? 0 : Number(x)));
    return vnToUtc(y!, mo!, d!, h, mi, sec);
  }
  throw new NormalizeError(field, v, `${field}: không đọc được ngày "${s}" (cần ngày/tháng/năm)`);
}

/** Tên cột để so: bỏ dấu, in thường, gọn khoảng trắng, bỏ ký tự lạ. "Số khung xe (*)" → "so khung xe". */
export function headerKey(h: Cell): string {
  if (isBlank(h)) return '';
  return String(h)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9%]+/g, ' ')
    .trim();
}
