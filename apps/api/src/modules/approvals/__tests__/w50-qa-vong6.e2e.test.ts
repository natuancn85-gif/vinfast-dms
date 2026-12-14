/** Kiểm tra QA 14/12/2026 vòng 6: phiếu thu chi, mã chuyển khoản, chuyển kho, nhập hàng NCC, xin duyệt — dữ liệu giả. */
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


describe.skipIf(!TEST_DB_URL)('QA 14/12 vòng 6: phiếu thu chi, mã chuyển khoản, chuyển kho, nhập NCC, xin duyệt', () => {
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
    for (const user of ['chu6', 'chu6b']) {
      const u = await pool.query(`insert into users (username, full_name, password_hash, must_change_password) values ($1, $1, $2, false) returning id`, [user, h]);
      ids[user] = u.rows[0].id;
      await pool.query(`insert into user_branch_roles select $1, $2, id from roles where code = 'owner'`, [u.rows[0].id, env.hb.branchId]);
    }
    wh = (await pool.query(`select id from warehouses where branch_id = $1 and kind = 'main'`, [env.hb.branchId])).rows[0].id;
    const company = (await pool.query(`select company_id from branches where id = $1`, [env.hb.branchId])).rows[0].company_id;
    for (const code of ['PT-Q6A', 'PT-Q6B']) {
      const it = await pool.query(`insert into items (company_id, kind, product_code, name, tracking, source) values ($1, 'part', $2, $2, 'qty', 'manual') returning id`, [company, code]);
      await pool.query(`insert into item_prices (item_id, kind, price, effective_from, source) values ($1, 'retail', 100000, now() - interval '1 day', 'manual')`, [it.rows[0].id]);
    }
    await new PostingEngine(env.db).post({
      id: randomUUID(),
      docType: 'OB',
      branchId: env.hb.branchId,
      createdBy: null,
      money: [],
      stock: [{ warehouseId: wh, itemKind: 'part', productCode: 'PT-Q6A', qty: new Decimal(20), value: new Decimal(1_000_000) }],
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
    await call('chu6', 'POST', '/bank-accounts', { bankName: 'Ngân hàng Giả Q6', accountNo: '0006660001', accountName: 'CUA HANG GIA', isDefault: true });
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

  it('lỗi 3: phiếu thu chuyển khoản — bấm lại cùng khóa mà đã sửa mã giao dịch → 409', async () => {
    const k = randomUUID();
    const v = { kind: 'other_in', method: 'bank', amount: '150000', note: 'thu khác giả', bankRef: 'FTQ6000001' };
    expect((await call('chu6', 'POST', '/cash/vouchers', v, k)).status).toBe(201);
    expect((await call('chu6', 'POST', '/cash/vouchers', v, k)).body.duplicate).toBe(true);
    const changed = await call('chu6', 'POST', '/cash/vouchers', { ...v, bankRef: 'FTQ6000002' }, k);
    expect([changed.status, changed.body.code]).toEqual([409, 'IDEMPOTENCY_CONFLICT']);
  });

  it('lỗi 4: bán quầy chuyển khoản — bấm lại cùng khóa mà đã sửa mã giao dịch → 409', async () => {
    const k = randomUUID();
    const body = { warehouseId: wh, lines: [{ productCode: 'PT-Q6A', qty: '1' }], payments: [{ method: 'bank', amount: '100000', ref: 'FTQ6BAN001' }] };
    expect((await call('chu6', 'POST', '/pos/sales', body, k)).status).toBe(201);
    expect((await call('chu6', 'POST', '/pos/sales', body, k)).body.duplicate).toBe(true);
    const changed = await call('chu6', 'POST', '/pos/sales', { ...body, payments: [{ method: 'bank', amount: '100000', ref: 'FTQ6BAN002' }] }, k);
    expect([changed.status, changed.body.code]).toEqual([409, 'IDEMPOTENCY_CONFLICT']);
  });

  it('lỗi 9: chuyển kho — bấm lại cùng khóa mà đã đổi kho nhận → 409', async () => {
    const k = randomUUID();
    const body = { fromWarehouseId: wh, toWarehouseId: env.kb.mainWarehouseId, lines: [{ productCode: 'PT-Q6A', qty: '1' }] };
    expect((await call('chu6', 'POST', '/inventory/transfers', body, k)).status).toBe(201);
    expect((await call('chu6', 'POST', '/inventory/transfers', body, k)).body.duplicate).toBe(true);
    const other =
      (await pool.query(`select id from warehouses where branch_id = $1 and id <> $2 and kind not in ('in_transit', 'scrap') limit 1`, [env.kb.branchId, env.kb.mainWarehouseId])).rows[0]?.id ??
      (await pool.query(`insert into warehouses (branch_id, kind, name) values ($1, 'gift', 'Kho quà giả Q6') returning id`, [env.kb.branchId])).rows[0].id;
    const changed = await call('chu6', 'POST', '/inventory/transfers', { ...body, toWarehouseId: other }, k);
    expect([changed.status, changed.body.code]).toEqual([409, 'IDEMPOTENCY_CONFLICT']);
  });

  it('lỗi 8: nhập hàng ngoài — bấm lại cùng khóa mà đã đổi nhà cung cấp → 409', async () => {
    const k = randomUUID();
    const body = { warehouseId: wh, supplier: 'NCC giả Q6 một', lines: [{ productCode: 'PT-Q6B', qty: '2', unitCost: '50000' }] };
    const first = await call('chu6', 'POST', '/receiving/manual', body, k);
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    const again = await call('chu6', 'POST', '/receiving/manual', body, k);
    expect(again.body.duplicate, JSON.stringify(again.body)).toBe(true);
    const changed = await call('chu6', 'POST', '/receiving/manual', { ...body, supplier: 'NCC giả Q6 hai' }, k);
    expect([changed.status, changed.body.code]).toEqual([409, 'IDEMPOTENCY_CONFLICT']);
  });

  it('lỗi 5: xin duyệt — bấm lại cùng khóa mà đã đổi số tiền / nội dung → 409', async () => {
    const k = randomUUID();
    const need = { kind: 'expense', amount: '3000000', summary: 'Chi giả Q6 3000000đ' };
    expect((await call('chu6b', 'POST', '/approvals/requests', need, k)).status).toBe(201);
    expect((await call('chu6b', 'POST', '/approvals/requests', need, k)).status).toBe(201);
    const changed = await call('chu6b', 'POST', '/approvals/requests', { ...need, amount: '5000000', summary: 'Chi giả Q6 5000000đ' }, k);
    expect([changed.status, changed.body.code]).toEqual([409, 'IDEMPOTENCY_CONFLICT']);
  });
});
