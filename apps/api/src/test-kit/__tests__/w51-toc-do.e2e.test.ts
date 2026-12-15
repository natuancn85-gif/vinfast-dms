/**
 * W51 vòng 5 (tiêu chí 7.6): ngưỡng tốc độ các thao tác chính, chạy trong CI (bộ test thường).
 * Dữ liệu giả cỡ một đại lý sau vài năm: 20.000 khách, 12.000 mã hàng. Mỗi thao tác gọi 20 lần qua HTTP thật,
 * lấy mức 95% (p95) so với ngưỡng; thêm 50 yêu cầu cùng lúc (nhiều máy bán hàng một lúc). Vượt ngưỡng thì đỏ.
 * Ngưỡng đặt rộng cho máy CI yếu; máy chủ cửa hàng thật nhanh hơn. Đo lại / hạ ngưỡng khi tối ưu.
 */
import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { freshDb, TEST_DB_URL } from '../db.js';
import { hashPassword } from '../../modules/platform/index.js';

const RUNS = 20;
/** Ngưỡng p95 (mili giây) từng thao tác. */
// Đo 15/12/2026 (máy thử): đăng nhập 45, tìm khách 12, danh sách 28, tìm hàng 16, tổng quan 10, cuối ngày 6, thêm khách 7.
const LIMIT_MS = { login: 500, findCustomer: 300, customerList: 500, findItem: 300, dashboard: 500, daily: 500, createCustomer: 300 } as const;

const p95 = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.ceil(xs.length * 0.95) - 1]!;

describe.skipIf(!TEST_DB_URL)('W51 vòng 5: tốc độ thao tác chính có ngưỡng', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let base: string;
  let env: Awaited<ReturnType<typeof freshDb>>;
  let token = '';
  const result: Record<string, number> = {};

  beforeAll(async () => {
    env = await freshDb();
    pool = env.pool;
    process.env.DATABASE_URL = TEST_DB_URL;
    process.env.AUTH_SECRET = 's'.repeat(40);
    const company = (await pool.query(`select company_id from branches where id = $1`, [env.hb.branchId])).rows[0].company_id;
    await pool.query(
      `insert into customers (company_id, name, phone, area) select $1, 'Khách Giả ' || g, '09' || lpad(g::text, 8, '0'), 'Khu ' || (g % 30) from generate_series(1, 20000) g`,
      [company],
    );
    await pool.query(
      `insert into items (company_id, kind, product_code, name, tracking, source) select $1, 'part', 'PT-TD-' || lpad(g::text, 5, '0'), 'Phụ tùng giả số ' || g, 'qty', 'manual' from generate_series(1, 12000) g`,
      [company],
    );
    await pool.query('analyze');
    const h = await hashPassword('matkhau-gia-1');
    const u = await pool.query(`insert into users (username, full_name, password_hash, must_change_password) values ('chutocdo', 'Chủ giả', $1, false) returning id`, [h]);
    await pool.query(`insert into user_branch_roles select $1, $2, id from roles where code = 'owner'`, [u.rows[0].id, env.hb.branchId]);
    const { AppModule } = await import('../../app.module.js');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost') + '/api/v1';
  }, 120_000);
  afterAll(async () => {
    console.log('Tốc độ p95 (ms):', JSON.stringify(result));
    await app?.close();
    await pool?.end();
  });

  const req = async (method: string, path: string, body?: unknown) => {
    const t0 = performance.now();
    const r = await fetch(`${base}${path}`, {
      method,
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), 'x-branch-id': env.hb.branchId, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const j = await r.json().catch(() => null);
    return { ms: performance.now() - t0, status: r.status, body: j as { token?: string } | null };
  };
  const measure = async (name: keyof typeof LIMIT_MS, f: (i: number) => Promise<{ ms: number; status: number }>) => {
    await f(-1); // lượt làm nóng
    const ms: number[] = [];
    for (let i = 0; i < RUNS; i++) {
      const r = await f(i);
      expect(r.status, name).toBeLessThan(300);
      ms.push(r.ms);
    }
    result[name] = Math.round(p95(ms));
    expect(result[name], `${name} p95`).toBeLessThan(LIMIT_MS[name]);
  };

  it('đăng nhập', async () => {
    await measure('login', async () => {
      const r = await req('POST', '/auth/login', { username: 'chutocdo', password: 'matkhau-gia-1' });
      token = r.body?.token ?? token;
      return r;
    });
  });

  it('tìm khách theo SĐT / tên, danh sách khách', async () => {
    await measure('findCustomer', (i) => req('GET', `/customers?q=${i % 2 ? '09000' + String(1000 + i * 37).slice(-3) : 'Giả 1' + i}`));
    await measure('customerList', (i) => req('GET', `/customers/list?text=${encodeURIComponent('Khu ' + (i % 30))}`));
  });

  it('tìm hàng khi bán', async () => {
    await measure('findItem', (i) => req('GET', `/catalog/items?q=PT-TD-${String(100 + i * 311).padStart(5, '0').slice(0, 4)}&limit=20`));
  });

  it('tổng quan, báo cuối ngày', async () => {
    await measure('dashboard', () => req('GET', '/reports/dashboard'));
    await measure('daily', () => req('GET', `/reports/daily?day=${new Date().toISOString().slice(0, 10)}`));
  });

  it('thêm khách', async () => {
    await measure('createCustomer', (i) => req('POST', '/customers', { name: `Khách Mới Giả ${i + 2}`, phone: `08${String(5000000 + i + 2).padStart(8, '0')}` }));
  });

  it('50 yêu cầu cùng lúc (nhiều máy) xong dưới 5 giây, không lỗi', async () => {
    const t0 = performance.now();
    const rs = await Promise.all(Array.from({ length: 50 }, (_, i) => req('GET', i % 2 ? `/customers?q=Giả ${i}` : `/catalog/items?q=PT-TD-0${i}&limit=20`)));
    const total = performance.now() - t0;
    expect(rs.every((r) => r.status === 200)).toBe(true);
    expect(total).toBeLessThan(5000);
  });
});
