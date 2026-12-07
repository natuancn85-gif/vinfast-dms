/** W20: các điểm trong bản kiểm toán thứ mười hai của Gemini — chạy như người dùng thật qua HTTP. */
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

describe.skipIf(!TEST_DB_URL)('W20: sửa theo kiểm toán Gemini lần 12', () => {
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

  it('3. Thu ngân đếm mù: không thấy số tiền phải có trong két trước khi kết ca', async () => {
    expect((await call('thungan', 'GET', '/cash/shifts/mine')).body.expectedCash).toBeNull();
    expect((await call('quanly', 'GET', '/cash/shifts/mine')).body.expectedCash).toBe('10000000');
  });

  it('4. Sửa khoản thu tiền mặt thành chuyển khoản → cảnh báo đỏ cho chủ / kế toán soát sao kê', async () => {
    const s = await call('thungan', 'POST', '/pos/sales', { warehouseId: wh, lines: [{ productCode: 'PT-B', qty: '1' }], payments: [{ method: 'cash', amount: '100000' }] }, randomUUID());
    expect(s.status).toBe(201);
    const fix = await call('quanly', 'POST', `/cash/payments/${await payOf(s.body.docNo ?? s.body.sale.docNo)}/fix`, { method: 'bank', bankRef: 'FT26W20FIX01', reason: 'khách nói đã chuyển' }, randomUUID());
    expect(fix.status).toBe(201);
    const a = (await pool.query(`select message from alerts where code = 'PAYMENT_FIXED_TO_BANK' and resolved_at is null`)).rows;
    expect(a).toEqual([{ message: expect.stringContaining('FT26W20FIX01') }]);
  });

  it('8. Hai người cùng sửa dòng lệnh sửa chữa: người lưu sau (bản cũ) bị báo, không xóa dòng người kia', async () => {
    const ro = await call('covan', 'POST', '/workshop/repair-orders', { vin: 'RLLW20RO000000001', customerId: cust, lines: [{ lineType: 'part', productCode: 'PT-A', qty: '1' }] }, randomUUID());
    expect(ro.status).toBe(201);
    const id = ro.body.ro?.id ?? ro.body.id;
    const v0 = (await call('covan', 'GET', `/workshop/repair-orders/${id}`)).body.linesVersion;
    const a = await call('covan', 'PUT', `/workshop/repair-orders/${id}/lines`, { lines: [{ lineType: 'part', productCode: 'PT-A', qty: '1' }, { lineType: 'labor', productCode: 'CV-BAODUONG', qty: '1' }], baseVersion: v0 });
    expect([a.status, a.body.code, a.body.message]).toEqual([200, undefined, undefined]);
    const b = await call('covan', 'PUT', `/workshop/repair-orders/${id}/lines`, { lines: [{ lineType: 'part', productCode: 'PT-A', qty: '1' }, { lineType: 'part', productCode: 'PT-B', qty: '1' }], baseVersion: v0 });
    expect([b.status, b.body.code]).toEqual([409, 'RO_LINES_CHANGED']);
    expect((await call('covan', 'GET', `/workshop/repair-orders/${id}`)).body.lines.map((l: any) => l.productCode).sort()).toEqual(['CV-BAODUONG', 'PT-A']);
  });

  it('10. Mật khẩu tạm chưa đổi: máy chủ chặn mọi việc khác (tải lại trang không lách được)', async () => {
    await pool.query(`update users set must_change_password = true where username = 'thukho'`);
    expect((await call('thukho', 'GET', '/inventory/transfers')).body.code).toBe('PASSWORD_CHANGE_REQUIRED');
    const me = await call('thukho', 'GET', '/auth/me');
    expect([me.status, me.body.mustChangePassword]).toEqual([200, true]);
    await pool.query(`update users set must_change_password = false where username = 'thukho'`);
    expect((await call('thukho', 'GET', '/inventory/transfers')).status).toBe(200);
  });
});
