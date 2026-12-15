/**
 * W51 (tiêu chí 2.13): bán theo đơn vị quy đổi (thùng = 12 cái) và bảng giá tự áp dụng theo nhóm khách. Dữ liệu giả.
 */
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

describe.skipIf(!TEST_DB_URL)('W51: đơn vị quy đổi, bảng giá theo nhóm khách', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let base: string;
  let env: Awaited<ReturnType<typeof freshDb>>;
  let token = '';
  let wh = '';
  let itemId = '';

  beforeAll(async () => {
    env = await freshDb();
    pool = env.pool;
    process.env.DATABASE_URL = TEST_DB_URL;
    process.env.AUTH_SECRET = 's'.repeat(40);
    const u = await pool.query(`insert into users (username, full_name, password_hash, must_change_password) values ('chu51', 'chu51', $1, false) returning id`, [await hashPassword('matkhau-gia-1')]);
    await pool.query(`insert into user_branch_roles select $1, $2, id from roles where code = 'owner'`, [u.rows[0].id, env.hb.branchId]);
    wh = (await pool.query(`select id from warehouses where branch_id = $1 and kind = 'main'`, [env.hb.branchId])).rows[0].id;
    const company = (await pool.query(`select company_id from branches where id = $1`, [env.hb.branchId])).rows[0].company_id;
    itemId = (await pool.query(`insert into items (company_id, kind, product_code, name, uom, tracking, source) values ($1, 'external', 'DAU-GIA', 'Dầu nhớt giả', 'chai', 'qty', 'manual') returning id`, [company])).rows[0].id;
    await pool.query(`insert into item_prices (item_id, kind, price, effective_from, source) values ($1, 'retail', '100000', now() - interval '1 day', 'manual')`, [itemId]);
    await new PostingEngine(env.db).post({ id: randomUUID(), docType: 'OB', branchId: env.hb.branchId, createdBy: null, money: [], stock: [{ warehouseId: wh, itemKind: 'external', productCode: 'DAU-GIA', qty: new Decimal(60), value: new Decimal(3_600_000) }] });
    const { AppModule } = await import('../../../app.module.js');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost') + '/api/v1';
    const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'chu51', password: 'matkhau-gia-1' }) });
    token = ((await r.json()) as { token: string }).token;
    await call('POST', '/cash/shifts', { openingCash: '0' }, randomUUID());
  });
  afterAll(async () => {
    await app?.close();
    await pool?.end();
  });

  const call = async (method: string, path: string, body?: unknown, key?: string) => {
    const r = await fetch(`${base}${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, 'x-branch-id': env.hb.branchId, ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(key ? { 'idempotency-key': key } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, body: (await r.json().catch(() => null)) as any };
  };
  const onHand = async () => (await pool.query(`select coalesce(sum(qty), 0)::text q from stock_ledger where warehouse_id = $1 and product_code = 'DAU-GIA'`, [wh])).rows[0].q;

  it('đặt đơn vị quy đổi: thùng = 12 chai; chặn số quy đổi ≤ 1, trùng đơn vị gốc', async () => {
    expect((await call('POST', `/catalog/items/${itemId}/units`, { units: [{ unit: 'thùng', factor: '1' }] })).status).toBe(400);
    expect((await call('POST', `/catalog/items/${itemId}/units`, { units: [{ unit: 'chai', factor: '6' }] })).body.code).toBe('UNIT_SAME_AS_BASE');
    const r = await call('POST', `/catalog/items/${itemId}/units`, { units: [{ unit: 'thùng', factor: '12' }] });
    expect(r.status).toBe(201);
    expect(r.body).toEqual([{ unit: 'thùng', factor: '12', barcode: null }]);
    const found = await call('GET', `/catalog/items?q=DAU-GIA`);
    expect((found.body.rows ?? found.body)[0].units).toEqual([{ unit: 'thùng', factor: '12', barcode: null }]);
  });

  it('bán 2 thùng: trừ 24 chai, tiền = 24 × 100.000 − giảm; in theo thùng; bấm lại cùng khóa không trừ thêm', async () => {
    const before = new Decimal(await onHand());
    const key = randomUUID();
    const body = { warehouseId: wh, lines: [{ productCode: 'DAU-GIA', qty: '2', unit: 'thùng', discount: '100000' }], payments: [{ method: 'cash', amount: '2300000' }] };
    const s = await call('POST', '/pos/sales', body, key);
    expect(s.status).toBe(201);
    expect(s.body.sale.total).toBe('2300000');
    expect(before.minus(await onHand()).toString()).toBe('24');
    const again = await call('POST', '/pos/sales', body, key);
    expect(again.body.duplicate).toBe(true);
    expect(before.minus(await onHand()).toString()).toBe('24');
    const pr = (await call('GET', `/reports/invoices/goods/${s.body.sale.id}/print`)).body;
    expect(pr.lines[0]).toMatchObject({ name: 'Dầu nhớt giả (thùng)', qty: '2', unitPrice: '1200000', discount: '100000', amount: '2300000' });
    expect(pr.total).toBe('2300000');
  });

  it('đơn vị không có → báo rõ, không bán', async () => {
    const r = await call('POST', '/pos/sales', { warehouseId: wh, lines: [{ productCode: 'DAU-GIA', qty: '1', unit: 'két' }], payments: [] }, randomUUID());
    expect(r.body.code).toBe('UNIT_NOT_FOUND');
  });

  it('khách nhóm "Khách quen" tự dùng bảng giá của nhóm; khách không nhóm dùng giá chung', async () => {
    const book = await call('POST', '/catalog/price-books', { name: 'Giá khách quen giả', customerGroups: ['Khách quen'], branchIds: [env.hb.branchId] });
    expect([book.status, book.body]).toEqual([201, expect.anything()]);
    const bookId = book.body.id ?? book.body.book?.id;
    expect((await call('POST', `/catalog/price-books/${bookId}/prices`, { lines: [{ productCode: 'DAU-GIA', price: '95000' }] })).status).toBe(201);
    const quen = (await call('POST', '/customers', { name: 'Khách Quen Giả', phone: '0901000061', groupName: 'Khách quen' })).body.id;
    const le = (await call('POST', '/customers', { name: 'Khách Lẻ Giả', phone: '0901000062' })).body.id;
    const a = await call('POST', '/pos/sales', { warehouseId: wh, customerId: quen, lines: [{ productCode: 'DAU-GIA', qty: '1' }], payments: [{ method: 'cash', amount: '95000' }] }, randomUUID());
    expect([a.status, a.body.sale?.total]).toEqual([201, '95000']);
    const b = await call('POST', '/pos/sales', { warehouseId: wh, customerId: le, lines: [{ productCode: 'DAU-GIA', qty: '1' }], payments: [{ method: 'cash', amount: '100000' }] }, randomUUID());
    expect([b.status, b.body.sale?.total]).toEqual([201, '100000']);
    const list = await call('GET', '/catalog/price-books');
    expect(list.body.find((x: { id: string }) => x.id === bookId).customerGroups).toEqual(['Khách quen']);
  });
});
