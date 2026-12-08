/** W22: các điểm trong bản kiểm toán thứ mười bốn của Gemini — chạy như người dùng thật qua HTTP. */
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

describe.skipIf(!TEST_DB_URL)('W22: sửa theo kiểm toán Gemini lần 14', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let base: string;
  let env: Awaited<ReturnType<typeof freshDb>>;
  const tokens: Record<string, string> = {};
  let wh = '';
  let company = '';
  let cust = '';
  const VIN_A = 'RLLW16TEST0000001';
  const VIN_STUB = 'RLLW16STUB0000001';
  const start = new Date(Date.now() - 60_000);

  beforeAll(async () => {
    env = await freshDb();
    pool = env.pool;
    process.env.DATABASE_URL = TEST_DB_URL;
    process.env.AUTH_SECRET = 's'.repeat(40);
    const h = await hashPassword('matkhau-gia-1');
    // Vai trò tự đặt: quản lý xưởng có quyền duyệt nhưng không phụ trách quỹ.
    await pool.query(`insert into roles (code, name, permissions) values ('ql_xuong', 'Quản lý xưởng', array['approve.manager','docs.view','workshop.ro.manage','alerts.view','cash.collect'])`);
    // Vai trò tự đặt có quyền duyệt mức chủ nhưng mã vai trò không phải 'owner'.
    await pool.query(`insert into roles (code, name, permissions) values ('pgd', 'Phó giám đốc', array['approve.owner','approve.manager','money.view','cash.collect','alerts.view','alerts.resolve','docs.view','sales.manage'])`);
    for (const [user, role, both] of [
      ['thungan', 'cashier', false],
      ['thungan2', 'cashier', false],
      ['thungan3', 'cashier', false],
      ['qlxuong', 'ql_xuong', false],
      ['qlxuong2', 'ql_xuong', false],
      ['quanly', 'manager', false],
      ['quanly2', 'manager', false],
      ['chu', 'owner', true],
      ['thukho', 'warehouse', false],
      ['covan', 'service_advisor', false],
      ['pgd', 'pgd', false],
      ['ketoan', 'accountant', false],
    ] as const) {
      const u = await pool.query(`insert into users (username, full_name, password_hash, must_change_password) values ($1, $1, $2, false) returning id`, [user, h]);
      for (const b of both ? [env.hb.branchId, env.kb.branchId] : [env.hb.branchId]) await pool.query(`insert into user_branch_roles select $1, $2, id from roles where code = $3`, [u.rows[0].id, b, role]);
    }
    wh = (await pool.query(`select id from warehouses where branch_id = $1 and kind = 'main'`, [env.hb.branchId])).rows[0].id;
    company = (await pool.query(`select company_id from branches where id = $1`, [env.hb.branchId])).rows[0].company_id;
    for (const [kind, code, price, tracking] of [
      ['part', 'PT-A', '200000', 'qty'],
      ['part', 'PT-B', '100000', 'qty'],
      ['labor', 'CV-BAODUONG', '500000', 'qty'],
      ['part', 'PT-KHONGGIA', '', 'qty'],
      ['vehicle', 'XE-TEST', '30000000', 'serial'],
    ]) {
      const it = await pool.query(`insert into items (company_id, kind, product_code, name, tracking, source) values ($1, $2, $3, $3, $4, 'manual') returning id`, [company, kind, code, tracking]);
      if (price) await pool.query(`insert into item_prices (item_id, kind, price, effective_from, source) values ($1, 'retail', $2, now() - interval '1 day', 'manual')`, [it.rows[0].id, price]);
    }
    await new PostingEngine(env.db).post({
      id: randomUUID(),
      docType: 'OB',
      branchId: env.hb.branchId,
      createdBy: null,
      money: [],
      stock: [
        { warehouseId: wh, itemKind: 'part', productCode: 'PT-A', qty: new Decimal(100), value: new Decimal(12_000_000) },
        { warehouseId: wh, itemKind: 'part', productCode: 'PT-B', qty: new Decimal(100), value: new Decimal(6_000_000) },
        { warehouseId: wh, itemKind: 'part', productCode: 'PT-KHONGGIA', qty: new Decimal(10), value: new Decimal(500_000) },
        { warehouseId: wh, itemKind: 'vehicle', productCode: 'XE-TEST', serial: VIN_A, qty: new Decimal(1), value: new Decimal(25_000_000) },
      ],
    });
    const { AppModule } = await import('../../../app.module.js');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost') + '/api/v1';
    for (const n of ['thungan', 'thungan2', 'thungan3', 'qlxuong', 'qlxuong2', 'quanly', 'quanly2', 'chu', 'thukho', 'covan', 'pgd', 'ketoan']) {
      const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: n, password: 'matkhau-gia-1' }) });
      tokens[n] = ((await r.json()) as { token: string }).token;
    }
    for (const u of ['thungan', 'quanly', 'chu']) await call(u, 'POST', '/cash/shifts', { openingCash: '10000000' }, randomUUID());
    cust = (await call('thungan', 'POST', '/customers', { name: 'Khách giả', phone: '0912345678' })).body.id;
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
  const expectedOf = async (user: string) => (await call('quanly', 'GET', '/cash/shifts')).body.find((s: any) => s.cashier === user && s.status === 'open')?.expectedCash;
  const payBank = (ref: string, customerId?: string, branch = env.hb.branchId, user = 'thungan') =>
    call(user, 'POST', '/pos/sales', { warehouseId: wh, customerId, lines: [{ productCode: 'PT-B', qty: '1' }], payments: [{ method: 'bank', amount: '100000', ref }] }, randomUUID(), branch);




  const uid = async (u: string) => (await pool.query(`select id from users where username = $1`, [u])).rows[0].id;


  const payOf = async (docNo: string) => (await pool.query(`select p.id from payments p join documents d on d.id = p.doc_id where d.doc_no = $1`, [docNo])).rows[0].id;

  it('1. Lệnh xưởng: giảm số lượng mà giữ nguyên tiền giảm → phải duyệt (không lách duyệt giảm giá)', async () => {
    const ro = await call('covan', 'POST', '/workshop/repair-orders', { vin: 'RLLW22RO000000001', customerId: cust, lines: [{ lineType: 'labor', productCode: 'CV-BAODUONG', qty: '10', discount: '500000' }] }, randomUUID());
    expect(ro.status).toBe(201);
    const id = ro.body.ro?.id ?? ro.body.id;
    const v0 = (await call('covan', 'GET', `/workshop/repair-orders/${id}`)).body.linesVersion;
    const a = await call('covan', 'PUT', `/workshop/repair-orders/${id}/lines`, { lines: [{ lineType: 'labor', productCode: 'CV-BAODUONG', qty: '1', discount: '500000' }], baseVersion: v0 });
    expect(a.body.code).toBe('DISCOUNT_NEEDS_APPROVAL');
    // Giảm số lượng, tiền giảm giảm theo: không cần duyệt. Nhân đôi dòng cũ: dòng thứ hai phải duyệt.
    expect((await call('covan', 'PUT', `/workshop/repair-orders/${id}/lines`, { lines: [{ lineType: 'labor', productCode: 'CV-BAODUONG', qty: '5', discount: '250000' }], baseVersion: v0 })).status).toBe(200);
    const v1 = (await call('covan', 'GET', `/workshop/repair-orders/${id}`)).body.linesVersion;
    const dup = [{ lineType: 'labor', productCode: 'CV-BAODUONG', qty: '5', discount: '250000' }, { lineType: 'labor', productCode: 'CV-BAODUONG', qty: '1', discount: '250000' }];
    expect((await call('covan', 'PUT', `/workshop/repair-orders/${id}/lines`, { lines: dup, baseVersion: v1 })).body.code).toBe('DISCOUNT_NEEDS_APPROVAL');
  });

  it('2 + 8 + 11. Hủy đơn xe đã sửa tiền mặt → chuyển khoản: hoàn qua ngân hàng (có mã chuyển trả), không rút két; bấm lại cùng khóa → kết quả cũ', async () => {
    const s = await call('thungan', 'POST', '/vehicle-sales', { customerId: cust, productCode: 'XE-TEST', model: 'Test', batteryService: 'Thuê pin', payments: [{ method: 'cash', amount: '2000000' }] }, randomUUID());
    expect(s.status).toBe(201);
    const pay = (await pool.query(`select id from payments where ref_id = $1 and source = 'vehicle_sale'`, [s.body.sale.id])).rows[0].id;
    expect((await call('quanly', 'POST', `/cash/payments/${pay}/fix`, { method: 'bank', bankRef: 'FT26W22FIX01', reason: 'khách đã chuyển khoản' }, randomUUID())).status).toBe(201);
    expect((await call('quanly', 'POST', `/vehicle-sales/${s.body.sale.id}/cancel`, { reason: 'khách hủy', refund: true }, randomUUID())).body.code).toBe('REFUND_BANK_REF_REQUIRED');
    const key = randomUUID();
    const c = await call('quanly', 'POST', `/vehicle-sales/${s.body.sale.id}/cancel`, { reason: 'khách hủy', refund: true, refundBankRef: 'FT26W22HOAN1' }, key);
    expect(c.status).toBe(201);
    expect((await pool.query(`select method, amount::text a, bank_ref r from payments where ref_id = $1 and source = 'vehicle_refund'`, [s.body.sale.id])).rows).toEqual([{ method: 'bank', a: '2000000', r: 'FT26W22HOAN1' }]);
    const again = await call('quanly', 'POST', `/vehicle-sales/${s.body.sale.id}/cancel`, { reason: 'khách hủy', refund: true, refundBankRef: 'FT26W22HOAN1' }, key);
    expect([again.status, again.body.duplicate, again.body.refundDocNo]).toEqual([201, true, c.body.refundDocNo]);
  });

  it('4. Lỗi "két không đủ tiền" không nói số tiền đang có trong két (đếm mù)', async () => {
    const r = await call('thungan', 'POST', '/cash/vouchers', { kind: 'deposit_bank', amount: '999999999', note: 'thử', bankRef: 'FT26W22NOP01' }, randomUUID());
    expect(r.body.code).toBe('DEPOSIT_OVER_CASH');
    expect(r.body.message).not.toMatch(/chỉ có/);
    expect(r.body.message).not.toContain('10000000');
  });

  it('5 + 11. Hủy đơn quầy trả tiền mặt: không quá tiền trong két người hủy; bấm lại cùng khóa → kết quả cũ', async () => {
    const s = await call('thungan', 'POST', '/pos/sales', { warehouseId: wh, lines: [{ productCode: 'PT-A', qty: '1' }], payments: [{ method: 'cash', amount: '200000' }] }, randomUUID());
    expect(s.status).toBe(201);
    const id = s.body.sale.id;
    await call('quanly2', 'POST', '/cash/shifts', { openingCash: '10000000', note: 'két chung, nhận lại từ ca trước' }, randomUUID());
    await pool.query(`update cash_shifts set opening_cash = 50000 where user_id = (select id from users where username = 'quanly2') and status = 'open'`);
    expect((await call('quanly2', 'POST', `/pos/sales/${id}/cancel`, { reason: 'khách đổi ý' }, randomUUID())).body.code).toBe('CASH_NOT_ENOUGH');
    const key = randomUUID();
    const c = await call('quanly', 'POST', `/pos/sales/${id}/cancel`, { reason: 'khách đổi ý' }, key);
    expect(c.status).toBe(201);
    const again = await call('quanly', 'POST', `/pos/sales/${id}/cancel`, { reason: 'khách đổi ý' }, key);
    expect([again.status, again.body.duplicate, again.body.docNo]).toEqual([201, true, c.body.docNo]);
  });

  it('12 + 14. Gợi ý đặt tính phụ tùng lệnh xưởng đang chờ; phiếu đặt không tự khớp → chọn PO trong file POSO để ghép', async () => {
    await pool.query(`insert into dms_minmax (branch_id, product_code, reorder_point, max_qty, on_order_qty, suggested_order_qty) values ($1, 'PT-B', 95, 120, 0, 0)`, [env.hb.branchId]);
    const before = (await call('quanly', 'GET', '/purchasing/suggestions')).body.find((x: any) => x.productCode === 'PT-B');
    expect(before).toBeUndefined();
    const ro = await call('covan', 'POST', '/workshop/repair-orders', { vin: 'RLLW22RO000000002', customerId: cust, lines: [{ lineType: 'part', productCode: 'PT-B', qty: '8' }] }, randomUUID());
    expect(ro.status).toBe(201);
    const after = (await call('quanly', 'GET', '/purchasing/suggestions')).body.find((x: any) => x.productCode === 'PT-B');
    expect(after).toBeDefined();

    const oid = randomUUID();
    await pool.query(`insert into purchase_orders (id, branch_id, status, order_type, exported_at) values ($1, $2, 'exported', 'reserve', now() - interval '1 day')`, [oid, env.hb.branchId]);
    await pool.query(`insert into dms_poso_lines (branch_id, dms_po_no, line_key, dms_created_at, product_code, qty_ordered) values ($1, 'POW22GIA01', '1', now(), 'PT-B', 7)`, [env.hb.branchId]);
    const c = await call('quanly', 'GET', `/purchasing/orders/${oid}/po-candidates`);
    expect(c.body.map((p: any) => p.dmsPoNo)).toEqual(['POW22GIA01']);
    expect((await call('quanly', 'POST', `/purchasing/orders/${oid}/link`, { dmsPoNo: 'POKHONGCO' })).body.code).toBe('PO_NOT_IN_DMS');
    const l = await call('quanly', 'POST', `/purchasing/orders/${oid}/link`, { dmsPoNo: 'POW22GIA01' });
    expect([l.status, l.body.order.status, l.body.order.dmsPoNo]).toEqual([201, 'matched', 'POW22GIA01']);
    expect((await call('quanly', 'GET', `/purchasing/orders/${oid}/po-candidates`)).body).toEqual([]);
  });
});
