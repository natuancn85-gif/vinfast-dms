/** W40: các điểm trong bản kiểm toán Gemini vòng 3 (đợt W40) — chạy như người dùng thật qua HTTP. */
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

describe.skipIf(!TEST_DB_URL)('W40: sửa theo kiểm toán Gemini vòng 3', () => {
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
    const h = await hashPassword('matkhau-w40-3');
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
      const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: n, password: 'matkhau-w40-3' }) });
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

  it('1. Kiểm kê thiếu 2 D (−200.000) thừa 2 E (+100.000): sổ tiền ghi RÒNG −100.000 vào hàng tồn, +100.000 chi phí', async () => {
    const id = randomUUID();
    expect((await call('quanly', 'POST', '/inventory/counts', { warehouseId: wh, kind: 'cycle' }, id)).status).toBe(201);
    await call('quanly', 'PUT', `/inventory/counts/${id}/entries`, { counts: [{ productCode: 'PT-W40-D', qty: '8' }, { productCode: 'PT-W40-E', qty: '12' }] });
    expect((await call('quanly', 'POST', `/inventory/counts/${id}/submit`, { blank: 'skip' })).status).toBe(201);
    // Người mở phiên không tự duyệt.
    const self = await call('quanly', 'POST', `/inventory/counts/${id}/decision`, { approve: true });
    expect([self.status, self.body.code]).toEqual([403, 'COUNT_SELF_APPROVE']);
    const inv0 = new Decimal(await acct('inventory'));
    const ok = await call('chu', 'POST', `/inventory/counts/${id}/decision`, { approve: true });
    expect(ok.status).toBe(201);
    expect(ok.body.value).toBe('300000'); // cấp duyệt vẫn theo tổng trị tuyệt đối
    expect(new Decimal(await acct('inventory')).minus(inv0).toFixed(0)).toBe('-100000');
    expect(await acct('dealer_expense')).toBe('100000');
    // Sổ tiền khớp sổ kho.
    const st = (await pool.query(`select coalesce(sum(value),0)::text s from stock_ledger where product_code in ('PT-W40-D','PT-W40-E')`)).rows[0].s;
    expect(st).toBe('1400000');
  });

  it('2. Gửi 2 dòng đếm cùng mã + kệ: chỉ 1 dòng trên phiếu, lấy số sau', async () => {
    const id = randomUUID();
    expect((await call('thukho', 'POST', '/inventory/counts', { warehouseId: wh, kind: 'cycle' }, id)).status).toBe(201);
    await pool.query(`delete from stock_count_lines where count_id = $1 and product_code = 'PT-W40-D'`, [id]);
    await call('thukho', 'PUT', `/inventory/counts/${id}/entries`, { counts: [{ productCode: 'PT-W40-D', qty: '5' }, { productCode: 'PT-W40-D', qty: '7' }] });
    const rows = (await pool.query(`select counted_qty::text q from stock_count_lines where count_id = $1 and product_code = 'PT-W40-D'`, [id])).rows;
    expect(rows.map((r) => Number(r.q))).toEqual([7]);
  });
});
