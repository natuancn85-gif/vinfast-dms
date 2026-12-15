/** W45 (tiếp): sửa các lỗi của vòng kiểm tra 9, 10, 11 ngày 13/12/2026 — dữ liệu giả. */
import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { freshDb, TEST_DB_URL } from '../../../test-kit/db.js';
import { hashPassword } from '../../platform/index.js';

describe.skipIf(!TEST_DB_URL)('W45: sửa theo vòng kiểm tra 9, 10, 11', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let base: string;
  let env: Awaited<ReturnType<typeof freshDb>>;
  let itemId: string;
  const tokens: Record<string, string> = {};

  beforeAll(async () => {
    env = await freshDb();
    pool = env.pool;
    process.env.DATABASE_URL = TEST_DB_URL;
    process.env.AUTH_SECRET = 's'.repeat(40);
    const h = await hashPassword('matkhau-gia-1');
    for (const [user, role] of [['quanly', 'manager'], ['kho', 'warehouse'], ['chu', 'owner']] as const) {
      const u = await pool.query(`insert into users (username, full_name, password_hash, must_change_password) values ($1, $1, $2, false) returning id`, [user, h]);
      for (const b of [env.hb.branchId, env.kb.branchId]) await pool.query(`insert into user_branch_roles select $1, $2, id from roles where code = $3`, [u.rows[0].id, b, role]);
    }
    const company = (await pool.query(`select company_id from branches where id = $1`, [env.hb.branchId])).rows[0].company_id;
    itemId = (await pool.query(`insert into items (company_id, kind, product_code, name, tracking, source) values ($1, 'part', 'PT-V9', 'PT-V9', 'qty', 'manual') returning id`, [company])).rows[0].id;
    await pool.query(`insert into suppliers (company_id, name) values ($1, 'NCC giả vòng chín')`, [company]);
    const { AppModule } = await import('../../../app.module.js');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost') + '/api/v1';
    for (const n of ['quanly', 'kho', 'chu']) {
      const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: n, password: 'matkhau-gia-1' }) });
      tokens[n] = ((await r.json()) as { token: string }).token;
    }
  });
  afterAll(async () => {
    await app?.close();
    await pool?.end();
  });

  const call = async (user: string, method: string, path: string, body?: unknown) => {
    const r = await fetch(`${base}${path}`, {
      method,
      headers: { authorization: `Bearer ${tokens[user]}`, 'x-branch-id': env.hb.branchId, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, body: (await r.json().catch(() => null)) as any };
  };

  it('vòng 9 lỗi 2: giá chung mới thấp hơn giá riêng chi nhánh quá 10% thì quản lý không đặt được', async () => {
    expect((await call('chu', 'POST', `/catalog/items/${itemId}/prices`, { price: '500000' })).status).toBe(201);
    expect((await call('chu', 'POST', `/catalog/items/${itemId}/prices`, { price: '1000000', branchOnly: true })).status).toBe(201);
    const low = await call('quanly', 'POST', `/catalog/items/${itemId}/prices`, { price: '520000' });
    expect([low.status, low.body.code]).toEqual([403, 'PRICE_DROP_NEEDS_OWNER']);
    expect((await call('chu', 'POST', `/catalog/items/${itemId}/prices`, { price: '520000' })).status).toBe(201);
  });

  it('vòng 9 lỗi 3: thủ kho không thấy số nợ nhà cung cấp, chủ thấy', async () => {
    const kho = await call('kho', 'GET', '/suppliers');
    expect(kho.status).toBe(200);
    expect(kho.body.length).toBeGreaterThan(0);
    expect(kho.body.every((s: { debt: unknown; totalBought: unknown }) => s.debt === null && s.totalBought === null)).toBe(true);
    const chu = await call('chu', 'GET', '/suppliers');
    expect(chu.body.every((s: { debt: unknown }) => typeof s.debt === 'string')).toBe(true);
  });

  it('vòng 10 lỗi 3: bỏ dấu "không bảo hành" cần quản lý', async () => {
    expect((await call('kho', 'PUT', '/workshop/warranty/items/PT-V9', { excluded: true })).status).toBe(200);
    const off = await call('kho', 'PUT', '/workshop/warranty/items/PT-V9', { excluded: false });
    expect([off.status, off.body.code]).toEqual([403, 'NEEDS_MANAGER']);
    expect((await call('quanly', 'PUT', '/workshop/warranty/items/PT-V9', { excluded: false })).status).toBe(200);
  });

  it('vòng 11 lỗi 4: Tổng quan không nhận kỳ dài hơn 1 năm', async () => {
    const long = await call('chu', 'GET', '/reports/dashboard?from=0001-01-01&to=9999-12-31');
    expect([long.status, long.body.code]).toEqual([400, 'VALIDATION_FAILED']);
    expect((await call('chu', 'GET', '/reports/dashboard?from=2026-12-01&to=2026-12-13')).status).toBe(200);
  });
});
