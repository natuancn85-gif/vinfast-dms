/** W40: các điểm trong bản kiểm toán Gemini vòng 4 (đợt W40) — chạy như người dùng thật qua HTTP. */
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Decimal, vnDay } from '@vin/shared';
import { freshDb, TEST_DB_URL } from '../../../test-kit/db.js';
import { PostingEngine } from '../../ledger/index.js';
import { hashPassword } from '../../platform/index.js';

describe.skipIf(!TEST_DB_URL)('W40: sửa theo kiểm toán Gemini vòng 4', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let base: string;
  let env: Awaited<ReturnType<typeof freshDb>>;
  const tokens: Record<string, string> = {};
  let wh = '';

  beforeAll(async () => {
    env = await freshDb();
    pool = env.pool;
    process.env.DATABASE_URL = TEST_DB_URL;
    process.env.AUTH_SECRET = 's'.repeat(40);
    const h = await hashPassword('matkhau-w40-4');
    for (const [user, role] of [
      ['thungan', 'cashier'],
      ['quanly', 'manager'],
      ['chu', 'owner'],
      ['thukho', 'warehouse'],
    ] as const) {
      const u = await pool.query(`insert into users (username, full_name, password_hash, must_change_password) values ($1, $1, $2, false) returning id`, [user, h]);
      await pool.query(`insert into user_branch_roles select $1, $2, id from roles where code = $3`, [u.rows[0].id, env.hb.branchId, role]);
    }
    wh = (await pool.query(`select id from warehouses where branch_id = $1 and kind = 'main'`, [env.hb.branchId])).rows[0].id;
    const company = (await pool.query(`select company_id from branches where id = $1`, [env.hb.branchId])).rows[0].company_id;
    for (const [code, price] of [
      ['PT-W40-D', '150000'],
      ['PT-W40-E', '80000'],
    ]) {
      const it = await pool.query(`insert into items (company_id, kind, product_code, name, tracking, source, uom) values ($1, 'part', $2, $2, 'qty', 'manual', 'Cái') returning id`, [company, code]);
      await pool.query(`insert into item_prices (item_id, kind, price, effective_from, source) values ($1, 'retail', $2, now() - interval '40 days', 'manual')`, [it.rows[0].id, price]);
    }
    await new PostingEngine(env.db).post({
      id: randomUUID(),
      docType: 'OB',
      branchId: env.hb.branchId,
      createdBy: null,
      money: [],
      stock: [
        { warehouseId: wh, itemKind: 'part', productCode: 'PT-W40-D', qty: new Decimal(10), value: new Decimal(1_000_000) },
        { warehouseId: wh, itemKind: 'part', productCode: 'PT-W40-E', qty: new Decimal(10), value: new Decimal(500_000) },
      ],
    });
    const { AppModule } = await import('../../../app.module.js');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost') + '/api/v1';
    for (const n of ['thungan', 'quanly', 'chu', 'thukho']) {
      const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: n, password: 'matkhau-w40-4' }) });
      tokens[n] = ((await r.json()) as { token: string }).token;
    }
    for (const u of ['thungan', 'quanly']) await call(u, 'POST', '/cash/shifts', { openingCash: '0' }, randomUUID());
  });
  afterAll(async () => {
    await app?.close();
    await pool?.end();
  });

  const call = async (user: string, method: string, path: string, body?: unknown, key?: string) => {
    const r = await fetch(`${base}${path}`, {
      method,
      headers: { authorization: `Bearer ${tokens[user]}`, 'x-branch-id': env.hb.branchId, ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(key ? { 'idempotency-key': key } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, body: (await r.json().catch(() => null)) as any };
  };
  const acct = async (a: string) => (await pool.query(`select coalesce(sum(amount),0)::text s from money_ledger where account = $1`, [a])).rows[0].s as string;

  it('1. Báo cuối ngày: nộp tiền mặt vào ngân hàng không tính là chi tiền mặt / thu chuyển khoản', async () => {
    expect((await call('quanly', 'POST', '/cash/vouchers', { kind: 'other_in', method: 'cash', amount: '700000', note: 'bỏ tiền vào két' }, randomUUID())).status).toBe(201);
    expect((await call('quanly', 'POST', '/cash/vouchers', { kind: 'deposit_bank', amount: '500000', bankRef: 'NOPW40V4A1', note: 'nộp' }, randomUUID())).status).toBe(201);
    const r = await call('chu', 'GET', `/reports/daily?day=${vnDay(new Date())}`);
    expect(r.status).toBe(200);
    expect([r.body.cashIn, r.body.cashOut, r.body.bankIn]).toEqual(['700000', '0', '0']);
  });

  it('2. Web bán hàng: mã đã ngừng kinh doanh không hiện dù còn bật đăng', async () => {
    const company = (await pool.query(`select company_id from branches where id = $1`, [env.hb.branchId])).rows[0].company_id;
    await pool.query(`insert into items (company_id, kind, product_code, name, tracking, source, uom) values ($1, 'vehicle', 'XE-W40-CU', 'Xe cũ W40', 'serial', 'manual', 'Chiếc')`, [company]);
    expect((await call('chu', 'PUT', '/shop/listings', { productCode: 'XE-W40-CU', title: 'Xe cũ W40', published: true })).status).toBe(200);
    const seen = async () => ((await (await fetch(`${base}/shop/vehicles?branchId=${env.hb.branchId}`)).json()) as { productCode: string }[]).map((x) => x.productCode);
    expect(await seen()).toContain('XE-W40-CU');
    await pool.query(`update items set active = false where product_code = 'XE-W40-CU'`);
    expect(await seen()).not.toContain('XE-W40-CU');
  });
});
