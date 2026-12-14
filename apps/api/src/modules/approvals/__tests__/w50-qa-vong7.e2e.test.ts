/** Kiểm tra QA 14/12/2026 vòng 7: mở ca, thêm khách, người bán, hoàn tiền trả hàng, hủy phiếu hai lần — dữ liệu giả. */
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


describe.skipIf(!TEST_DB_URL)('QA 14/12 vòng 7: mở ca, thêm khách, người bán, hoàn tiền, hủy hai lần', () => {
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
    for (const user of ['chu7', 'chu7b']) {
      const u = await pool.query(`insert into users (username, full_name, password_hash, must_change_password) values ($1, $1, $2, false) returning id`, [user, h]);
      ids[user] = u.rows[0].id;
      await pool.query(`insert into user_branch_roles select $1, $2, id from roles where code = 'owner'`, [u.rows[0].id, env.hb.branchId]);
    }
    wh = (await pool.query(`select id from warehouses where branch_id = $1 and kind = 'main'`, [env.hb.branchId])).rows[0].id;
    const company = (await pool.query(`select company_id from branches where id = $1`, [env.hb.branchId])).rows[0].company_id;
    for (const code of ['PT-Q7A', 'PT-Q7B']) {
      const it = await pool.query(`insert into items (company_id, kind, product_code, name, tracking, source) values ($1, 'part', $2, $2, 'qty', 'manual') returning id`, [company, code]);
      await pool.query(`insert into item_prices (item_id, kind, price, effective_from, source) values ($1, 'retail', 100000, now() - interval '1 day', 'manual')`, [it.rows[0].id]);
    }
    await new PostingEngine(env.db).post({
      id: randomUUID(),
      docType: 'OB',
      branchId: env.hb.branchId,
      createdBy: null,
      money: [],
      stock: [{ warehouseId: wh, itemKind: 'part', productCode: 'PT-Q7A', qty: new Decimal(20), value: new Decimal(1_000_000) }],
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
    await call('chu7', 'POST', '/cash/shifts', { openingCash: '1000000' }, randomUUID());
    await call('chu7', 'POST', '/bank-accounts', { bankName: 'Ngân hàng Giả Q7', accountNo: '0007770001', accountName: 'CUA HANG GIA', isDefault: true });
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

  it('lỗi 4: mở ca — khóa của ca người khác → 409; bấm lại đổi tiền đầu ca → 409', async () => {
    const k = randomUUID();
    const a = await call('chu7b', 'POST', '/cash/shifts', { openingCash: '0' }, k);
    expect(a.status).toBe(201);
    expect((await call('chu7b', 'POST', '/cash/shifts', { openingCash: '0' }, k)).body.id).toBe(a.body.id);
    const changed = await call('chu7b', 'POST', '/cash/shifts', { openingCash: '500000' }, k);
    expect([changed.status, changed.body.code]).toEqual([409, 'IDEMPOTENCY_CONFLICT']);
    const other = await call('chu7', 'POST', '/cash/shifts', { openingCash: '0' }, k);
    expect([other.status, other.body.code]).toEqual([409, 'IDEMPOTENCY_CONFLICT']);
  });

  it('lỗi 5: thêm khách không SĐT — bấm lại cùng khóa không tạo khách thứ hai', async () => {
    const k = randomUUID();
    const a = await call('chu7', 'POST', '/customers', { name: 'Khách Giả Không Số Q7' }, k);
    expect(a.status).toBe(201);
    const b = await call('chu7', 'POST', '/customers', { name: 'Khách Giả Không Số Q7' }, k);
    expect(b.body.id).toBe(a.body.id);
    expect((await pool.query(`select count(*)::int n from customers where name = 'Khách Giả Không Số Q7'`)).rows[0].n).toBe(1);
    const c = await call('chu7', 'POST', '/customers', { name: 'Khách Giả Khác Q7' }, k);
    expect([c.status, c.body.code]).toEqual([409, 'IDEMPOTENCY_CONFLICT']);
  });

  it('lỗi 6: bán quầy — bấm lại cùng khóa mà đổi người bán → 409', async () => {
    const k = randomUUID();
    const body = { warehouseId: wh, lines: [{ productCode: 'PT-Q7A', qty: '1' }], payments: [{ method: 'cash', amount: '100000' }], sellerId: ids.chu7 };
    expect((await call('chu7', 'POST', '/pos/sales', body, k)).status).toBe(201);
    const changed = await call('chu7', 'POST', '/pos/sales', { ...body, sellerId: ids.chu7b }, k);
    expect([changed.status, changed.body.code]).toEqual([409, 'IDEMPOTENCY_CONFLICT']);
  });

  it('lỗi 2: trả hàng hoàn chuyển khoản — bấm lại đã sửa mã giao dịch hoàn → 409', async () => {
    const sale = await call('chu7', 'POST', '/pos/sales', { warehouseId: wh, lines: [{ productCode: 'PT-Q7A', qty: '2' }], payments: [{ method: 'bank', amount: '200000', ref: 'FTQ7BAN001' }] }, randomUUID());
    expect(sale.status).toBe(201);
    const k = randomUUID();
    const body = { lines: [{ productCode: 'PT-Q7A', qty: '1' }], method: 'bank', bankRef: 'FTQ7HOAN01', reason: 'khách đổi ý' };
    const r1 = await call('chu7', 'POST', `/pos/sales/${sale.body.sale.id}/return`, body, k);
    expect(r1.status, JSON.stringify(r1.body)).toBe(201);
    expect((await call('chu7', 'POST', `/pos/sales/${sale.body.sale.id}/return`, body, k)).body.duplicate).toBe(true);
    const changed = await call('chu7', 'POST', `/pos/sales/${sale.body.sale.id}/return`, { ...body, bankRef: 'FTQ7HOAN02' }, k);
    expect([changed.status, changed.body.code]).toEqual([409, 'IDEMPOTENCY_CONFLICT']);
  });
});
