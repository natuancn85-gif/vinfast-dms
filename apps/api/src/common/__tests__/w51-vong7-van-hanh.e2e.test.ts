/**
 * W51 vòng 7: cấu hình sai thì không chạy (1.29), tắt êm (6.9), sống / sẵn sàng tách riêng (6.10), cảnh báo theo chỉ số (6.11).
 */
import 'reflect-metadata';
import { spawnSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Controller, Get, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { freshDb, TEST_DB_URL } from '../../test-kit/db.js';
import { productionConfigProblems } from '../config-check.js';
import { recordSample, resetSamplesForTest, thresholdProblems, thresholdsFromEnv, windowStats } from '../observability.js';
import { Public } from '../can.decorator.js';
import { DB } from '../../db.provider.js';

const API_DIR = join(import.meta.dirname, '../../..');
// Khóa mạnh sinh lúc chạy (không ghi khóa trong mã: máy quét lộ bí mật coi là khóa thật).
const GOOD = {
  NODE_ENV: 'production',
  AUTH_SECRET: randomBytes(24).toString('hex'),
  DATA_KEY: randomBytes(24).toString('hex'),
  DATABASE_URL: 'postgres://vin:Xk7-pq9Rz2Lm4Tw8@postgres:5432/vin_dms',
};

describe('1.29: máy chủ thật không chạy khi cấu hình thiếu / yếu', () => {
  it('máy thử (không production) thì không kiểm', () => {
    expect(productionConfigProblems({ NODE_ENV: 'development' })).toEqual([]);
  });

  it('đủ khóa mạnh thì chạy được', () => {
    expect(productionConfigProblems(GOOD)).toEqual([]);
  });

  it.each([
    ['AUTH_SECRET thiếu', { AUTH_SECRET: undefined }, 'AUTH_SECRET thiếu'],
    ['AUTH_SECRET lặp một ký tự', { AUTH_SECRET: 's'.repeat(40) }, 'AUTH_SECRET quá dễ đoán'],
    ['DATA_KEY thiếu', { DATA_KEY: undefined }, 'DATA_KEY chưa đặt'],
    ['DATA_KEY ngắn', { DATA_KEY: 'abc123' }, 'DATA_KEY ngắn'],
    ['mật khẩu CSDL mặc định', { DATABASE_URL: 'postgres://vin:vin@localhost:5432/vin' }, 'Mật khẩu CSDL'],
    ['mật khẩu CSDL dễ đoán', { DATABASE_URL: 'postgres://vin:passwordpassword@db:5432/vin' }, 'Mật khẩu CSDL'],
    ['DATABASE_URL thiếu', { DATABASE_URL: undefined }, 'DATABASE_URL chưa đặt'],
    ['tắt mã 2 bước', { REQUIRE_2FA: '0' }, 'REQUIRE_2FA=0'],
  ])('%s → báo lỗi tiếng Việt', (_name, patch, want) => {
    const out = productionConfigProblems({ ...GOOD, ...patch });
    expect(out.some((m) => m.includes(want))).toBe(true);
  });

  it('chạy main.ts với cấu hình yếu: thoát mã 1, in lý do, không mở cổng', () => {
    const r = spawnSync(join(API_DIR, 'node_modules/.bin/tsx'), ['src/main.ts'], {
      cwd: API_DIR,
      env: { ...process.env, ...GOOD, AUTH_SECRET: 'ngan', PORT: '0' },
      encoding: 'utf8',
      timeout: 60_000,
    });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('Không khởi động máy chủ');
    expect(r.stderr).toContain('AUTH_SECRET');
    expect(r.stdout).not.toContain('API chạy ở cổng');
  });
});

describe('6.11: cảnh báo theo tỉ lệ lỗi và p95', () => {
  it('đủ mẫu, vượt ngưỡng thì có câu báo; ít mẫu thì im', () => {
    resetSamplesForTest();
    const now = Date.now();
    for (let i = 0; i < 100; i++) recordSample(i < 10 ? 500 : 200, i < 96 ? 40 : 3000, now - 1000);
    recordSample(500, 10, now - 10 * 60_000); // ngoài cửa sổ 5 phút
    const w = windowStats(5, now);
    expect(w).toMatchObject({ count: 100, errors: 10, errorRate: 0.1, p95Ms: 40 });
    const t = thresholdsFromEnv({ ALERT_MAX_P95_MS: '30' });
    const out = thresholdProblems(w, t);
    expect(out).toHaveLength(2);
    expect(out[0]).toContain('Lỗi máy chủ 10.0%');
    expect(out[1]).toContain('chậm');
    expect(thresholdProblems({ ...w, count: 5 }, t)).toEqual([]);
    expect(thresholdProblems(w, thresholdsFromEnv({}))).toHaveLength(1);
    resetSamplesForTest();
  });

  it('theo-doi.sh gửi câu báo vượt ngưỡng tới ALERT_URL', async () => {
    const got: string[] = [];
    const srv: Server = createServer((req, res) => {
      if (req.url === '/ready') return res.end('{"ok":true}');
      if (req.url === '/stats') return res.end(JSON.stringify({ ok: false, problems: ['Lỗi máy chủ 12.0% yêu cầu trong 5 phút (12/100, ngưỡng 5.0%).', 'Phần mềm chậm: p95 3000 ms'] }));
      let b = '';
      req.on('data', (c) => (b += c));
      req.on('end', () => (got.push(b), res.end('ok')));
    });
    await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok));
    const port = (srv.address() as { port: number }).port;
    const dir = mkdtempSync(join(tmpdir(), 'theo-doi-'));
    mkdirSync(join(dir, 'ngay'));
    writeFileSync(join(dir, 'ngay', 'a.dump'), 'x');
    const code = await new Promise<number | null>((ok) => {
      const p = spawn('bash', [join(API_DIR, '../../deploy/scripts/theo-doi.sh')], {
        env: { PATH: process.env.PATH, HEALTH_URL: `http://127.0.0.1:${port}/ready`, STATS_URL: `http://127.0.0.1:${port}/stats`, ALERT_URL: `http://127.0.0.1:${port}/alert`, BACKUP_DIR: dir, DISK_MIN_GB: '0', STATE_DIR: dir },
      });
      p.on('exit', ok);
    });
    srv.close();
    expect(code).toBe(1);
    expect(got.join('\n')).toContain('Lỗi máy chủ 12.0%');
    expect(got.join('\n')).toContain('Phần mềm chậm');
  });
});

/** Đường dẫn chậm chỉ có trong test (gắn bộ trang trí bằng tay: bộ dịch test không đọc cú pháp @). */
class SlowController {
  async slow() {
    await new Promise((r) => setTimeout(r, 600));
    return { done: true };
  }
}
{
  const d = Object.getOwnPropertyDescriptor(SlowController.prototype, 'slow')!;
  Public()(SlowController.prototype, 'slow', d);
  Get()(SlowController.prototype, 'slow', d);
  Controller('thu-cham')(SlowController);
}

describe.skipIf(!TEST_DB_URL)('6.9, 6.10: sống / sẵn sàng, tắt êm', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let base: string;

  beforeAll(async () => {
    const env = await freshDb();
    pool = env.pool;
    process.env.DATABASE_URL = TEST_DB_URL;
    process.env.AUTH_SECRET = 'k'.repeat(40);
    const { AppModule } = await import('../../app.module.js');
    const mod = await Test.createTestingModule({ imports: [AppModule], controllers: [SlowController] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost') + '/api/v1';
  });
  afterAll(async () => {
    await pool.query('drop schema if exists drizzle cascade');
    await pool?.end();
  });

  it('/health/live trả lời không cần CSDL; /health/ready kiểm CSDL', async () => {
    expect(await (await fetch(`${base}/health/live`)).json()).toMatchObject({ ok: true });
    const r = await fetch(`${base}/health/ready`);
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ ok: true });
  });

  it('/health/ready báo 503 khi CSDL thiếu migration', async () => {
    await pool.query(`create schema if not exists drizzle; create table if not exists drizzle.__drizzle_migrations (id serial primary key, hash text not null, created_at bigint)`);
    await pool.query(`insert into drizzle.__drizzle_migrations (hash, created_at) values ('x', 0)`);
    const r = await fetch(`${base}/health/ready`);
    expect(r.status).toBe(503);
    expect(await r.json()).toMatchObject({ code: 'MIGRATIONS_PENDING' });
    await pool.query('drop schema drizzle cascade');
  });

  it('/health/stats chỉ từ chính máy chủ, trả tỉ lệ lỗi và p95', async () => {
    const r = await fetch(`${base}/health/stats`);
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ minutes: 5, problems: [] });
  });

  it('tắt: yêu cầu đang chạy vẫn xong, sau đó không nhận yêu cầu mới, CSDL đóng', async () => {
    const client = (app.get(DB) as unknown as { $client: pg.Pool }).$client;
    const pending = fetch(`${base}/thu-cham`).then(async (r) => ({ status: r.status, body: await r.json() }));
    await new Promise((r) => setTimeout(r, 150));
    const closing = app.close();
    const res = await pending;
    await closing;
    expect(res).toEqual({ status: 200, body: { done: true } });
    await expect(fetch(`${base}/health/live`)).rejects.toThrow();
    expect((client as pg.Pool & { ending: boolean }).ending).toBe(true);
  });
});
