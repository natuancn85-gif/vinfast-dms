import { expect, it } from 'vitest';
import { hashPassword, verifyPassword } from '../services/password.js';
import { signToken, verifyToken } from '../services/token.js';

const SECRET = 'x'.repeat(40);

it('mật khẩu: băm và kiểm', async () => {
  const h = await hashPassword('mật-khẩu-giả-123');
  expect(h.startsWith('scrypt$')).toBe(true);
  expect(await verifyPassword('mật-khẩu-giả-123', h)).toBe(true);
  expect(await verifyPassword('sai', h)).toBe(false);
});

it('token: ký, kiểm, hết hạn, bị sửa', () => {
  const t = signToken({ sub: 'u1', usr: 'a', pv: 'x' }, SECRET, 0);
  expect(verifyToken(t, SECRET, 1000)?.sub).toBe('u1');
  expect(verifyToken(t, SECRET, 13 * 3600 * 1000)).toBeNull();
  expect(verifyToken(t, 'y'.repeat(40), 1000)).toBeNull();
  const [body, sig] = t.split('.');
  const forged = Buffer.from(JSON.stringify({ sub: 'admin', usr: 'a', exp: 9e9 })).toString('base64url');
  expect(verifyToken(`${forged}.${sig}`, SECRET, 1000)).toBeNull();
  expect(body).toBeTruthy();
});
