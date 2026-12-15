/** Kiểm tra QA 14/12/2026 vòng 5: hủy đơn quầy, sửa giá hàng loạt, phiếu đặt phụ tùng — dữ liệu giả. */
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Decimal } from '@vin/shared';
import { freshDb, TEST_DB_URL } from '../../../test-kit/db.js';
import { PostingEngine } from '../../ledger/index.js';
import { hashPassword } from '../../platform/index.js';


describe.skipIf(!TEST_DB_URL)('QA 14/12 vòng 5: hủy đơn quầy, giá hàng loạt, phiếu đặt', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let base: string;
  let env: Awaited<ReturnType<typeof freshDb>>;
  const tokens: Record<string, string> = {};
  const ids: Record<string, string> = {};
  let wh = '';

  beforeAll(async () => {
    env = await freshDb();
    pool = env.pool;
    process.env.DATABASE_URL = TEST_DB_URL;
    process.env.AUTH_SECRET = 's'.repeat(40);
    const h = await hashPassword('matkhau-gia-1');
    for (const user of ['chu5', 'chu5b']) {
      const u = await pool.query(`insert into users (username, full_name, password_hash, must_change_password) values ($1, $1, $2, false) returning id`, [user, h]);
      ids[user] = u.rows[0].id;
      await pool.query(`insert into user_branch_roles select $1, $2, id from roles where code = 'owner'`, [u.rows[0].id, env.hb.branchId]);
    }
    wh = (await pool.query(`select id from warehouses where branch_id = $1 and kind = 'main'`, [env.hb.branchId])).rows[0].id;
    const company = (await pool.query(`select company_id from branches where id = $1`, [env.hb.branchId])).rows[0].company_id;
    for (const code of ['PT-Q5A', 'PT-Q5B']) {
      const it = await pool.query(`insert into items (company_id, kind, product_code, name, tracking, source) values ($1, 'part', $2, $2, 'qty', 'manual') returning id`, [company, code]);
      await pool.query(`insert into item_prices (item_id, kind, price, effective_from, source) values ($1, 'retail', 100000, now() - interval '1 day', 'manual')`, [it.rows[0].id]);
    }
    await new PostingEngine(env.db).post({
      id: randomUUID(),
      docType: 'OB',
      branchId: env.hb.branchId,
      createdBy: null,
      money: [],
      stock: [{ warehouseId: wh, itemKind: 'part', productCode: 'PT-Q5A', qty: new Decimal(20), value: new Decimal(1_000_000) }],
    });
    const { AppModule } = await import('../../../app.module.js');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost') + '/api/v1';
    for (const n of Object.keys(ids)) {
      const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: n, password: 'matkhau-gia-1' }) });
      tokens[n] = ((await r.json()) as { token: string }).token;
    }
    for (const n of Object.keys(ids)) await call(n, 'POST', '/cash/shifts', { openingCash: '1000000' }, randomUUID());
  });
  afterAll(async () => {
    await app?.close();
    await pool?.end();
  });

  const call = async (user: string, method: string, path: string, body?: unknown, key?: string, branch = env.hb.branchId) => {
    const r = await fetch(`${base}${path}`, {
      method,
      headers: { authorization: `Bearer ${tokens[user]}`, 'x-branch-id': branch, ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(key ? { 'idempotency-key': key } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, body: (await r.json().catch(() => null)) as any };
  };

  it('lỗi 7: hủy đơn quầy — người khác cùng lý do, hay khóa của chứng từ khác, không được báo "đã hủy"', async () => {
    const sale = await call('chu5', 'POST', '/pos/sales', { warehouseId: wh, lines: [{ productCode: 'PT-Q5A', qty: '1' }], payments: [{ method: 'cash', amount: '100000' }] }, randomUUID());
    expect(sale.status).toBe(201);
    const id = sale.body.sale.id;
    const k = randomUUID();
    const c1 = await call('chu5', 'POST', `/pos/sales/${id}/cancel`, { reason: 'khách đổi ý' }, k);
    expect(c1.status).toBe(201);
    // Chính người đó bấm lại: trả kết quả cũ.
    expect((await call('chu5', 'POST', `/pos/sales/${id}/cancel`, { reason: 'khách đổi ý' }, k)).body.duplicate).toBe(true);
    // Người khác, cùng lý do, khóa mới: không được báo "đã hủy, đã hoàn tiền" như do mình làm.
    const other = await call('chu5b', 'POST', `/pos/sales/${id}/cancel`, { reason: 'khách đổi ý' }, randomUUID());
    expect(other.body.code).toBe('SALE_CANCELLED');
    // Khóa của chứng từ khác (đơn bán) → 409.
    const foreign = await call('chu5', 'POST', `/pos/sales/${id}/cancel`, { reason: 'x' }, sale.body.sale.docId ?? (await pool.query(`select doc_id from retail_sales where id = $1`, [id])).rows[0].doc_id);
    expect([foreign.status, foreign.body.code]).toEqual([409, 'IDEMPOTENCY_CONFLICT']);
  });

  it('lỗi 2: sửa giá hàng loạt — bấm lại cùng khóa mà đổi "chỉ chi nhánh này" / giá → 409', async () => {
    const k = randomUUID();
    const body = { branchOnly: true, lines: [{ productCode: 'PT-Q5A', price: '120000' }] };
    expect((await call('chu5', 'POST', '/catalog/items/prices/bulk', body, k)).status).toBe(201);
    expect((await call('chu5', 'POST', '/catalog/items/prices/bulk', body, k)).body.duplicate).toBe(true);
    const wide = await call('chu5', 'POST', '/catalog/items/prices/bulk', { ...body, branchOnly: false }, k);
    expect([wide.status, wide.body.code]).toEqual([409, 'IDEMPOTENCY_CONFLICT']);
    const price = await call('chu5', 'POST', '/catalog/items/prices/bulk', { ...body, lines: [{ productCode: 'PT-Q5A', price: '130000' }] }, k);
    expect([price.status, price.body.code]).toEqual([409, 'IDEMPOTENCY_CONFLICT']);
  });

  it('lỗi 5: phiếu đặt phụ tùng — bấm lại cùng khóa mà sửa số lượng → 409', async () => {
    const k = randomUUID();
    const body = { desiredDate: '2026-12-20', lines: [{ productCode: 'PT-Q5A', qty: 2 }, { productCode: 'PT-Q5B', qty: 1 }] };
    expect((await call('chu5', 'POST', '/purchasing/orders', body, k)).status).toBe(201);
    expect((await call('chu5', 'POST', '/purchasing/orders', body, k)).body.duplicate).toBe(true);
    const changed = await call('chu5', 'POST', '/purchasing/orders', { ...body, lines: [{ productCode: 'PT-Q5A', qty: 5 }, { productCode: 'PT-Q5B', qty: 1 }] }, k);
    expect([changed.status, changed.body.code]).toEqual([409, 'IDEMPOTENCY_CONFLICT']);
  });
});
