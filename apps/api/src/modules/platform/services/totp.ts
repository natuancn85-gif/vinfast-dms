/**
 * W51 (tiêu chí 1.5): mã 6 số đổi mỗi 30 giây (TOTP, RFC 6238, HMAC-SHA1) — dùng app Google Authenticator, Microsoft Authenticator…
 * Khóa bí mật lưu đã mã hóa AES-256-GCM (khóa suy từ AUTH_SECRET): lộ bản sao CSDL không lộ khóa.
 */
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from 'node:crypto';

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export const TOTP_STEP_SECONDS = 30;

export function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const b of buf) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(s: string): Buffer {
  const clean = s.toUpperCase().replace(/[\s=-]/g, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const c of clean) {
    const i = B32.indexOf(c);
    if (i < 0) throw new Error('Khóa base32 không hợp lệ');
    value = (value << 5) | i;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export const newTotpSecret = () => base32Encode(randomBytes(20));

/** Mã 6 số của bước thời gian `step`. */
export function totpAt(secret: string, step: number): string {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(step));
  const h = createHmac('sha1', base32Decode(secret)).update(msg).digest();
  const off = h[h.length - 1]! & 0xf;
  const n = ((h[off]! & 0x7f) << 24) | (h[off + 1]! << 16) | (h[off + 2]! << 8) | h[off + 3]!;
  return String(n % 1_000_000).padStart(6, '0');
}

export const stepOf = (ms: number) => Math.floor(ms / 1000 / TOTP_STEP_SECONDS);

/**
 * Kiểm mã: chấp nhận lệch một bước (đồng hồ điện thoại nhanh / chậm 30 giây). Trả về bước khớp (để chặn dùng lại), hoặc null.
 * `lastStep`: bước đã dùng gần nhất — mã cùng bước hoặc cũ hơn bị từ chối.
 */
export function verifyTotp(secret: string, code: string, now = Date.now(), lastStep?: number | null): number | null {
  const c = code.replace(/\s/g, '');
  if (!/^\d{6}$/.test(c)) return null;
  const cur = stepOf(now);
  for (const s of [cur, cur - 1, cur + 1]) {
    if (lastStep != null && s <= lastStep) continue;
    if (totpAt(secret, s) === c) return s;
  }
  return null;
}

/** Địa chỉ otpauth:// để app Authenticator quét (mã QR). */
export function otpauthUrl(secret: string, account: string, issuer = 'VinDMS') {
  return `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(account)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=${TOTP_STEP_SECONDS}`;
}

const keyOf = (authSecret: string) => createHash('sha256').update(`totp:${authSecret}`).digest();

export function sealSecret(secret: string, authSecret: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', keyOf(authSecret), iv);
  const enc = Buffer.concat([c.update(secret, 'utf8'), c.final()]);
  return `v1.${iv.toString('base64url')}.${enc.toString('base64url')}.${c.getAuthTag().toString('base64url')}`;
}

export function openSecret(sealed: string, authSecret: string): string {
  const [v, iv, enc, tag] = sealed.split('.');
  if (v !== 'v1' || !iv || !enc || !tag) throw new Error('Khóa 2 bước hỏng');
  const d = createDecipheriv('aes-256-gcm', keyOf(authSecret), Buffer.from(iv, 'base64url'));
  d.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([d.update(Buffer.from(enc, 'base64url')), d.final()]).toString('utf8');
}
