/** W15: các điểm thật trong bản kiểm toán thứ bảy của Gemini — chạy như người dùng thật qua HTTP. */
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

describe.skipIf(!TEST_DB_URL)('W15: sửa theo kiểm toán Gemini lần 7', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let base: string;
  let env: Awaited<ReturnType<typeof freshDb>>;
  const tokens: Record<string, string> = {};
  let wh = '';
  let company = '';
  let cust = '';
  const VIN_A = 'RLLW15TEST0000001';
  const VIN_STUB = 'RLLW15STUB0000001';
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



  const lastCount = async () => String(Math.round(Number((await pool.query(`select counted_cash c from cash_shifts where branch_id = $1 and counted_cash is not null order by closed_at desc limit 1`, [env.hb.branchId])).rows[0]?.c ?? 0)));

  it('10 + 4. W20: thu ngân đếm mù (không thấy số phải có), quản lý thấy; két chung: so với người kết ca trước', async () => {
    expect((await call('thungan', 'GET', '/cash/shifts/mine')).body.expectedCash).toBeNull();
    expect((await call('quanly', 'GET', '/cash/shifts/mine')).body.expectedCash).toBe('10000000');
    expect((await call('thungan', 'POST', '/cash/shifts/close', { countedCash: '10000000' })).body.status).toBe('closed');
    // 4. Két chung (anh chốt): người sau so với số người trước để lại; mở ít hơn phải ghi lý do và chủ duyệt (quá 2 triệu).
    const r = await call('thungan2', 'POST', '/cash/shifts', { openingCash: '0' }, randomUUID());
    expect([r.body.code, r.body.lastCounted]).toEqual(['SHIFT_OPENING_GAP', '10000000']);
    const r2 = await call('thungan2', 'POST', '/cash/shifts', { openingCash: '0', note: 'không thấy tiền' }, randomUUID());
    expect([r2.body.code, r2.body.approval.level]).toEqual(['SHIFT_OPEN_GAP_NEEDS_APPROVAL', 'owner']);
    expect((await call('thungan2', 'POST', '/cash/shifts', { openingCash: '10000000' }, randomUUID())).status).toBe(201);
  });

  it('1. Cho đếm lại ca lệch lớn: theo mức duyệt (quá 2 triệu cần chủ), để lại cảnh báo đỏ', async () => {
    const closed = await call('thungan2', 'POST', '/cash/shifts/close', { countedCash: '5000000' });
    expect([closed.body.status, closed.body.diff]).toEqual(['pending_approval', '-5000000']);
    expect((await call('quanly', 'POST', `/cash/shifts/${closed.body.id}/recount`, { reason: 'đếm nhầm' })).body.code).toBe('NEEDS_OWNER_APPROVAL');
    expect((await call('chu', 'POST', `/cash/shifts/${closed.body.id}/recount`, { reason: 'đếm lại cho chắc' })).body.status).toBe('open');
    const al = (await pool.query(`select message from alerts where code = 'SHIFT_REOPENED' and resolved_at is null`)).rows;
    expect(al).toHaveLength(1);
    expect(al[0].message).toContain('-5000000');
    expect((await call('thungan2', 'POST', '/cash/shifts/close', { countedCash: '10000000' })).body.status).toBe('closed');
  });

  it('2 + 6. Mã chuyển khoản thêm gạch / dấu cách vẫn là trùng; mã trùng số phiếu nộp ngân hàng bị chặn', async () => {
    expect((await call('thungan', 'POST', '/cash/shifts', { openingCash: await lastCount() }, randomUUID())).status).toBe(201);
    const pay = (ref: string) => call('thungan', 'POST', '/pos/sales', { warehouseId: wh, lines: [{ productCode: 'PT-B', qty: '1' }], payments: [{ method: 'bank', amount: '100000', ref }] }, randomUUID());
    expect((await pay('FT26123456')).status).toBe(201);
    expect((await pay('FT26-123 456')).body.code).toBe('BANK_REF_USED');
    const dep = await call('chu', 'POST', '/cash/vouchers', { kind: 'deposit_bank', amount: '100000', bankRef: 'NOP26888999', note: 'nộp' }, randomUUID());
    expect(dep.status).toBe(201);
    expect((await pay('NOP26-888999')).body.code).toBe('BANK_REF_USED');
    expect((await call('chu', 'POST', '/cash/vouchers', { kind: 'deposit_bank', amount: '100000', bankRef: 'FT26 123456', note: 'nộp' }, randomUUID())).body.code).toBe('BANK_REF_USED');
  });

  it('3. Quản lý bộ phận (có quyền duyệt, không phụ trách quỹ) tự lập phiếu chi lớn: không tự duyệt', async () => {
    expect((await call('qlxuong', 'POST', '/cash/shifts', { openingCash: await lastCount() }, randomUUID())).status).toBe(201);
    const r = await call('qlxuong', 'POST', '/cash/vouchers', { kind: 'expense', amount: '600000', method: 'bank', bankRef: 'FT26W15QLX1', note: 'mua dụng cụ' }, randomUUID());
    expect(r.body.code).toBe('EXPENSE_NEEDS_APPROVAL');
    const ask = await call('qlxuong', 'POST', '/approvals/requests', r.body.approval, randomUUID());
    expect(ask.status).toBe(201);
    // 11. Việc của tôi: quản lý bộ phận không thấy việc ngoài phần mình.
    const w = await call('qlxuong2', 'GET', '/my-work');
    expect(w.body.approvals ?? []).toEqual([]);
  });

  it('5. Hai người cùng thu nợ một khách: chỉ một phiếu qua', async () => {
    expect((await call('chu', 'POST', '/pos/sales', { warehouseId: wh, customerId: cust, lines: [{ productCode: 'PT-B', qty: '2' }], payments: [] }, randomUUID())).status).toBe(201);
    const [a, b] = await Promise.all(
      ['thungan', 'quanly'].map((u) => call(u, 'POST', '/cash/vouchers', { kind: 'debt', customerId: cust, amount: '200000', method: 'cash' }, randomUUID())),
    );
    expect([a!.status, b!.status].sort()).toEqual([201, 400]);
    expect([a!.body.code, b!.body.code]).toContain('DEBT_OVERPAID');
    expect((await pool.query(`select coalesce(sum(amount),0)::text s from money_ledger where account = 'ar_customer' and partner = $1`, [cust])).rows[0].s).toBe('0');
  });

  it('7. Cảnh báo đỏ chỉ tạm ẩn một lần (chủ đại lý mới cho ẩn tiếp); đang ẩn vẫn lên báo sáng', async () => {
    const id = (await pool.query(`insert into alerts (branch_id, code, ref_id, message) values ($1, 'VEH_DMS_NOT_IN_STOCK', 'RLLW15RED00000001', 'xe lệch') returning id`, [env.hb.branchId])).rows[0].id;
    expect((await call('quanly', 'POST', `/alerts/${id}/snooze`, { days: 3, text: 'đang xử lý' })).status).toBe(201);
    expect((await call('quanly', 'POST', `/alerts/${id}/snooze`, { days: 3, text: 'đang xử lý tiếp' })).body.code).toBe('ALERT_SNOOZE_AGAIN');
    expect((await call('chu', 'POST', `/alerts/${id}/snooze`, { days: 3, text: 'chủ cho ẩn' })).status).toBe(201);
    const m = await call('chu', 'GET', '/reports/morning');
    expect(m.body.text).toContain('Cảnh báo đỏ đang tạm ẩn: 1.');
  });
});
