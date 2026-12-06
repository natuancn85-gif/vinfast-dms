/**
 * QR trên CCCD gắn chip (T08 / QT-04 bước 1). Chuỗi dạng
 * `Số CCCD|Số CMND cũ|Họ tên|Ngày sinh ddmmyyyy|Giới tính|Địa chỉ thường trú|Ngày cấp ddmmyyyy`.
 * Địa chỉ trên thẻ cũ có 3 cấp (Xã – Huyện – Tỉnh); DMS dùng 2 cấp (Phường/Xã – Tỉnh/Thành phố) từ 01/7/2025.
 * BẢN TẠM: chỉ bỏ cấp huyện; tên xã, tỉnh sau sáp nhập chưa đổi (cần bảng đổi tên đơn vị hành chính) → `needsCheck`.
 */
export interface CccdInfo {
  idNo: string;
  oldIdNo: string | null;
  name: string;
  /** YYYY-MM-DD */
  birthDate: string | null;
  gender: 'Nam' | 'Nữ' | null;
  /** Địa chỉ như trên thẻ. */
  rawAddress: string;
  /** YYYY-MM-DD */
  issuedAt: string | null;
}

export class CccdQrError extends Error {}

const day8 = (s: string | undefined): string | null => {
  const m = /^(\d{2})(\d{2})(\d{4})$/.exec((s ?? '').trim());
  if (!m) return null;
  const [, d, mo, y] = m;
  const dt = new Date(Date.UTC(+y!, +mo! - 1, +d!));
  if (dt.getUTCDate() !== +d! || dt.getUTCMonth() !== +mo! - 1) return null;
  return `${y}-${mo}-${d}`;
};

export function parseCccdQr(text: string): CccdInfo {
  const p = text.trim().split('|').map((x) => x.trim());
  if (p.length < 6 || !/^\d{12}$/.test(p[0]!)) throw new CccdQrError('Mã QR không phải CCCD gắn chip.');
  const name = p[2]!;
  if (!name) throw new CccdQrError('Mã QR thiếu họ tên.');
  const g = (p[4] ?? '').toLowerCase();
  return {
    idNo: p[0]!,
    oldIdNo: /^\d{9}$/.test(p[1] ?? '') ? p[1]! : null,
    name,
    birthDate: day8(p[3]),
    gender: g === 'nam' ? 'Nam' : g === 'nữ' || g === 'nu' ? 'Nữ' : null,
    rawAddress: p[5] ?? '',
    issuedAt: day8(p[6]),
  };
}

export interface TwoLevelAddress {
  /** Số nhà, thôn, đường (phần trước cấp xã). */
  street: string;
  ward: string;
  province: string;
  /** Địa chỉ ghép lại theo 2 cấp. */
  full: string;
  /** Có bỏ cấp huyện hoặc không chắc → người làm soát lại trước khi chép sang DMS. */
  needsCheck: boolean;
}

const DISTRICT = /^(quận|huyện|thị xã|thành phố|tp\.?)\s/i;
const WARD = /^(phường|xã|thị trấn|đặc khu)\s/i;

/** Đổi địa chỉ 3 cấp sang 2 cấp: bỏ cấp huyện. Không đoán tên đơn vị mới sau sáp nhập. */
export function toTwoLevelAddress(raw: string): TwoLevelAddress {
  const parts = raw.split(',').map((x) => x.trim()).filter(Boolean);
  if (parts.length < 2) return { street: raw.trim(), ward: '', province: '', full: raw.trim(), needsCheck: true };
  const province = parts.at(-1)!;
  let rest = parts.slice(0, -1);
  let dropped = false;
  // cấp huyện là phần ngay trước tỉnh, khi phía trước nó còn cấp xã
  // W10b: thẻ ghi gọn không có chữ "Phường/Xã" ("Tổ 5, Tân Thịnh, Thành phố Hòa Bình, Tỉnh Hòa Bình"): vẫn bỏ cấp huyện,
  // phần ngay trước coi là xã. Luôn để "cần kiểm" (tên xã / tỉnh mới sau sáp nhập người làm sửa tay, phần mềm không đoán).
  const shortWard = rest.length >= 3 && DISTRICT.test(rest.at(-1)!) && !WARD.test(rest.at(-2)!) && !DISTRICT.test(rest.at(-2)!);
  if (rest.length >= 2 && DISTRICT.test(rest.at(-1)!) && (WARD.test(rest.at(-2)!) || shortWard)) {
    rest = rest.slice(0, -1);
    dropped = true;
  }
  const ward = rest.length && (WARD.test(rest.at(-1)!) || shortWard) ? rest.at(-1)! : '';
  const street = (ward ? rest.slice(0, -1) : rest).join(', ');
  const full = [street, ward, province].filter(Boolean).join(', ');
  return { street, ward, province, full, needsCheck: dropped || !ward };
}
