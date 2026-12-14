/** Kiểm tra QA 14/12/2026 vòng 2: bài hồi quy cho các lỗi sửa ở máy chủ — dữ liệu giả. Lỗi 5 ở finance/__tests__/w47-tra-gop.e2e.test.ts. */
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

describe.skipIf(!TEST_DB_URL)('QA 14/12 vòng 2: phạm vi bảng chép DMS, bấm lại sau rớt mạng, hoàn tiền vào tài khoản đã tắt', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let base: string;
  let env: Awaited<ReturnType<typeof freshDb>>;
  const tokens: Record<string, string> = {};
  const ids: Record<string, string> = {};
  let wh = '';
  let accA = '';
  let accB = '';
  let customerId = '';

  beforeAll(async () => {
    env = await freshDb();
    pool = env.pool;
    process.env.DATABASE_URL = TEST_DB_URL;
    process.env.AUTH_SECRET = 's'.repeat(40);
    const h = await hashPassword('matkhau-gia-1');
    for (const [user, role] of [['quanly', 'manager'], ['quanly2', 'manager']] as const) {
      const u = await pool.query(`insert into users (username, full_name, password_hash, must_change_password) values ($1, $1, $2, false) returning id`, [user, h]);
      ids[user] = u.rows[0].id;
      await pool.query(`insert into user_branch_roles select $1, $2, id from roles where code = $3`, [u.rows[0].id, env.hb.branchId, role]);
    }
    await pool.query(`update roles set permissions = permissions || '{cash.collect,sales.manage}' where code = 'manager'`);
    wh = (await pool.query(`select id from warehouses where branch_id = $1 and kind = 'main'`, [env.hb.branchId])).rows[0].id;
    const company = (await pool.query(`select company_id from branches where id = $1`, [env.hb.branchId])).rows[0].company_id;
    const part = await pool.query(`insert into items (company_id, kind, product_code, name, tracking, source) values ($1, 'part', 'PT-QA', 'PT-QA', 'qty', 'manual') returning id`, [company]);
    await pool.query(`insert into item_prices (item_id, kind, price, effective_from, source) values ($1, 'retail', '1500000', now() - interval '1 day', 'manual')`, [part.rows[0].id]);
    const part2 = await pool.query(`insert into items (company_id, kind, product_code, name, tracking, source) values ($1, 'part', 'PT-QA2', 'PT-QA2', 'qty', 'manual') returning id`, [company]);
    await pool.query(`insert into item_prices (item_id, kind, price, effective_from, source) values ($1, 'retail', '1500000', now() - interval '1 day', 'manual')`, [part2.rows[0].id]);
    const car = await pool.query(`insert into items (company_id, kind, product_code, name, tracking, source) values ($1, 'vehicle', 'EVO_QA_GIA', 'EVO_QA_GIA', 'serial', 'manual') returning id`, [company]);
    await pool.query(`insert into item_prices (item_id, kind, price, effective_from, source) values ($1, 'retail', '30000000', now() - interval '1 day', 'manual')`, [car.rows[0].id]);
    await new PostingEngine(env.db).post({ id: randomUUID(), docType: 'OB', branchId: env.hb.branchId, createdBy: null, money: [], stock: [{ warehouseId: wh, itemKind: 'part', productCode: 'PT-QA', qty: new Decimal(20), value: new Decimal(20_000_000) }, { warehouseId: wh, itemKind: 'part', productCode: 'PT-QA2', qty: new Decimal(20), value: new Decimal(20_000_000) }] });
    // Hai tài khoản ngân hàng: A mặc định, B khách chuyển vào.
    await pool.query(`update bank_accounts set is_default = false where company_id = $1`, [company]);
    accA = (await pool.query(`insert into bank_accounts (company_id, bank_name, account_no, account_name, is_default) values ($1, 'Vietcombank', '0000000001', 'CUA HANG GIA', true) returning id`, [company])).rows[0].id;
    accB = (await pool.query(`insert into bank_accounts (company_id, bank_name, account_no, account_name, is_default) values ($1, 'BIDV', '0000000002', 'CUA HANG GIA', false) returning id`, [company])).rows[0].id;
    const { AppModule } = await import('../../../app.module.js');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost') + '/api/v1';
    for (const n of ['quanly', 'quanly2']) {
      const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: n, password: 'matkhau-gia-1' }) });
      tokens[n] = ((await r.json()) as { token: string }).token;
      await call(n, 'POST', '/cash/shifts', { openingCash: '0' }, randomUUID());
    }
    customerId = (await call('quanly', 'POST', '/customers', { name: 'Khách Giả QA', phone: '0902000001' })).body.id;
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
  const refundAccount = async (refId: string, source: string) =>
    (await pool.query(`select bank_account_id a from payments where ref_id = $1 and source = $2 and direction = 'out' and method = 'bank'`, [refId, source])).rows.map((r) => r.a);

  it('lỗi 1: tắt "xem giao dịch người khác" thì không đọc được bảng chép DMS (SĐT, CCCD khách) của đơn người khác', async () => {
    const v = await call('quanly2', 'POST', '/vehicle-sales', { customerId, productCode: 'EVO_QA_GIA', model: 'EVO', batteryService: 'Thuê pin', payments: [] }, randomUUID());
    expect(v.status).toBe(201);
    expect((await call('quanly', 'GET', `/vehicle-sales/${v.body.sale.id}/dms-copy`)).status).toBe(200);
    await pool.query(`update users set view_others_trans = false where id = $1`, [ids.quanly]);
    expect((await call('quanly', 'GET', `/vehicle-sales/${v.body.sale.id}/dms-copy`)).status).toBe(404);
    expect((await call('quanly2', 'GET', `/vehicle-sales/${v.body.sale.id}/dms-copy`)).status).toBe(200);
    await pool.query(`update users set view_others_trans = true where id = $1`, [ids.quanly]);
  });

  it('lỗi 2: thu thêm tiền đơn xe, bấm lại cùng khóa nhưng đổi số tiền → báo, không coi là đã thu', async () => {
    const v = await call('quanly', 'POST', '/vehicle-sales', { customerId, productCode: 'EVO_QA_GIA', model: 'EVO', batteryService: 'Thuê pin', payments: [] }, randomUUID());
    const key = randomUUID();
    const pay = (amount: string) => call('quanly', 'POST', `/vehicle-sales/${v.body.sale.id}/payments`, { payments: [{ method: 'cash', amount }] }, key);
    expect((await pay('2000000')).status).toBe(201);
    expect((await pay('2000000')).body.duplicate).toBe(true);
    expect((await pay('5000000')).body.code).toBe('IDEMPOTENCY_CONFLICT');
  });

  it('lỗi 3: phiếu thu / chi bấm lại cùng khóa nhưng đổi số tiền hoặc hình thức → báo', async () => {
    const key = randomUUID();
    const body = { kind: 'other_in', method: 'cash', amount: '300000', note: 'thu khác giả' };
    expect((await call('quanly', 'POST', '/cash/vouchers', body, key)).status).toBe(201);
    expect((await call('quanly', 'POST', '/cash/vouchers', body, key)).body.duplicate).toBe(true);
    expect((await call('quanly', 'POST', '/cash/vouchers', { ...body, amount: '500000' }, key)).body.code).toBe('IDEMPOTENCY_CONFLICT');
    expect((await call('quanly', 'POST', '/cash/vouchers', { ...body, method: 'bank', bankRef: 'FTQA200003' }, key)).body.code).toBe('IDEMPOTENCY_CONFLICT');
  });

  it('lỗi 6: trả hàng quầy bấm lại cùng khóa nhưng đổi số lượng → báo', async () => {
    const s = await call('quanly', 'POST', '/pos/sales', { warehouseId: wh, customerId, lines: [{ productCode: 'PT-QA', qty: '2' }], payments: [{ method: 'cash', amount: '3000000' }] }, randomUUID());
    const key = randomUUID();
    const ret = (qty: string) => call('quanly2', 'POST', `/pos/sales/${s.body.sale.id}/return`, { lines: [{ productCode: 'PT-QA', qty }], method: 'deposit', reason: 'khách trả giả' }, key);
    expect((await ret('1')).status).toBe(201);
    expect((await ret('1')).body.duplicate).toBe(true);
    expect((await ret('2')).body.code).toBe('IDEMPOTENCY_CONFLICT');
  });

  it('lỗi 8: phiếu xuất dùng nội bộ bấm lại cùng khóa nhưng đổi số lượng → báo', async () => {
    const key = randomUUID();
    const issue = (qty: string) => call('quanly', 'POST', '/inventory/issues', { warehouseId: wh, kind: 'internal', reason: 'dùng giả', lines: [{ productCode: 'PT-QA2', qty }] }, key);
    expect((await issue('1')).status).toBe(201);
    expect((await issue('1')).body.duplicate).toBe(true);
    expect((await issue('3')).body.code).toBe('IDEMPOTENCY_CONFLICT');
  });

  it('lỗi 10: tài khoản đã nhận tiền nay ngừng dùng: trả hàng vẫn hoàn được, ghi đúng tài khoản đó', async () => {
    const s = await call('quanly', 'POST', '/pos/sales', { warehouseId: wh, customerId, lines: [{ productCode: 'PT-QA', qty: '1' }], payments: [{ method: 'bank', amount: '1500000', ref: 'FTQA200010', bankAccountId: accB }] }, randomUUID());
    expect(s.status).toBe(201);
    await pool.query(`update bank_accounts set active = false where id = $1`, [accB]);
    const r = await call('quanly2', 'POST', `/pos/sales/${s.body.sale.id}/return`, { lines: [{ productCode: 'PT-QA', qty: '1' }], method: 'bank', bankRef: 'HOANQA2010', reason: 'khách đổi ý' }, randomUUID());
    expect(r.status).toBe(201);
    expect(await refundAccount(s.body.sale.id, 'refund')).toEqual([accB]);
    // Người dùng tự chọn tài khoản đã tắt cho khoản THU mới thì vẫn bị chặn.
    const bad = await call('quanly', 'POST', '/pos/sales', { warehouseId: wh, customerId, lines: [{ productCode: 'PT-QA', qty: '1' }], payments: [{ method: 'bank', amount: '1500000', ref: 'FTQA200011', bankAccountId: accB }] }, randomUUID());
    expect(bad.body.code).toBe('BANK_ACCOUNT_INVALID');
    await pool.query(`update bank_accounts set active = true where id = $1`, [accB]);
  });
});
