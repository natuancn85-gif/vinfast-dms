/** W40: các điểm trong bản kiểm toán Gemini vòng 2 (đợt W40) — chạy như người dùng thật qua HTTP. */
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

describe.skipIf(!TEST_DB_URL)('W40: sửa theo kiểm toán Gemini vòng 2', () => {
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
    const h = await hashPassword('matkhau-w40-2');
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
    for (const n of ['thungan', 'quanly', 'chu', 'thukho']) {
      const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: n, password: 'matkhau-w40-2' }) });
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

  it('1. Xuất hủy / xuất dùng nội bộ: sổ tiền giảm giá trị hàng tồn đúng bằng sổ kho, đối ứng chi phí đại lý chịu', async () => {
    const inv0 = new Decimal(await acct('inventory'));
    const r = await call('quanly', 'POST', '/inventory/issues', { warehouseId: wh, kind: 'scrap', reason: 'hỏng do ẩm', lines: [{ productCode: 'PT-W40-C', qty: '2' }] }, randomUUID());
    expect(r.status).toBe(201);
    expect(new Decimal(await acct('inventory')).minus(inv0).toFixed(0)).toBe('-400000');
    expect(await acct('dealer_expense')).toBe('400000');
  });

  it('2. Bảng giá chép từ giá chung: hàng vài trăm đồng không thành 0đ', async () => {
    const b = await call('chu', 'POST', '/catalog/price-books', { name: 'Bán buôn ốc W40', copyPct: 5, branchIds: [env.hb.branchId] });
    expect(b.status).toBe(201);
    const row = (await pool.query(`select i.price from price_book_items i join items x on x.id = i.item_id where i.book_id = $1 and x.product_code = 'PT-W40-OC'`, [b.body.id])).rows[0];
    expect(row.price).toBe('420');
  });

  it('3. Thu ngân tự lập phiếu chi trả NCC: phải xin quản lý duyệt; quản lý tự làm được', async () => {
    const sup = await call('quanly', 'POST', '/suppliers', { name: 'NCC giả W40' });
    expect(sup.status).toBe(201);
    expect((await call('quanly', 'POST', '/receiving/manual', { warehouseId: wh, supplier: 'NCC giả W40', supplierId: sup.body.id, lines: [{ productCode: 'PT-W40-C', qty: '2', unitCost: '200000' }] }, randomUUID())).status).toBe(201);
    const r = await call('thungan', 'POST', '/cash/vouchers', { kind: 'supplier_pay', supplierId: sup.body.id, method: 'bank', amount: '100000', bankRef: 'CKW40NCC01' }, randomUUID());
    expect(r.body.code).toBe('SUPPLIER_PAY_NEEDS_APPROVAL');
    expect((await call('quanly', 'POST', '/cash/vouchers', { kind: 'supplier_pay', supplierId: sup.body.id, method: 'bank', amount: '100000', bankRef: 'CKW40NCC02' }, randomUUID())).status).toBe(201);
  });

  it('4. Đơn trả bằng chuyển khoản: trả hàng không hoàn tiền mặt được (không rút két)', async () => {
    const saleId = randomUUID();
    expect((await call('thungan', 'POST', '/pos/sales', { warehouseId: wh, lines: [{ productCode: 'PT-W40-C', qty: '1' }], payments: [{ method: 'bank', amount: '300000', ref: 'FT26W40RET1' }] }, saleId)).status).toBe(201);
    await call('quanly', 'POST', '/cash/vouchers', { kind: 'other_in', method: 'cash', amount: '1000000', note: 'bỏ tiền lẻ vào két' }, randomUUID());
    const r = await call('quanly', 'POST', `/pos/sales/${saleId}/return`, { lines: [{ productCode: 'PT-W40-C', qty: '1' }], method: 'cash', reason: 'khách trả' }, randomUUID());
    expect(r.body.code).toBe('RETURN_CASH_TOO_MUCH');
    const ok = await call('quanly', 'POST', `/pos/sales/${saleId}/return`, { lines: [{ productCode: 'PT-W40-C', qty: '1' }], method: 'bank', bankRef: 'FT26W40RET2', reason: 'khách trả' }, randomUUID());
    expect(ok.body).toMatchObject({ duplicate: false });
  });

  it('5. Sửa hình thức chuyển khoản → tiền mặt: dòng đảo giữ tài khoản ngân hàng gốc (số dư từng tài khoản đúng)', async () => {
    const acc = await call('chu', 'POST', '/bank-accounts', { bankName: 'Ngân hàng Giả W40', accountNo: '0004440001', accountName: 'Cua hang gia', isDefault: true });
    expect(acc.status).toBe(201);
    const saleId = randomUUID();
    expect((await call('thungan', 'POST', '/pos/sales', { warehouseId: wh, lines: [{ productCode: 'PT-W40-C', qty: '1' }], payments: [{ method: 'bank', amount: '300000', ref: 'FT26W40ACC1' }] }, saleId)).status).toBe(201);
    const pay = (await pool.query(`select p.id, p.bank_account_id from payments p join retail_sales s on s.doc_id = p.doc_id where s.id = $1`, [saleId])).rows[0];
    expect(pay.bank_account_id).toBe(acc.body.id);
    expect((await call('quanly', 'POST', `/cash/payments/${pay.id}/fix`, { method: 'cash', reason: 'khách đưa tiền mặt' }, randomUUID())).status).toBe(201);
    const rows = (await pool.query(`select direction, method, bank_account_id from payments where source = 'method_fix' and ref_id = $1 order by direction`, [pay.id])).rows;
    expect(rows).toEqual([
      { direction: 'in', method: 'cash', bank_account_id: null },
      { direction: 'out', method: 'bank', bank_account_id: acc.body.id },
    ]);
  });
});
