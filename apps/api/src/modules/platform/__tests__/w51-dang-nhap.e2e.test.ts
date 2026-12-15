/**
 * W51 (tiêu chí 1.2–1.5): đăng nhập nhanh bằng PIN trên máy đã ghi nhớ, xác thực 2 bước cho quản lý, token ngắn hạn + làm mới,
 * phiên tự hết khi bỏ không dùng. Dữ liệu giả.
 */
import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { freshDb, TEST_DB_URL } from '../../../test-kit/db.js';
import { hashPassword } from '../index.js';
import { stepOf, totpAt, verifyTotp, base32Decode, base32Encode, sealSecret, openSecret } from '../services/totp.js';
import { signMfaTicket, signToken, verifyToken, TOKEN_TTL_SECONDS } from '../services/token.js';

describe('TOTP (RFC 6238)', () => {
  it('khớp vector chuẩn RFC 6238 (SHA1, 8 số → 6 số cuối)', () => {
    const secret = base32Encode(Buffer.from('12345678901234567890'));
    // RFC 6238: T = 59 giây → 94287082; 6 số cuối = 287082.
    expect(totpAt(secret, stepOf(59_000))).toBe('287082');
    expect(totpAt(secret, stepOf(1111111109_000))).toBe('081804');
    expect(base32Decode(secret).toString()).toBe('12345678901234567890');
  });
  it('lệch một bước được, mã đã dùng không dùng lại', () => {
    const secret = base32Encode(Buffer.from('abcdefghijabcdefghij'));
    const now = 1_700_000_000_000;
    const code = totpAt(secret, stepOf(now) - 1);
    expect(verifyTotp(secret, code, now)).toBe(stepOf(now) - 1);
    expect(verifyTotp(secret, code, now, stepOf(now) - 1)).toBeNull();
    expect(verifyTotp(secret, totpAt(secret, stepOf(now) - 3), now)).toBeNull();
  });
  it('khóa lưu mã hóa, sai khóa máy chủ không mở được', () => {
    const sealed = sealSecret('ABCDEF', 'k'.repeat(40));
    expect(sealed).not.toContain('ABCDEF');
    expect(openSecret(sealed, 'k'.repeat(40))).toBe('ABCDEF');
    expect(() => openSecret(sealed, 'z'.repeat(40))).toThrow();
  });
  it('token đăng nhập sống 15 phút; vé 2 bước không dùng làm token được', () => {
    expect(TOKEN_TTL_SECONDS).toBe(900);
    const t = signToken({ sub: 'u', usr: 'u', pv: 'p' }, 's'.repeat(40), 0);
    expect(verifyToken(t, 's'.repeat(40), 14 * 60_000)).not.toBeNull();
    expect(verifyToken(t, 's'.repeat(40), 16 * 60_000)).toBeNull();
    expect(verifyToken(signMfaTicket({ sub: 'u', pv: 'p' }, 's'.repeat(40)), 's'.repeat(40))).toBeNull();
  });
});

describe.skipIf(!TEST_DB_URL)('W51: PIN, 2 bước, làm mới phiên', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let base: string;
  let env: Awaited<ReturnType<typeof freshDb>>;

  beforeAll(async () => {
    env = await freshDb();
    process.env.REQUIRE_2FA = '1';
    pool = env.pool;
    process.env.DATABASE_URL = TEST_DB_URL;
    process.env.AUTH_SECRET = 's'.repeat(40);
    const h = await hashPassword('matkhau-gia-1');
    for (const [user, role] of [
      ['thungan51', 'cashier'],
      ['quanly51', 'manager'],
    ] as const) {
      const u = await pool.query(`insert into users (username, full_name, password_hash, must_change_password) values ($1, $1, $2, false) returning id`, [user, h]);
      await pool.query(`insert into user_branch_roles select $1, $2, id from roles where code = $3`, [u.rows[0].id, env.hb.branchId, role]);
    }
    const { AppModule } = await import('../../../app.module.js');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost') + '/api/v1';
  });
  afterAll(async () => {
    process.env.REQUIRE_2FA = '0';
    await app?.close();
    await pool?.end();
  });

  const post = async (path: string, body?: unknown, token?: string, cookie?: string) => {
    const r = await fetch(`${base}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...(cookie ? { cookie } : {}), 'x-branch-id': env.hb.branchId },
      body: JSON.stringify(body ?? {}),
    });
    return { status: r.status, body: (await r.json().catch(() => null)) as any, cookie: r.headers.get('set-cookie') };
  };
  const get = async (path: string, token: string) => {
    const r = await fetch(`${base}${path}`, { headers: { authorization: `Bearer ${token}`, 'x-branch-id': env.hb.branchId } });
    return { status: r.status, body: (await r.json().catch(() => null)) as any };
  };
  const rtOf = (setCookie: string | null) => /vin_rt=([^;]+)/.exec(setCookie ?? '')?.[1] ?? '';

  it('đăng nhập: mã làm mới chỉ nằm trong cookie HttpOnly, SameSite=Strict; làm mới đổi mã, mã cũ hết dùng', async () => {
    const r = await post('/auth/login', { username: 'thungan51', password: 'matkhau-gia-1' });
    expect(r.status).toBe(201);
    expect(r.body.refresh).toBeUndefined();
    expect(r.cookie).toMatch(/vin_rt=.+HttpOnly/i);
    expect(r.cookie).toMatch(/SameSite=Strict/i);
    expect(r.cookie).toMatch(/Path=\/api\/v1\/auth/);
    const rt = rtOf(r.cookie);
    const a = await post('/auth/refresh', undefined, undefined, `vin_rt=${rt}`);
    expect(a.status).toBe(201);
    expect(typeof a.body.token).toBe('string');
    expect((await get('/auth/me', a.body.token)).status).toBe(200);
    const again = await post('/auth/refresh', undefined, undefined, `vin_rt=${rt}`);
    expect([again.status, again.body.code]).toEqual([401, 'SESSION_EXPIRED']);
    expect((await post('/auth/refresh')).status).toBe(401);
  });

  it('bỏ không dùng quá thời gian: token và làm mới đều bị từ chối', async () => {
    const r = await post('/auth/login', { username: 'thungan51', password: 'matkhau-gia-1' });
    await pool.query(`update user_sessions set last_seen_at = now() - interval '3 hours' where refresh_hash is not null and revoked_at is null`);
    expect((await get('/auth/me', r.body.token)).body.code).toBe('SESSION_EXPIRED');
    expect((await post('/auth/refresh', undefined, undefined, `vin_rt=${rtOf(r.cookie)}`)).status).toBe(401);
  });

  it('PIN: ghi nhớ máy sau mật khẩu; đăng nhập bằng PIN; sai 5 lần → máy bỏ ghi nhớ, phải dùng mật khẩu', async () => {
    const login = await post('/auth/login', { username: 'thungan51', password: 'matkhau-gia-1' });
    expect((await post('/auth/devices', { pin: '1111' }, login.body.token)).body.code).toBe('PIN_WEAK');
    const dev = await post('/auth/devices', { pin: '2580' }, login.body.token);
    expect(dev.status).toBe(201);
    const { deviceId, deviceSecret } = dev.body;
    const ok = await post('/auth/pin-login', { deviceId, deviceSecret, pin: '2580' });
    expect(ok.status).toBe(201);
    expect((await get('/auth/me', ok.body.token)).body.user.username).toBe('thungan51');
    // Khóa thiết bị sai: không đăng nhập được dù đúng PIN.
    expect((await post('/auth/pin-login', { deviceId, deviceSecret: 'x'.repeat(43), pin: '2580' })).body.code).toBe('DEVICE_NOT_TRUSTED');
    // Phiên mở bằng PIN không đặt PIN mới được (cần mật khẩu đầy đủ).
    expect((await post('/auth/devices', { pin: '3691' }, ok.body.token)).body.code).toBe('PIN_NEEDS_PASSWORD');
    for (let i = 1; i <= 4; i++) expect((await post('/auth/pin-login', { deviceId, deviceSecret, pin: '0000' })).body.code).toBe('PIN_WRONG');
    expect((await post('/auth/pin-login', { deviceId, deviceSecret, pin: '0000' })).body.code).toBe('PIN_LOCKED');
    // Đúng PIN cũng không vào nữa; phiên PIN đang mở bị đăng xuất.
    expect((await post('/auth/pin-login', { deviceId, deviceSecret, pin: '2580' })).body.code).toBe('DEVICE_NOT_TRUSTED');
    expect((await get('/auth/me', ok.body.token)).status).toBe(401);
  });

  it('PIN hết hiệu lực khi đổi mật khẩu', async () => {
    const login = await post('/auth/login', { username: 'thungan51', password: 'matkhau-gia-1' });
    const dev = (await post('/auth/devices', { pin: '2468' }, login.body.token)).body;
    expect((await post('/auth/change-password', { oldPassword: 'matkhau-gia-1', newPassword: 'matkhau-gia-2' }, login.body.token)).status).toBe(201);
    expect((await post('/auth/pin-login', { ...dev, pin: '2468' })).body.code).toBe('DEVICE_NOT_TRUSTED');
  });

  it('quản lý: chưa bật 2 bước thì chỉ được bật 2 bước; bật xong đăng nhập phải nhập mã 6 số', async () => {
    const r = await post('/auth/login', { username: 'quanly51', password: 'matkhau-gia-1' });
    expect(r.body.mustSetupTotp).toBe(true);
    const t = r.body.token;
    expect((await get('/cash/shifts/mine', t)).body.code).toBe('TOTP_SETUP_REQUIRED');
    const me = await get('/auth/me', t);
    expect(me.body.mustSetupTotp).toBe(true);
    const setup = await post('/auth/totp/setup', undefined, t);
    expect(setup.body.otpauth).toMatch(/^otpauth:\/\/totp\//);
    const stored = (await pool.query(`select totp_secret from users where username = 'quanly51'`)).rows[0].totp_secret;
    expect(stored).not.toContain(setup.body.secret);
    expect((await post('/auth/totp/enable', { code: '000000' }, t)).body.code).toBe('TOTP_WRONG');
    const code = totpAt(setup.body.secret, stepOf(Date.now()));
    expect((await post('/auth/totp/enable', { code }, t)).status).toBe(201);
    expect((await get('/auth/me', t)).body.totpEnabled).toBe(true);

    const step1 = await post('/auth/login', { username: 'quanly51', password: 'matkhau-gia-1' });
    expect(step1.body.mfaRequired).toBe(true);
    expect(step1.body.token).toBeUndefined();
    expect(step1.cookie).toBeNull();
    // Mã vừa dùng để bật không dùng lại được.
    expect((await post('/auth/login/totp', { ticket: step1.body.ticket, code })).body.code).toBe('TOTP_WRONG');
    const next = totpAt(setup.body.secret, stepOf(Date.now()) + 1);
    const step2 = await post('/auth/login/totp', { ticket: step1.body.ticket, code: next });
    expect(step2.status).toBe(201);
    expect(step2.body.mustSetupTotp).toBe(false);
    expect((await get('/auth/me', step2.body.token)).status).toBe(200);
    // Vé tạm không phải token đăng nhập.
    expect((await get('/auth/me', step1.body.ticket)).status).toBe(401);
  });

  it('thu ngân không bắt buộc 2 bước', async () => {
    const r = await post('/auth/login', { username: 'thungan51', password: 'matkhau-gia-2' });
    expect(r.body.mustSetupTotp).toBe(false);
  });
});
