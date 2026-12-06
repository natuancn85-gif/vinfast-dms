/**
 * Che dữ liệu khách trước khi gửi ra dịch vụ AI (anh chọn "Cho, che tên và SĐT khách", 06/12/2026).
 * - Theo tên trường: tên khách, SĐT, CCCD, địa chỉ, email → thay bằng nhãn.
 * - Theo nội dung (mọi chuỗi, kể cả câu người dùng gõ): số điện thoại VN, dãy 12 số (CCCD), email.
 * Không che: số khung, mã DMS, số tiền, tên nhân viên trong ca (không phải dữ liệu khách).
 * Che một chiều: dữ liệu thật không rời máy chủ; câu trả lời của AI giữ nhãn đã che.
 */
const NAME_KEYS = /^(customer|buyer|owner|contact|receiver|recipient|khach)[_]?(full)?name$|^fullname$|^customer$|^ten[_]?khach/i;
const PHONE_KEYS = /phone|mobile|^sdt|tel$/i;
const ID_KEYS = /cccd|citizen|idnumber|idno|national/i;
const ADDR_KEYS = /address|^diachi|street|ward/i;
const EMAIL_KEYS = /email/i;

// Đầu số di động / bàn VN: 0 + 9 số, hoặc +84 / 84 + đầu số 3,5,7,8,9 + 8 số. Không dính vào chữ (số khung, mã DMS).
const PHONE_RE = /(?<![\w])(?:0\d(?:[\s.-]?\d){8}|\+?84[\s.-]?[35789](?:[\s.-]?\d){8})(?![\w])/g;
// CCCD: 12 số, bắt đầu bằng 0 (mã tỉnh 001–096).
const CCCD_RE = /(?<![\w])0\d{11}(?![\w])/g;
const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;

export function maskText(s: string): string {
  return s.replace(EMAIL_RE, '[email đã che]').replace(CCCD_RE, '[CCCD đã che]').replace(PHONE_RE, '[SĐT đã che]');
}

export function maskPii(v: unknown, key = ''): unknown {
  if (v === null || v === undefined) return v;
  if (typeof v === 'string') {
    if (NAME_KEYS.test(key)) return '[tên khách đã che]';
    if (PHONE_KEYS.test(key)) return '[SĐT đã che]';
    if (ID_KEYS.test(key)) return '[CCCD đã che]';
    if (ADDR_KEYS.test(key)) return '[địa chỉ đã che]';
    if (EMAIL_KEYS.test(key)) return '[email đã che]';
    return maskText(v);
  }
  if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'bigint') return typeof v === 'bigint' ? v.toString() : v;
  if (v instanceof Date) return v.toISOString();
  if (Array.isArray(v)) return v.map((x) => maskPii(x, key));
  if (typeof v === 'object') {
    // Decimal và các lớp có toJSON: lấy dạng JSON trước.
    const o = typeof (v as { toJSON?: unknown }).toJSON === 'function' ? (v as { toJSON: () => unknown }).toJSON() : v;
    if (o !== v) return maskPii(o, key);
    return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, maskPii(x, k)]));
  }
  return undefined;
}
