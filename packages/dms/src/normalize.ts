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
  if (d.startsWith('842') && d.length === 12) d = '0' + d.slice(2); // W16: máy bàn +84 2xx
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
  // W44 vòng 4 (Gemini): chỉ nhận dấu âm ở đầu hoặc ngoặc bao ngoài; "100-200", "2026-12-01" rơi vào cột tiền thì báo lỗi.
  s = s.replace(/^\((.*)\)$/, '$1').replace(/^-/, '');
  if (/[()\-]/.test(s)) throw new NormalizeError(field, v, `${field}: không đọc được "${v}"`);
  const p = splitNumber(s);
  if (!p) throw new NormalizeError(field, v, `${field}: không đọc được "${v}"`);
  if (p.frac && /[1-9]/.test(p.frac)) throw new NormalizeError(field, v, `${field}: có số lẻ ("${v}"), tiền phải là số nguyên đồng`);
  const n = new Decimal(p.int);
  return neg ? n.neg() : n;
}

/**
 * Tách phần nguyên / phần lẻ của số dạng chữ (W10b). Có cả '.' và ',' thì dấu đứng sau cùng là dấu thập phân
 * ("28.500.000,000" = 28.500.000; "1,000.00" = 1.000). Chỉ một loại dấu: lặp lại hoặc theo sau đúng 3 chữ số là dấu nghìn
 * ("1.500.000", "1,500"), 1–2 chữ số là phần lẻ ("1000,50"). Nhóm nghìn phải đủ 3 chữ số, sai thì trả null.
 */
export function splitNumber(s: string): { int: string; frac?: string } | null {
  if (!/^\d[\d.,]*$/.test(s)) return null;
  const hasDot = s.includes('.');
  const hasComma = s.includes(',');
  let dec: string | null = null;
  if (hasDot && hasComma) dec = s.lastIndexOf('.') > s.lastIndexOf(',') ? '.' : ',';
  else if (hasDot || hasComma) {
    const sep = hasDot ? '.' : ',';
    const parts = s.split(sep);
    if (parts.length === 2 && parts[1]!.length !== 3) dec = sep;
  }
  let intS = s;
  let frac: string | undefined;
  if (dec) {
    const i = s.lastIndexOf(dec);
    intS = s.slice(0, i);
    frac = s.slice(i + 1);
    if (!/^\d+$/.test(frac) || intS.includes(dec)) return null;
  }
  if (!/^(\d{1,3}([.,]\d{3})*|\d+)$/.test(intS)) return null;
  const seps = new Set(intS.replace(/\d/g, ''));
  if (seps.size > 1) return null;
  return { int: intS.replace(/[.,]/g, ''), frac };
}

/** Số lượng: số nguyên. "1.500" = 1500; "1,5" hay "1.500,5" có phần lẻ → báo lỗi. */
export function qty(v: Cell, field = 'Số lượng'): number | null {
  if (isBlank(v)) return null;
  let n: number;
  if (typeof v === 'number') n = v;
  else {
    const raw = String(v).trim().replace(/\s/g, '');
    const neg = raw.startsWith('-');
    const p = splitNumber(neg ? raw.slice(1) : raw);
    n = !p || (p.frac && /[1-9]/.test(p.frac)) ? NaN : Number(p.int) * (neg ? -1 : 1);
  }
  // W44 vòng 1 (Gemini): số quá lớn (quá 9.007.199.254.740.991) mất chữ số cuối → báo lỗi như money().
  if (!Number.isFinite(n) || !Number.isSafeInteger(n)) {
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

/** W44: ngày có thật (31/02, tháng 13, 25 giờ… là sai), không để Date tự nhảy sang ngày khác. */
function validDate(y: number, mo: number, d: number, h: number, mi: number, sec: number): boolean {
  if (mo < 1 || mo > 12 || d < 1 || h > 23 || mi > 59 || sec > 59) return false;
  return d <= new Date(Date.UTC(y, mo, 0)).getUTCDate();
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
    if (!validDate(y!, mo!, d!, h!, mi!, sec!)) throw new NormalizeError(field, v, `${field}: ngày sai "${s}"`);
    return vnToUtc(y!, mo!, d!, h, mi, sec);
  }
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/);
  if (m) {
    const [y, mo, d, h, mi, sec] = [m[1], m[2], m[3], m[4], m[5], m[6]].map((x) => (x === undefined ? 0 : Number(x)));
    // W44 (kiểm Gemini 10/12): nhánh năm-tháng-ngày trước đây không kiểm → "2026-13-45" lặng lẽ nhảy sang tháng sau.
    if (!validDate(y!, mo!, d!, h!, mi!, sec!)) throw new NormalizeError(field, v, `${field}: ngày sai "${s}"`);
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
