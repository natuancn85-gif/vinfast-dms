/** W16: các điểm thật trong bản kiểm toán thứ tám của Gemini — chạy như người dùng thật qua HTTP. */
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

describe.skipIf(!TEST_DB_URL)('W16: sửa theo kiểm toán Gemini lần 8', () => {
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
    for (const n of ['thungan', 'thungan2', 'thungan3', 'qlxuong', 'qlxuong2', 'quanly', 'quanly2', 'chu', 'thukho', 'covan']) {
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

  it('1. Két chung: mở ca NHIỀU tiền hơn người trước để lại cũng cần quản lý xác nhận', async () => {
    expect((await call('thungan', 'POST', '/cash/shifts/close', { countedCash: '10000000' })).body.status).toBe('closed');
    const r = await call('thungan2', 'POST', '/cash/shifts', { openingCash: '12000000', note: 'bỏ thêm tiền lẻ' }, randomUUID());
    expect([r.body.code, r.body.approval?.summary]).toEqual(['SHIFT_OPEN_GAP_NEEDS_APPROVAL', expect.stringContaining('thêm 2000000đ')]);
    expect((await call('thungan2', 'POST', '/cash/shifts', { openingCash: '10000000' }, randomUUID())).status).toBe(201);
  });

  it('3. Mã của phiếu đã hủy không chặn nhầm khách khác; một mã cho nhiều phiếu của cùng khách thì báo kế toán', async () => {
    const custB = (await call('thungan', 'POST', '/customers', { name: 'Khách giả B', phone: '0912000888' })).body.id;
    const sale = (customerId: string) =>
      call('thungan2', 'POST', '/pos/sales', { warehouseId: wh, customerId, lines: [{ productCode: 'PT-B', qty: '1' }], payments: [{ method: 'bank', amount: '100000', ref: 'FT26W16SPL1' }] }, randomUUID());
    const a = await sale(cust);
    expect(a.status).toBe(201);
    expect((await call('quanly', 'POST', `/pos/sales/${a.body.sale.id}/cancel`, { reason: 'khách đổi ý' }, randomUUID())).status).toBe(201);
    expect((await sale(custB)).status).toBe(201);
    expect((await sale(custB)).status).toBe(201);
    expect((await pool.query(`select count(*)::int n from alerts where code = 'BANK_REF_SPLIT' and ref_id = 'FT26W16SPL1'`)).rows[0].n).toBe(1);
  });

  it('5. Cảnh báo "cho đếm lại ca" chỉ chủ đại lý đóng; 11. không giao cảnh báo cho tài khoản đã khóa', async () => {
    const id = (await pool.query(`insert into alerts (branch_id, code, ref_id, message) values ($1, 'SHIFT_REOPENED', gen_random_uuid()::text, 'cho đếm lại') returning id`, [env.hb.branchId])).rows[0].id;
    expect((await call('quanly', 'POST', `/alerts/${id}/resolve`, { text: 'đã kiểm tra' })).body.code).toBe('ALERT_OWNER_CLOSES');
    await pool.query(`update users set active = false where username = 'thukho'`);
    expect((await call('quanly', 'POST', `/alerts/${id}/assign`, { userId: await uid('thukho') })).body.code).toBe('ALERT_ASSIGNEE_INVALID');
    expect((await call('chu', 'POST', `/alerts/${id}/resolve`, { text: 'chủ đã xem lại số đếm' })).status).toBe(201);
  });

  it('10. Tìm khách bằng đuôi số điện thoại; lưu được SĐT máy bàn 11 số', async () => {
    const found = (await call('thungan', 'GET', '/customers?q=5678')).body;
    expect(found.map((c: any) => c.id)).toContain(cust);
    const land = await call('thungan', 'POST', '/customers', { name: 'Công ty giả', phone: '0218 385 1234' });
    expect([land.status, land.body.phone]).toEqual([201, '02183851234']);
  });
});
