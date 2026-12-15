/**
 * W51 vòng 4 (tiêu chí 1.25, Nghị định 13/2023): mã hóa dữ liệu cá nhân nhạy cảm khi lưu (số CCCD của khách, nhà cung cấp cá nhân).
 * AES-256-GCM, IV lấy từ HMAC của chính nội dung (mã hóa "tất định"): cùng số CCCD ra cùng chuỗi mã, nên tìm đúng số, chặn trùng
 * (chỉ mục unique) vẫn chạy; đổi lại không tìm được một phần số. Lộ bản sao CSDL thì không đọc được số CCCD nếu không có khóa.
 * Khóa: biến DATA_KEY (máy chủ thật: bắt buộc, hoặc dùng AUTH_SECRET nếu chưa đặt; KHÔNG được đổi sau khi đã có dữ liệu).
 * Dữ liệu cũ chưa mã hóa vẫn đọc được (không có tiền tố `enc1:`), và được mã hóa lại bằng `encryptLegacyPii` khi máy chủ bật.
 */
import { createCipheriv, createDecipheriv, createHash, createHmac } from 'node:crypto';
import { customType } from 'drizzle-orm/pg-core';

const PREFIX = 'enc1:';

function keys() {
  const raw = process.env.DATA_KEY || (process.env.NODE_ENV === 'production' ? process.env.AUTH_SECRET : '') || 'vin-dms-khoa-thu-khong-dung-that';
  if (process.env.NODE_ENV === 'production' && raw.length < 32) throw new Error('DATA_KEY (hoặc AUTH_SECRET) phải dài ít nhất 32 ký tự');
  return { enc: createHash('sha256').update('pii-enc:' + raw).digest(), mac: createHash('sha256').update('pii-mac:' + raw).digest() };
}

export const isEncrypted = (v: string | null | undefined) => !!v && v.startsWith(PREFIX);

export function encryptPii(plain: string): string {
  if (isEncrypted(plain)) return plain;
  const k = keys();
  const iv = createHmac('sha256', k.mac).update(plain).digest().subarray(0, 12);
  const c = createCipheriv('aes-256-gcm', k.enc, iv);
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return PREFIX + Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64url');
}

export function decryptPii(v: string): string {
  if (!isEncrypted(v)) return v;
  const b = Buffer.from(v.slice(PREFIX.length), 'base64url');
  const d = createDecipheriv('aes-256-gcm', keys().enc, b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
}

/** Cột chữ mã hóa: drizzle tự mã hóa khi ghi / so (eq) và tự giải khi đọc. SQL viết tay phải tự gọi encryptPii / decryptPii. */
export const encryptedText = customType<{ data: string; driverData: string }>({
  dataType: () => 'text',
  toDriver: (v) => encryptPii(v),
  fromDriver: (v) => decryptPii(v),
});
