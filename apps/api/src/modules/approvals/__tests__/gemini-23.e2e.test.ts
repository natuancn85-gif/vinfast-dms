/** W40 — kiểm toán Gemini vòng 7: hủy đơn ghi nợ đã trả, bảng giá thêm chi nhánh, tiền VinFast vào tài khoản NH, giá vốn bảo hành chia đều. */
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

describe.skipIf(!TEST_DB_URL)('W40: Gemini vòng 7', () => {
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
    const h = await hashPassword('matkhau-w40-g7');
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
      const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: n, password: 'matkhau-w40-g7' }) });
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



  it('1. Hủy đơn quầy ghi nợ sau khi khách đã trả nợ: tiền khách thành tiền cọc, nợ không âm', async () => {
    const cust = (await call('quanly', 'POST', '/customers', { name: 'Khách giả G7', phone: '0912000777' })).body.id;
    expect((await call('quanly', 'POST', '/cash/shifts', { openingCash: '0' }, randomUUID())).status).toBe(201);
    const sale = await call('quanly', 'POST', '/pos/sales', { warehouseId: wh, customerId: cust, lines: [{ productCode: 'PT-W40-C', qty: '1' }], payments: [] }, randomUUID());
    expect([sale.status, sale.body?.message]).toEqual([201, undefined]);
    expect((await call('quanly', 'POST', '/cash/vouchers', { kind: 'debt', customerId: cust, amount: '300000', method: 'cash' }, randomUUID())).status).toBe(201);
    const c = await call('quanly', 'POST', `/pos/sales/${sale.body.sale.id}/cancel`, { reason: 'khách đổi ý' }, randomUUID());
    expect([c.status, c.body?.message]).toEqual([201, undefined]);
    const bal = async (a: string) => (await pool.query(`select coalesce(sum(amount),0)::text s from money_ledger where account = $1 and partner = $2`, [a, cust])).rows[0].s;
    expect([await bal('ar_customer'), await bal('customer_deposit')]).toEqual(['0', '-300000']);
  });

  it('2. Thêm chi nhánh áp dụng cho bảng giá: giá bảng phải qua mốc giá chi nhánh mới', async () => {
    await pool.query(`insert into user_branch_roles select u.id, $1, r.id from users u, roles r where u.username = 'quanly' and r.code = 'manager'`, [env.kb.branchId]);
    const it = (await pool.query(`select id from items where product_code = 'PT-W40-C'`)).rows[0].id;
    await pool.query(`insert into item_prices (item_id, kind, price, effective_from, source, branch_id) values ($1, 'retail', 1000000, now() - interval '40 days', 'manual', $2)`, [it, env.kb.branchId]);
    const b = await call('quanly', 'POST', '/catalog/price-books', { name: 'Bảng G7', branchIds: [env.hb.branchId] });
    expect(b.status).toBe(201);
    expect((await call('quanly', 'POST', `/catalog/price-books/${b.body.id}/prices`, { lines: [{ productCode: 'PT-W40-C', price: '290000' }] })).status).toBe(201);
    const up = await call('quanly', 'PATCH', `/catalog/price-books/${b.body.id}`, { branchIds: [env.hb.branchId, env.kb.branchId] });
    expect([up.status, up.body.code]).toEqual([403, 'PRICE_DROP_NEEDS_OWNER']);
  });

  it('W43 (Gemini H7): bảng giá so với giá cao nhất 30 ngày — hạ giá chung 10% rồi bảng giá hạ thêm 10% thì cần chủ', async () => {
    const co = (await pool.query(`select company_id from branches where id = $1`, [env.hb.branchId])).rows[0].company_id;
    const it = (await pool.query(`insert into items (company_id, kind, product_code, name, tracking, source) values ($1, 'part', 'PT-H7-DROP', 'PT-H7-DROP', 'qty', 'manual') returning id`, [co])).rows[0].id;
    await pool.query(`insert into item_prices (item_id, kind, price, effective_from, source) values ($1, 'retail', 1000000, now() - interval '5 days', 'manual'), ($1, 'retail', 900000, now() - interval '1 hour', 'manual')`, [it]);
    const b = await call('quanly', 'POST', '/catalog/price-books', { name: 'Bảng H7', branchIds: [env.hb.branchId] });
    const r = await call('quanly', 'POST', `/catalog/price-books/${b.body.id}/prices`, { lines: [{ productCode: 'PT-H7-DROP', price: '810000' }] });
    expect([r.status, r.body.code]).toEqual([403, 'PRICE_DROP_NEEDS_OWNER']);
  });

  it('3. VinFast chuyển khoản trả tiền: có dòng vào tài khoản ngân hàng; mã đó không dùng cho phiếu thu khách', async () => {
    const company = (await pool.query(`select company_id from branches where id = $1`, [env.hb.branchId])).rows[0].company_id;
    const acc = (await pool.query(`insert into bank_accounts (company_id, bank_name, account_no, account_name, is_default) values ($1, 'NH Giả', '0009998887', 'DAI LY GIA', true) returning id`, [company])).rows[0].id;
    const eng = new PostingEngine(env.db);
    const cl = await eng.post({ id: randomUUID(), docType: 'CL', branchId: env.hb.branchId, createdBy: null, stock: [], money: [{ account: 'ar_vf_dc', amount: new Decimal(2_000_000), dmsRef: 'DCG7' }, { account: 'revenue_vehicle', amount: new Decimal(-2_000_000) }] });
    await pool.query(`insert into claim_batches (id, branch_id, batch_no, status, up_to, total, sent_doc_id, send_count, dms_dc_no) values ($1, $2, 'DC-G7-01', 'sent', now()::date, 2000000, $3, 1, 'DCG7')`, [randomUUID(), env.hb.branchId, cl.doc.id]);
    const pay = await call('ketoan', 'POST', '/vf-payments', { kind: 'in', method: 'bank', bankRef: 'UNCG7VF0001', lines: [{ account: 'ar_vf_dc', ref: 'DCG7', amount: '500000' }] }, randomUUID());
    expect(pay.status).toBe(201);
    const sum = (await call('ketoan', 'GET', '/bank-accounts/summary')).body.find((x: any) => x.id === acc);
    expect(sum.moneyIn).toBe('500000');
    expect((await call('ketoan', 'GET', '/cash/bank/unreconciled')).body.some?.((x: any) => x.bankRef === 'UNCG7VF0001') ?? JSON.stringify((await call('ketoan', 'GET', '/cash/bank/unreconciled')).body).includes('UNCG7VF0001')).toBe(true);
    const s = await call('quanly', 'POST', '/pos/sales', { warehouseId: wh, lines: [{ productCode: 'PT-W40-C', qty: '1' }], payments: [{ method: 'bank', amount: '300000', ref: 'UNCG7VF0001' }] }, randomUUID());
    expect(s.body.code).toBe('BANK_REF_USED');
  });

  it('4. Một lệnh 2 ĐXBH, một bị duyệt thiếu: ghi sổ + quyết phần thiếu không chuyển quá giá vốn lệnh', async () => {
    const b = env.hb.branchId;
    const cust = (await call('quanly', 'POST', '/customers', { name: 'Khách BH G7', phone: '0912000888' })).body.id;
    const ro = (await pool.query(`insert into repair_orders (ro_no, branch_id, vin, opened_at, status, dms_ro_no, customer_id) values ('RO-G7', $1, 'RLHG7WTY00000001', now(), 'closed', 'LSCG7', $2) returning id`, [b, cust])).rows[0].id;
    await pool.query(
      `insert into repair_order_lines (ro_id, line_no, line_type, product_code, name, pay_type, qty, unit_price, discount, amount, vat_rate, qty_issued, qty_returned, cost)
       values ($1, 1, 'part', 'PT-W40-C', 'PT', 'warranty', 1, 1000000, 0, 1000000, 10, 1, 0, 1000000)`,
      [ro],
    );
    await pool.query(`insert into dms_warranty_claims (dms_wc_no, branch_id, dms_status, dms_ro_no, total_requested, approved_amount) values ('WCG7A', $1, 'Đã duyệt', 'LSCG7', 600000, 600000), ('WCG7B', $1, 'Đã duyệt', 'LSCG7', 400000, 200000)`, [b]);
    for (const w of ['WCG7A', 'WCG7B']) expect((await call('ketoan', 'POST', `/vf-ledger/warranty/${w}/book`, undefined, randomUUID())).status).toBe(201);
    const d = await call('quanly', 'POST', '/workshop/warranty/decisions', { roId: ro, dmsWcNo: 'WCG7B', bearer: 'dealer', amount: '200000' }, randomUUID());
    expect(d.status).toBe(201);
    const total = (await pool.query(`select (select coalesce(sum(cost),0) from wty_bookings where ro_id = $1) + (select coalesce(sum(cost),0) from wty_decisions where ro_id = $1) s`, [ro])).rows[0].s;
    expect(String(total)).toBe('1000000');
  });
});
