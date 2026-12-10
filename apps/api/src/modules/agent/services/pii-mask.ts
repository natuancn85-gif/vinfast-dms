/**
 * Che dữ liệu khách trước khi gửi ra dịch vụ AI (anh chọn "Cho, che tên và SĐT khách", 06/12/2026).
 * - Theo tên trường: tên khách, SĐT, CCCD, địa chỉ, email → thay bằng nhãn.
 * - Theo nội dung (mọi chuỗi, kể cả câu người dùng gõ): số điện thoại VN, dãy 12 số (CCCD), email.
 * - Tên khách trong câu máy chủ lập đặt trong «…»; bản ghi có SĐT / CCCD thì che cả trường `name` (W13).
 * Không che: số khung, mã DMS, số tiền, tên nhân viên trong ca (không phải dữ liệu khách).
 * Che một chiều: dữ liệu thật không rời máy chủ; câu trả lời của AI giữ nhãn đã che.
 */
// W44 vòng 4 (Gemini): thêm client_name, full_name, ho_ten.
const NAME_KEYS = /^(customer|buyer|owner|contact|receiver|recipient|client|khach)[_]?(full)?[_]?name$|^full[_]?name$|^customer$|^ten[_]?khach|^ho[_]?(va[_]?)?ten$/i;
const PHONE_KEYS = /phone|mobile|^sdt|tel$/i;
const ID_KEYS = /cccd|citizen|idnumber|idno|national/i;
const ADDR_KEYS = /address|^diachi|street|ward/i;
const EMAIL_KEYS = /email/i;

// Đầu số di động / bàn VN: 0 + 9 số, hoặc +84 / 84 + đầu số 3,5,7,8,9 + 8 số. Không dính vào chữ (số khung, mã DMS).
// W16: thêm máy bàn 11 số (02xx xxx xxxx, +84 2xx…) và số có ngoặc "(0912) 345678".
// W43 (Gemini G2): cả SĐT ngăn bằng / hoặc _ (0912/345/678).
const PHONE_RE = /(?<![\p{L}\d])(?:0(?:[\s./_-]?\d){9,10}|\+?84(?:[\s./_-]?\d){9,10})(?![\p{L}\d])/gu;
const PAREN_DIGITS_RE = /\((\d{2,5})\)/g;
// CCCD: 12 số, bắt đầu bằng 0 (mã tỉnh 001–096); W14: kể cả viết cách / chấm / gạch ("001 090 000 001").
const CCCD_RE = /(?<![\w])0\d{2}(?:[\s.-]?\d){9}(?![\w])/g;
// W14: CMND cũ 9 số (hoặc số giấy tờ bất kỳ) đứng sau chữ CMND / CCCD / chứng minh / căn cước. Không che số 9 chữ số đứng một mình (giá xe 330000000).
const ID_CTX_RE = /(cmnd|cmtnd|cmt|cccd|chứng minh|chung minh|căn cước|can cuoc)([^\d\n]{0,20})\d(?:[\s.-]?\d){8,11}(?![\w])/gi;
const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;

// Tên khách trong câu do máy chủ lập (nội dung phiếu duyệt...) luôn đặt trong «…» (W13) để che được.
const MARKED_NAME_RE = /«[^»]*»/g;

// W15: tên người gõ tự do sau từ xưng hô ("khách Nguyễn Văn An", "chị Lan"): 1–4 chữ viết hoa đầu liền nhau.
// W17: kể cả tên viết IN HOA như trên CCCD ("khách NGUYỄN VĂN AN", "KHÁCH NGUYỄN VĂN AN").
// W40 (Gemini vòng 9): tên Việt có thể 5–6 chữ (Nguyễn Thị Thanh Hương …) → che tới 6 chữ viết hoa.
const NAME_CTX_RE = /(?<![\p{L}])(khách hàng|khách|anh|chị|ông|bà|cô|chú|em|Khách hàng|Khách|Anh|Chị|Ông|Bà|Cô|Chú|Em|KHÁCH HÀNG|KHÁCH|ANH|CHỊ|ÔNG|BÀ|CÔ|CHÚ|EM)(\s+)\p{Lu}\p{L}*(?:\s+\p{Lu}\p{L}*){0,5}(?![\p{L}])/gu;
// W17: cụm 2–5 chữ IN HOA toàn bộ liền nhau có dấu tiếng Việt / dạng họ tên ("TRẦN THỊ BÌNH"): coi là họ tên, che. Không che mã (có số), từ 1 chữ.
const UPPER_NAME_RE = /(?<![\p{L}\d])\p{Lu}{1,7}(?:\s+\p{Lu}{1,7}){1,4}(?![\p{L}\d])/gu;
const VI_UPPER = /[ÀÁẢÃẠĂẰẮẲẴẶÂẦẤẨẪẬĐÈÉẺẼẸÊỀẾỂỄỆÌÍỈĨỊÒÓỎÕỌÔỒỐỔỖỘƠỜỚỞỠỢÙÚỦŨỤƯỪỨỬỮỰỲÝỶỸỴ]/u;

/** Chữ có dấu tiếng Việt → không dấu, giữ nguyên độ dài (mỗi ký tự thành đúng một ký tự) để thay đúng vị trí trên câu gốc. */
const VI_FROM = 'àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđ';
const VI_TO = 'aaaaaaaaaaaaaaaaaeeeeeeeeeeeiiiiiooooooooooooooooouuuuuuuuuuuyyyyyd';
const VI_MAP = new Map([...VI_FROM].map((c, i) => [c, VI_TO[i]!] as const));
/** Thường hóa + bỏ dấu, cùng độ dài với chuỗi gốc. Cũng dùng trong SQL (translate) ở ai.service. */
export const viFold = (s: string) => s.split('').map((c) => { const l = c.toLowerCase(); return l.length === 1 ? (VI_MAP.get(l) ?? l) : c; }).join('');
export const VI_FOLD_FROM = VI_FROM;
export const VI_FOLD_TO = VI_TO;

/** Che các tên khách (đã biết, lấy từ danh bạ khách của công ty) có trong câu. W43 (Gemini G2): gõ không dấu / in hoa cũng che. */
export function maskNames(s: string, names: readonly string[]): string {
  let out = s;
  for (const n of [...names].sort((a, b) => b.length - a.length)) {
    const t = viFold(n.trim());
    // W40 (Gemini vòng 11): tên ngắn (2–3 chữ, VD "An", "Bình") cũng che, nhưng chỉ khi đứng thành chữ riêng.
    if (t.length < 2) continue;
    const esc = t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`(?<![\\p{L}\\p{N}])${esc}(?![\\p{L}\\p{N}])`, 'gu');
    const folded = viFold(out);
    let res = '';
    let last = 0;
    for (const m of folded.matchAll(re)) {
      res += out.slice(last, m.index) + '[tên khách đã che]';
      last = m.index! + m[0].length;
    }
    out = res + out.slice(last);
  }
  return out;
}

export function maskText(s: string): string {
  return s
    .replace(MARKED_NAME_RE, '«tên khách đã che»')
    .replace(NAME_CTX_RE, '$1$2[tên đã che]')
    .replace(UPPER_NAME_RE, (m) => (VI_UPPER.test(m) ? '[tên đã che]' : m))
    .replace(EMAIL_RE, '[email đã che]')
    .replace(ID_CTX_RE, '$1$2[CCCD đã che]')
    .replace(CCCD_RE, '[CCCD đã che]')
    .replace(PAREN_DIGITS_RE, '$1')
    .replace(PHONE_RE, '[SĐT đã che]');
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
    const entries = Object.entries(v as Record<string, unknown>);
    // Bản ghi khách (có SĐT / CCCD bên cạnh) hoặc nằm dưới khóa "khách": trường `name` cũng là tên khách (W13).
    const personish = NAME_KEYS.test(key) || /^(customer|buyer|khach)s?$/i.test(key) || entries.some(([k]) => PHONE_KEYS.test(k) || ID_KEYS.test(k) || ADDR_KEYS.test(k) || EMAIL_KEYS.test(k)); // W44 vòng 4: cả bản ghi chỉ có địa chỉ / email
    return Object.fromEntries(entries.map(([k, x]) => [k, personish && /^(name|ten)$/i.test(k) ? maskPii(x, 'customerName') : maskPii(x, k)]));
  }
  return undefined;
}
