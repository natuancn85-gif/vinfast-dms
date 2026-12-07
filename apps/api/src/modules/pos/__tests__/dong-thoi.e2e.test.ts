/** Kiểm tra lại các lỗi trong bản góp ý: bán cùng lúc món cuối, gửi trùng cùng lúc, phiếu chi không giới hạn. */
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

describe.skipIf(!TEST_DB_URL)('Bán cùng lúc, gửi trùng, phiếu chi', () => {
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
    const h = await hashPassword('matkhau-gia-1');
    for (const [user, role] of [
      ['thungangia', 'cashier'],
      ['thungangia2', 'cashier'],
      ['quanlygia', 'manager'],
    ]) {
      const u = await pool.query(`insert into users (username, full_name, password_hash, must_change_password) values ($1, $1, $2, false) returning id`, [user, h]);
      await pool.query(`insert into user_branch_roles select $1, $2, id from roles where code = $3`, [u.rows[0].id, env.hb.branchId, role]);
    }
    await pool.query(`update roles set permissions = permissions || '{cash.collect}' where code = 'manager'`);
    wh = (await pool.query(`select id from warehouses where branch_id = $1 and kind = 'main'`, [env.hb.branchId])).rows[0].id;
    const company = (await pool.query(`select company_id from branches where id = $1`, [env.hb.branchId])).rows[0].company_id;
    for (const [code, price] of [['PT-CUOI', '100000'], ['PT-NHIEU', '50000']]) {
      const it = await pool.query(`insert into items (company_id, kind, product_code, name, tracking, source) values ($1, 'part', $2, $2, 'qty', 'manual') returning id`, [company, code]);
      await pool.query(`insert into item_prices (item_id, kind, price, effective_from, source) values ($1, 'retail', $2, now() - interval '1 day', 'manual')`, [it.rows[0].id, price]);
    }
    await new PostingEngine(env.db).post({
      id: randomUUID(),
      docType: 'OB',
      branchId: env.hb.branchId,
      createdBy: null,
      money: [],
      stock: [
        { warehouseId: wh, itemKind: 'part', productCode: 'PT-CUOI', qty: new Decimal(1), value: new Decimal(60_000) },
        { warehouseId: wh, itemKind: 'part', productCode: 'PT-NHIEU', qty: new Decimal(20), value: new Decimal(600_000) },
      ],
    });
    const { AppModule } = await import('../../../app.module.js');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost') + '/api/v1';
    for (const n of ['thungangia', 'thungangia2', 'quanlygia']) {
      const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: n, password: 'matkhau-gia-1' }) });
      tokens[n] = ((await r.json()) as { token: string }).token;
    }
    for (const n of ['thungangia', 'thungangia2', 'quanlygia']) await call(n, 'POST', '/cash/shifts', { openingCash: '2000000' }, randomUUID());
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
  const onHand = async (code: string) => (await pool.query(`select coalesce(sum(qty),0)::int n from stock_ledger where product_code = $1 and warehouse_id = $2`, [code, wh])).rows[0].n;
  const sale = (code: string, qty = '1', amount = '100000') => ({ warehouseId: wh, lines: [{ productCode: code, qty }], payments: [{ method: 'cash', amount }] });

  it('hai thu ngân bán cùng lúc món cuối cùng: chỉ một người bán được, kho không âm', async () => {
    const rs = await Promise.all([
      call('thungangia', 'POST', '/pos/sales', sale('PT-CUOI'), randomUUID()),
      call('thungangia2', 'POST', '/pos/sales', sale('PT-CUOI'), randomUUID()),
      call('thungangia', 'POST', '/pos/sales', sale('PT-CUOI'), randomUUID()),
    ]);
    expect(rs.filter((r) => r.status === 201)).toHaveLength(1);
    for (const r of rs.filter((x) => x.status !== 201)) expect(['STOCK_NOT_ENOUGH', 'CONCURRENT_CHANGE']).toContain(r.body.code);
    expect(await onHand('PT-CUOI')).toBe(0);
  });

  it('bán cùng lúc khi còn đủ hàng thì đều được', async () => {
    const rs = await Promise.all([1, 2, 3, 4].map((i) => call(i % 2 ? 'thungangia' : 'thungangia2', 'POST', '/pos/sales', sale('PT-NHIEU', '2'), randomUUID())));
    expect(rs.map((r) => r.status)).toEqual([201, 201, 201, 201]);
    expect(await onHand('PT-NHIEU')).toBe(12);
  });

  it('mất mạng bấm gửi lại cùng lúc (cùng mã gửi): một phiếu, không báo lỗi', async () => {
    const key = randomUUID();
    const [a, b] = await Promise.all([call('thungangia', 'POST', '/pos/sales', sale('PT-NHIEU', '1', '50000'), key), call('thungangia', 'POST', '/pos/sales', sale('PT-NHIEU', '1', '50000'), key)]);
    expect([a.status, b.status].every((s) => s === 201)).toBe(true);
    expect([a.body.duplicate, b.body.duplicate].filter(Boolean)).toHaveLength(1);
    expect(await onHand('PT-NHIEU')).toBe(11);
  });

  it('phiếu chi: phải ghi lý do; thu ngân chi quá 500.000đ/ngày cần quản lý', async () => {
    expect((await call('thungangia', 'POST', '/cash/vouchers', { kind: 'expense', amount: '10000' }, randomUUID())).body.code).toBe('EXPENSE_NEEDS_NOTE');
    expect((await call('thungangia', 'POST', '/cash/vouchers', { kind: 'expense', amount: '10000', note: ' x ' }, randomUUID())).body.code).toBe('EXPENSE_NEEDS_NOTE');
    expect((await call('thungangia', 'POST', '/cash/vouchers', { kind: 'expense', amount: '300000', note: 'mua nước' }, randomUUID())).status).toBe(201);
    const over = await call('thungangia', 'POST', '/cash/vouchers', { kind: 'expense', amount: '250000', note: 'mua dầu' }, randomUUID());
    expect([over.status, over.body.code]).toEqual([403, 'EXPENSE_NEEDS_APPROVAL']);
    // Người khác có hạn mức riêng; quản lý chi được.
    expect((await call('thungangia2', 'POST', '/cash/vouchers', { kind: 'expense', amount: '250000', note: 'mua dầu' }, randomUUID())).status).toBe(201);
    expect((await call('quanlygia', 'POST', '/cash/vouchers', { kind: 'expense', amount: '900000', note: 'sửa mái tôn' }, randomUUID())).status).toBe(201);
    const au = (await pool.query(`select after from audit_log where action = 'expense' order by at`)).rows.map((r) => [r.after.amount, r.after.note]);
    expect(au).toEqual([['300000', 'mua nước'], ['250000', 'mua dầu'], ['900000', 'sửa mái tôn']]);
  });
});
