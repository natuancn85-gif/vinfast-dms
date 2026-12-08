/** W40 — kiểm toán Gemini vòng 8: xe DO chưa giá nhận tạm, xuất nội bộ lớn cần quản lý, bảng giá + giảm dòng, số hóa đơn trùng, kiểm kê mã xe, bảo hành đã quyết. */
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
import { resolveStubs } from '../../receiving/services/receiving.service.js';

describe.skipIf(!TEST_DB_URL)('W40: Gemini vòng 8', () => {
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
    const h = await hashPassword('matkhau-w40-g8');
    for (const [user, role] of [
      ['thungan', 'cashier'],
      ['quanly', 'manager'],
      ['chu', 'owner'],
      ['thukho', 'warehouse'],
      ['ketoan', 'accountant'],
    ] as const) {
      const u = await pool.query(`insert into users (username, full_name, password_hash, must_change_password) values ($1, $1, $2, false) returning id`, [user, h]);
      await pool.query(`insert into user_branch_roles select $1, $2, id from roles where code = $3`, [u.rows[0].id, env.hb.branchId, role]);
    }
    wh = (await pool.query(`select id from warehouses where branch_id = $1 and kind = 'main'`, [env.hb.branchId])).rows[0].id;
    const company = (await pool.query(`select company_id from branches where id = $1`, [env.hb.branchId])).rows[0].company_id;
    for (const [code, price] of [
      ['PT-W40-OC', '400'],
      ['PT-W40-C', '300000'],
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
        { warehouseId: wh, itemKind: 'part', productCode: 'PT-W40-OC', qty: new Decimal(100), value: new Decimal(20_000) },
        { warehouseId: wh, itemKind: 'part', productCode: 'PT-W40-C', qty: new Decimal(20), value: new Decimal(4_000_000) },
      ],
    });
    const { AppModule } = await import('../../../app.module.js');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost') + '/api/v1';
    for (const n of ['thungan', 'quanly', 'chu', 'thukho', 'ketoan']) {
      const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: n, password: 'matkhau-w40-g8' }) });
      tokens[n] = ((await r.json()) as { token: string }).token;
    }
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

  const sellCash = (user: string, amount = '300000') =>
    call(user, 'POST', '/pos/sales', { warehouseId: wh, lines: [{ productCode: 'PT-W40-C', qty: '1' }], payments: [{ method: 'cash', amount }] }, randomUUID());
  const handovers = async () => (await call('ketoan', 'GET', '/cash/handovers')).body;




  it('1. Xe có trên DO mà DO chưa có giá sỉ: nhận tạm, file DO có giá thì tự bổ sung giá vốn', async () => {
    const company = (await pool.query(`select company_id from branches where id = $1`, [env.hb.branchId])).rows[0].company_id;
    await pool.query(`insert into items (company_id, kind, product_code, name, tracking, source) values ($1, 'vehicle', 'XE-G8', 'Xe G8', 'serial', 'manual')`, [company]);
    const vin = 'RLHG8D0000000001X';
    await pool.query(`insert into dms_delivery_order_lines (branch_id, dms_do_no, line_key, product_code, vin, qty_delivered, wholesale_price, dms_status) values ($1, 'DOG8', 'XE-G8|${vin}|', 'XE-G8', $2, 1, null, 'Đã xuất kho')`, [env.hb.branchId, vin]);
    const xwh = wh;
    const r = await call('thukho', 'POST', '/receiving/vehicles', { warehouseId: xwh, vehicles: [{ vin }] }, randomUUID());
    expect([r.status, r.body?.message]).toEqual([201, undefined]);
    expect((await pool.query(`select stub from receipt_lines where serial = $1`, [vin])).rows[0].stub).toBe(true);
    await pool.query(`update dms_delivery_order_lines set wholesale_price = 30000000 where vin = $1`, [vin]);
    const fixed = await env.db.transaction((tx) => resolveStubs(tx, new PostingEngine(env.db), env.hb.branchId, new Date()));
    expect(fixed).toBe(1);
    expect((await pool.query(`select unit_cost from receipt_lines where serial = $1`, [vin])).rows[0].unit_cost).toBe('30000000');
  });

  it('2. Xuất dùng nội bộ: nhân viên kho làm phiếu lớn → cần quản lý', async () => {
    const body = { warehouseId: wh, kind: 'internal', reason: 'dùng sửa xe trưng bày', lines: [{ productCode: 'PT-W40-C', qty: '6' }] };
    const r = await call('thukho', 'POST', '/inventory/issues', body, randomUUID());
    expect([r.status, r.body.code]).toEqual([403, 'INTERNAL_ISSUE_NEEDS_MANAGER']);
    expect((await call('thukho', 'POST', '/inventory/issues', { ...body, lines: [{ productCode: 'PT-W40-C', qty: '1' }] }, randomUUID())).status).toBe(201);
    expect((await call('quanly', 'POST', '/inventory/issues', body, randomUUID())).status).toBe(201);
  });

  it('3. Bán theo bảng giá thấp hơn 8% + giảm dòng 5%: tính cộng dồn so với giá thường → cần duyệt', async () => {
    const b = await call('quanly', 'POST', '/catalog/price-books', { name: 'Bảng G8', branchIds: [env.hb.branchId] });
    expect((await call('quanly', 'POST', `/catalog/price-books/${b.body.id}/prices`, { lines: [{ productCode: 'PT-W40-C', price: '276000' }] })).status).toBe(201);
    expect((await call('thungan', 'POST', '/cash/shifts', { openingCash: '0' }, randomUUID())).status).toBe(201);
    const s = await call('thungan', 'POST', '/pos/sales', { warehouseId: wh, priceBookId: b.body.id, lines: [{ productCode: 'PT-W40-C', qty: '1', discount: '13800' }], payments: [{ method: 'cash', amount: '262200' }] }, randomUUID());
    expect([s.status, s.body.code]).toEqual([403, 'DISCOUNT_NEEDS_APPROVAL']);
    const ok = await call('thungan', 'POST', '/pos/sales', { warehouseId: wh, priceBookId: b.body.id, lines: [{ productCode: 'PT-W40-C', qty: '1' }], payments: [{ method: 'cash', amount: '276000' }] }, randomUUID());
    expect(ok.status).toBe(201);
  });

  it('4. Một số hóa đơn không gắn cho đơn khác (khách khác / khách lẻ)', async () => {
    const sell = async () => (await call('thungan', 'POST', '/pos/sales', { warehouseId: wh, lines: [{ productCode: 'PT-W40-OC', qty: '1' }], payments: [{ method: 'cash', amount: '400' }] }, randomUUID())).body.sale.id;
    const a = await sell();
    const b = await sell();
    expect((await call('thungan', 'PATCH', `/pos/sales/${a}/invoice`, { invoiceNo: 'HD0000888' })).status).toBe(200);
    const r = await call('thungan', 'PATCH', `/pos/sales/${b}/invoice`, { invoiceNo: 'hd0000888' });
    expect([r.status, r.body.code]).toEqual([409, 'INVOICE_NO_USED']);
  });

  it('5. Kiểm kê phụ tùng không gõ số lượng cho mã xe (theo số khung)', async () => {
    const id = randomUUID();
    expect((await call('thukho', 'POST', '/inventory/counts', { warehouseId: wh, kind: 'cycle' }, id)).status).toBe(201);
    const r = await call('thukho', 'PUT', `/inventory/counts/${id}/entries`, { counts: [{ productCode: 'XE-G8', qty: '2' }] });
    expect(r.body.code).toBe('COUNT_SERIAL_ITEM');
  });

  it('6. Phần bảo hành đã quyết khách trả, VinFast duyệt thêm sau: không ghi VinFast nợ trùng', async () => {
    const b = env.hb.branchId;
    const cust = (await call('quanly', 'POST', '/customers', { name: 'Khách BH G8', phone: '0912000999' })).body.id;
    const ro = (await pool.query(`insert into repair_orders (ro_no, branch_id, vin, opened_at, status, dms_ro_no, customer_id) values ('RO-G8', $1, 'RLHG8WTY00000001', now(), 'closed', 'LSCG8', $2) returning id`, [b, cust])).rows[0].id;
    await pool.query(
      `insert into repair_order_lines (ro_id, line_no, line_type, product_code, name, pay_type, qty, unit_price, discount, amount, vat_rate, qty_issued, qty_returned, cost)
       values ($1, 1, 'part', 'PT-W40-C', 'PT', 'warranty', 1, 1000000, 0, 1000000, 10, 1, 0, 500000)`,
      [ro],
    );
    await pool.query(`insert into dms_warranty_claims (dms_wc_no, branch_id, dms_status, dms_ro_no, total_requested, approved_amount) values ('WCG8', $1, 'Đã duyệt', 'LSCG8', 1000000, 600000)`, [b]);
    expect((await call('quanly', 'POST', '/workshop/warranty/decisions', { roId: ro, dmsWcNo: 'WCG8', bearer: 'customer', amount: '400000' }, randomUUID())).status).toBe(201);
    await pool.query(`update dms_warranty_claims set approved_amount = 1000000 where dms_wc_no = 'WCG8'`);
    const r = await call('ketoan', 'POST', '/vf-ledger/warranty/WCG8/book', undefined, randomUUID());
    expect([r.status, r.body.booking?.approved]).toEqual([201, '600000']);
  });
});
