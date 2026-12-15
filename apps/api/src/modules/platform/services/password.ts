/** Mật khẩu: scrypt (node:crypto). Lưu `scrypt$N$r$p$salt$hash`. */
import { randomBytes, scrypt as scryptCb, timingSafeEqual, type ScryptOptions } from 'node:crypto';

const scrypt = (pw: string, salt: Buffer, len: number, opt: ScryptOptions) =>
  new Promise<Buffer>((ok, fail) => scryptCb(pw, salt, len, opt, (e, k) => (e ? fail(e) : ok(k))));

/**
 * W51 vòng 7 (tiêu chí 1.32): tham số OWASP (N=2^15, r=8, p=3; ~170 ms mỗi lần, 32 MB). Băm cũ (N=16384, p=1) vẫn đăng nhập được
 * và được băm lại theo tham số này ngay khi đăng nhập đúng (`needsRehash`). Muốn nâng tiếp: đổi ba số dưới, không cần làm gì thêm.
 */
const N = 32768;
const R = 8;
const P = 3;
const MAXMEM = 64 * 1024 * 1024;

/** W51 vòng 4 (tiêu chí 1.21, NIST 800-63B): tối thiểu 10 ký tự cho mật khẩu đặt mới (mật khẩu cũ vẫn đăng nhập được). */
export const MIN_PASSWORD_LENGTH = 10;

/** Mật khẩu hay bị đoán / đã lộ nhiều (so sau khi bỏ dấu, ký tự đặc biệt, chữ hoa). */
const COMMON = new Set(
  [
    '1234567890', '12345678910', '0123456789', '9876543210', '1111111111', '0000000000', '1234512345', '1122334455', 'qwertyuiop',
    'asdfghjkl', 'password', 'password1', 'password123', 'matkhau', 'matkhau123', 'matkhau1234', 'matkhaumoi', 'abc123456', 'abcd123456',
    'admin', 'admin123', 'admin12345', 'administrator', 'iloveyou', 'anhyeuem', 'emyeuanh', 'yeuemmaimai', 'vinfast', 'vinfast123',
    'vinfast2026', 'cuahang', 'cuahang123', 'daily', 'daily123', 'xemaydien', 'xemay', 'quanly', 'quanly123', 'ketoan', 'ketoan123',
    'thungan', 'thungan123', 'nhanvien', 'nhanvien123', 'hanoi123', 'vietnam', 'vietnam123', 'welcome', 'welcome123', 'letmein',
    'zaq12wsx', '1q2w3e4r5t', 'qwerty123', 'aa123456', 'a123456789', '123456789a', '12345678a', 'abc12345', 'hoabinh', 'kimboi',
  ].map((x) => fold(x)),
);
function fold(s: string) {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/[^a-z0-9]/g, '');
}

/** Lý do mật khẩu mới chưa đạt (câu tiếng Việt), hoặc null. */
export function passwordProblem(pw: string, username?: string | null): string | null {
  if (pw.length < MIN_PASSWORD_LENGTH) return `Mật khẩu cần ít nhất ${MIN_PASSWORD_LENGTH} ký tự (nên dùng một câu ngắn dễ nhớ).`;
  const f = fold(pw);
  if (COMMON.has(f) || /^(.)\1+$/.test(f) || '01234567890123456789'.includes(f) || '98765432109876543210'.includes(f))
    return 'Mật khẩu này quá phổ biến, dễ bị đoán: chọn mật khẩu khác.';
  const u = username ? fold(username) : '';
  if (u.length >= 3 && f.includes(u)) return 'Mật khẩu không được chứa tên đăng nhập.';
  return null;
}

export async function hashPassword(pw: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(pw.normalize('NFC'), salt, 32, { N, r: R, p: P, maxmem: MAXMEM });
  return `scrypt$${N}$${R}$${P}$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function verifyPassword(pw: string, stored: string): Promise<boolean> {
  const [alg, n, r, p, salt, hash] = stored.split('$');
  if (alg !== 'scrypt' || !salt || !hash) return false;
  const want = Buffer.from(hash, 'base64');
  const got = await scrypt(pw.normalize('NFC'), Buffer.from(salt, 'base64'), want.length, { N: Number(n), r: Number(r), p: Number(p), maxmem: MAXMEM });
  return got.length === want.length && timingSafeEqual(got, want);
}

/** Băm theo tham số cũ (yếu hơn hiện tại) → nên băm lại khi người dùng vừa gõ đúng mật khẩu. */
export function needsRehash(stored: string): boolean {
  const [alg, n, r, p] = stored.split('$');
  return alg !== 'scrypt' || Number(n) < N || Number(r) !== R || Number(p) < P;
}
