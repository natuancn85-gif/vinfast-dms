/** W51 vòng 4 (tiêu chí 1.19, 1.21, 1.27): giới hạn tần suất mọi API, header bảo mật từ API, mật khẩu theo NIST. Dữ liệu giả. */
import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { freshDb, TEST_DB_URL } from '../../../test-kit/db.js';
import { resetRateLimit } from '../../../common/rate-limit.js';
import { passwordProblem } from '../services/password.js';

describe('passwordProblem', () => {
  it('đủ 10 ký tự, chặn mật khẩu phổ biến, chuỗi số, chứa tên đăng nhập', () => {
    expect(passwordProblem('ngan-qua')).toMatch(/10 ký tự/);
    expect(passwordProblem('1234567890')).toMatch(/phổ biến/);
    expect(passwordProblem('Mật-Khẩu-123')).toMatch(/phổ biến/);
    expect(passwordProblem('VinFast@2026')).toMatch(/phổ biến/);
    expect(passwordProblem('aaaaaaaaaaaa')).toMatch(/phổ biến/);
    expect(passwordProblem('thungan.hoabinh7', 'thungan')).toMatch(/tên đăng nhập/);
    expect(passwordProblem('xe dien chay em ru', 'thungan')).toBeNull();
  });
});

describe.skipIf(!TEST_DB_URL)('W51 vòng 4: giới hạn tần suất, header bảo mật', () => {
  let app: INestApplication;
  let base: string;
  let env: Awaited<ReturnType<typeof freshDb>>;
  beforeAll(async () => {
    env = await freshDb();
    process.env.DATABASE_URL = TEST_DB_URL;
    process.env.AUTH_SECRET = 's'.repeat(40);
    const { AppModule } = await import('../../../app.module.js');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost') + '/api/v1';
  });
  afterAll(async () => {
    process.env.RATE_LIMIT_PER_MIN = '1000000';
    await app?.close();
    await env?.pool.end();
  });

  it('API tự gửi header bảo mật (không cần Caddy), không mở CORS cho trang khác', async () => {
    const r = await fetch(`${base}/auth/me`, { headers: { origin: 'https://trang-la.example' } });
    expect(r.headers.get('x-content-type-options')).toBe('nosniff');
    expect(r.headers.get('x-frame-options')).toBe('DENY');
    expect(r.headers.get('cache-control')).toBe('no-store');
    expect(r.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    expect(r.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('quá ngưỡng một phút: 429 câu tiếng Việt + Retry-After; /health không tính', async () => {
    resetRateLimit();
    process.env.RATE_LIMIT_PER_MIN = '5';
    const codes: number[] = [];
    for (let i = 0; i < 6; i++) codes.push((await fetch(`${base}/auth/me`)).status);
    expect(codes.slice(0, 5).every((c) => c === 401)).toBe(true);
    const over = await fetch(`${base}/auth/me`);
    expect(over.status).toBe(429);
    expect(over.headers.get('retry-after')).toMatch(/^\d+$/);
    expect(((await over.json()) as { message: string }).message).toMatch(/quá nhiều yêu cầu/);
    expect((await fetch(`${base}/health`)).status).toBe(200);
    process.env.RATE_LIMIT_PER_MIN = '1000000';
    resetRateLimit();
  });
});
