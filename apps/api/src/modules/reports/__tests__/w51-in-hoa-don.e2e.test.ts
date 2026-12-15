/**
 * W51 (tiêu chí 2.2, 5.6): bản in hóa đơn khớp từng đồng với chứng từ, sổ tiền và màn Hóa đơn. Dữ liệu giả.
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
import { vatByRate } from '../services/print.service.js';

describe('vatByRate', () => {
  it('tách thuế một lần trên tổng mỗi thuế suất', () => {
    expect(vatByRate([{ amount: '1000', vatRate: 10 }, { amount: '1001', vatRate: 10 }, { amount: '500', vatRate: 8 }])).toEqual([
      { rate: 8, net: '463', vat: '37' },
      { rate: 10, net: '1819', vat: '182' },
    ]);
  });
});

describe.skipIf(!TEST_DB_URL)('W51: bản in hóa đơn khớp chứng từ, sổ và màn Hóa đơn', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let base: string;
  let env: Awaited<ReturnType<typeof freshDb>>;
  const tokens: Record<string, string> = {};
  let wh = '';
  let customerId = '';

  beforeAll(async () => {
    env = await freshDb();
    pool = env.pool;
    process.env.DATABASE_URL = TEST_DB_URL;
    process.env.AUTH_SECRET = 's'.repeat(40);
    const h = await hashPassword('matkhau-gia-1');
    for (const [user, role, branch] of [
      ['quanly', 'manager', env.hb.branchId],
      ['quanlykb', 'manager', env.kb.branchId],
    ] as const) {
      const u = await pool.query(`insert into users (username, full_name, password_hash, must_change_password) values ($1, $1, $2, false) returning id`, [user, h]);
      await pool.query(`insert into user_branch_roles select $1, $2, id from roles where code = $3`, [u.rows[0].id, branch, role]);
    }
    await pool.query(`update roles set permissions = permissions || '{cash.collect,sales.manage,invoice.view,customer.phone}' where code = 'manager'`);
    wh = (await pool.query(`select id from warehouses where branch_id = $1 and kind = 'main'`, [env.hb.branchId])).rows[0].id;
    const company = (await pool.query(`select company_id from branches where id = $1`, [env.hb.branchId])).rows[0].company_id;
    for (const [code, price] of [
      ['PT-IN1', '333333'],
      ['PT-IN2', '125000'],
    ]) {
      const it = await pool.query(`insert into items (company_id, kind, product_code, name, tracking, source) values ($1, 'part', $2, $2, 'qty', 'manual') returning id`, [company, code]);
      await pool.query(`insert into item_prices (item_id, kind, price, effective_from, source) values ($1, 'retail', $2, now() - interval '1 day', 'manual')`, [it.rows[0].id, price]);
    }
    const car = await pool.query(`insert into items (company_id, kind, product_code, name, tracking, source) values ($1, 'vehicle', 'EVO_IN_GIA', 'EVO_IN_GIA', 'serial', 'manual') returning id`, [company]);
    await pool.query(`insert into item_prices (item_id, kind, price, effective_from, source) values ($1, 'retail', '18900000', now() - interval '1 day', 'manual')`, [car.rows[0].id]);
    await new PostingEngine(env.db).post({
      id: randomUUID(),
      docType: 'OB',
      branchId: env.hb.branchId,
      createdBy: null,
      money: [],
      stock: [
        { warehouseId: wh, itemKind: 'part', productCode: 'PT-IN1', qty: new Decimal(20), value: new Decimal(2_000_000) },
        { warehouseId: wh, itemKind: 'part', productCode: 'PT-IN2', qty: new Decimal(20), value: new Decimal(1_000_000) },
      ],
    });
    const { AppModule } = await import('../../../app.module.js');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost') + '/api/v1';
    for (const n of ['quanly', 'quanlykb']) {
      const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: n, password: 'matkhau-gia-1' }) });
      tokens[n] = ((await r.json()) as { token: string }).token;
    }
    await call('quanly', 'POST', '/cash/shifts', { openingCash: '0' }, randomUUID());
    customerId = (await call('quanly', 'POST', '/customers', { name: 'Khách In Giả', phone: '0901000051' })).body.id;
  });
  afterAll(async () => {
    await app?.close();
    await pool?.end();
  });

  const call = async (user: string, method: string, path: string, body?: unknown, key?: string, branch = user === 'quanlykb' ? env.kb.branchId : env.hb.branchId) => {
    const r = await fetch(`${base}${path}`, {
      method,
      headers: { authorization: `Bearer ${tokens[user]}`, 'x-branch-id': branch, ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(key ? { 'idempotency-key': key } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, body: (await r.json().catch(() => null)) as any };
  };

  it('bán đồ: tổng in = tổng dòng − giảm = màn Hóa đơn; thuế in = thuế trên sổ; phần còn nợ đúng', async () => {
    const s = await call(
      'quanly',
      'POST',
      '/pos/sales',
      { warehouseId: wh, customerId, lines: [{ productCode: 'PT-IN1', qty: '3', discount: '1' }, { productCode: 'PT-IN2', qty: '1', discount: '5000' }], payments: [{ method: 'cash', amount: '700000' }] },
      randomUUID(),
    );
    expect(s.status).toBe(201);
    const id = s.body.sale.id;
    const p = await call('quanly', 'GET', `/reports/invoices/goods/${id}/print`);
    expect(p.status).toBe(200);
    const pr = p.body;
    const lineSum = pr.lines.reduce((a: Decimal, l: { amount: string }) => a.plus(l.amount), new Decimal(0));
    expect(lineSum.toFixed(0)).toBe(pr.total);
    expect(new Decimal(pr.gross).minus(pr.discount).toFixed(0)).toBe(pr.total);
    expect(pr.total).toBe('1119998'); // 333.333 × 3 − 1 + 125.000 − 5.000
    // Thuế trên bản in = thuế trên sổ tiền của chứng từ bán.
    const vat = (await pool.query(`select coalesce(-sum(amount), 0)::text v from money_ledger where doc_id = (select doc_id from retail_sales where id = $1) and account = 'vat_output'`, [id])).rows[0].v;
    expect(pr.vat.reduce((a: Decimal, x: { vat: string }) => a.plus(x.vat), new Decimal(0)).toFixed(0)).toBe(new Decimal(vat).toFixed(0));
    expect(pr.paidTotal).toBe('700000');
    expect(pr.due).toBe('419998');
    expect(pr.customer.phone).toBe('0901000051');
    // Cùng số với màn Hóa đơn.
    const list = await call('quanly', 'GET', `/reports/invoices?kind=goods&limit=50`);
    const row = (list.body.rows ?? list.body).find((r: { id: string }) => r.id === id);
    expect(row.total).toBe(pr.total);
    expect(row.no).toBe(pr.no);
  });

  it('bán xe: tổng in = giá xe − giảm, khớp đơn', async () => {
    const v = await call('quanly', 'POST', '/vehicle-sales', { customerId, productCode: 'EVO_IN_GIA', model: 'EVO', batteryService: 'Thuê pin', discount: '400000', payments: [{ method: 'cash', amount: '2000000' }] }, randomUUID());
    expect(v.status).toBe(201);
    const pr = (await call('quanly', 'GET', `/reports/invoices/vehicle/${v.body.sale.id}/print`)).body;
    expect(pr.total).toBe(v.body.sale.total);
    expect(pr.total).toBe('18500000');
    expect(new Decimal(pr.gross).minus(pr.discount).toFixed(0)).toBe(pr.total);
    expect(pr.due).toBe('16500000');
  });

  it('chi nhánh khác không in được hóa đơn (đổi mã trên đường dẫn)', async () => {
    const s = await call('quanly', 'POST', '/pos/sales', { warehouseId: wh, lines: [{ productCode: 'PT-IN2', qty: '1' }], payments: [{ method: 'cash', amount: '125000' }] }, randomUUID());
    const r = await call('quanlykb', 'GET', `/reports/invoices/goods/${s.body.sale.id}/print`);
    expect(r.status).toBe(404);
    const bad = await call('quanly', 'GET', `/reports/invoices/khac/${s.body.sale.id}/print`);
    expect(bad.status).toBe(404);
  });
});
