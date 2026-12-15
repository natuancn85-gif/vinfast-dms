/**
 * W49 (anh dặn): bán hàng chọn chuyển khoản thì hiện mã QR có sẵn số tiền phải trả, khách quét bằng app ngân hàng là chuyển đúng.
 * Mã theo chuẩn VietQR (NAPAS, EMVCo): tự tạo ngay trên máy, không gửi số tài khoản / số tiền ra dịch vụ ngoài.
 * Tên ngân hàng ở Kế toán → Tài khoản ngân hàng là chữ tự do: dò ra mã BIN theo bảng dưới (không dấu, không phân biệt hoa thường).
 */

/** Mã BIN (6 số) của các ngân hàng hay dùng, kèm các cách gọi thường gặp. */
const BANKS: [bin: string, names: string[]][] = [
  ['970436', ['vietcombank', 'vcb', 'ngoai thuong']],
  ['970415', ['vietinbank', 'ctg', 'cong thuong']],
  ['970418', ['bidv', 'dau tu va phat trien']],
  ['970405', ['agribank', 'nong nghiep']],
  ['970407', ['techcombank', 'tcb', 'ky thuong']],
  ['970422', ['mbbank', 'mb bank', 'mb', 'quan doi']],
  ['970416', ['acb', 'a chau']],
  ['970432', ['vpbank', 'vp bank', 'viet nam thinh vuong']],
  ['970423', ['tpbank', 'tp bank', 'tien phong']],
  ['970403', ['sacombank', 'stb', 'sai gon thuong tin']],
  ['970437', ['hdbank', 'hd bank']],
  ['970441', ['vib', 'quoc te']],
  ['970443', ['shb', 'sai gon ha noi']],
  ['970448', ['ocb', 'phuong dong']],
  ['970426', ['msb', 'maritime', 'hang hai']],
  ['970440', ['seabank', 'dong nam a']],
  ['970449', ['lpbank', 'lienvietpostbank', 'lien viet', 'loc phat']],
  ['970431', ['eximbank', 'xuat nhap khau']],
  ['970428', ['nam a', 'namabank']],
  ['970409', ['bac a', 'bacabank']],
  ['970412', ['pvcombank', 'dai chung']],
  ['970433', ['vietbank', 'viet nam thuong tin']],
  ['970454', ['bvbank', 'ban viet', 'vietcapital']],
  ['970452', ['kienlongbank', 'kien long']],
  ['970419', ['ncb', 'quoc dan']],
  ['970425', ['abbank', 'an binh']],
  ['970438', ['baovietbank', 'bao viet']],
  ['970427', ['vietabank', 'viet a']],
  ['970429', ['scb', 'sai gon']],
  ['970400', ['saigonbank', 'sai gon cong thuong']],
];

const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** Mã BIN theo tên ngân hàng (chữ tự do); không nhận ra thì null. Ưu tiên cách gọi dài nhất khớp (tránh "sai gon" ăn "sai gon thuong tin"). */
export function bankBin(name: string): string | null {
  const n = ` ${fold(name).replace(/^ngan hang /, '')} `;
  let best: { bin: string; len: number } | null = null;
  for (const [bin, names] of BANKS)
    for (const x of names) if (n.includes(` ${x} `) && (!best || x.length > best.len)) best = { bin, len: x.length };
  return best?.bin ?? null;
}

const tlv = (id: string, v: string) => `${id}${String(v.length).padStart(2, '0')}${v}`;

/** CRC16-CCITT (0x1021, bắt đầu 0xFFFF) theo EMVCo. */
export function crc16(s: string): string {
  let c = 0xffff;
  for (const ch of new TextEncoder().encode(s)) {
    c ^= ch << 8;
    for (let k = 0; k < 8; k++) c = c & 0x8000 ? ((c << 1) ^ 0x1021) & 0xffff : (c << 1) & 0xffff;
  }
  return c.toString(16).toUpperCase().padStart(4, '0');
}

/** Nội dung chuyển khoản: chữ không dấu, tối đa 25 ký tự (nhiều app cắt phần dư). */
export const transferNote = (s: string) => fold(s).toUpperCase().slice(0, 25).trim();

/** Chuỗi VietQR (chuyển nhanh 24/7 tới tài khoản), có số tiền (đồng, chuỗi số nguyên) và nội dung. */
export function vietQrPayload(o: { bin: string; accountNo: string; amount: string; note?: string }): string {
  // QA 14/12 vòng 6 (lỗi 1): số tài khoản lưu được cả dấu chấm, gạch ("0071-000-123456"): bỏ đi, không thì app ngân hàng báo
  // "tài khoản không tồn tại" (khách tưởng mã sai, chuyển tay → dễ nhầm số).
  const acc = o.accountNo.replace(/[\s.-]+/g, '');
  const merchant = tlv('00', 'A000000727') + tlv('01', tlv('00', o.bin) + tlv('01', acc)) + tlv('02', 'QRIBFTTA');
  const amount = o.amount.replace(/\D/g, '').replace(/^0+(?=\d)/, '');
  const note = o.note ? transferNote(o.note) : '';
  const body =
    tlv('00', '01') +
    tlv('01', amount && amount !== '0' ? '12' : '11') +
    tlv('38', merchant) +
    tlv('53', '704') +
    (amount && amount !== '0' ? tlv('54', amount) : '') +
    tlv('58', 'VN') +
    (note ? tlv('62', tlv('08', note)) : '') +
    '6304';
  return body + crc16(body);
}

/** Tài khoản ngân hàng nhận tiền (W51 vòng 7: chuyển từ Payments.tsx để VietQr không vòng import). */
export interface BankAccount {
  id: string;
  bankName: string;
  accountNo: string;
  accountName: string;
  isDefault: boolean;
}
