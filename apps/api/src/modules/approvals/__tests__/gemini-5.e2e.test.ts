/** W13: các điểm thật trong bản kiểm toán thứ năm của Gemini — chạy như người dùng thật qua HTTP. */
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

describe.skipIf(!TEST_DB_URL)('W13: sửa theo kiểm toán Gemini lần 5', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let base: string;
  let env: Awaited<ReturnType<typeof freshDb>>;
  const tokens: Record<string, string> = {};
  let wh = '';
  let company = '';
  let cust = '';
  const VIN_A = 'RLLW13TEST0000001';
  const VIN_STUB = 'RLLW13STUB0000001';
  const start = new Date(Date.now() - 60_000);

  beforeAll(async () => {
    env = await freshDb();
    pool = env.pool;
    process.env.DATABASE_URL = TEST_DB_URL;
    process.env.AUTH_SECRET = 's'.repeat(40);
    const h = await hashPassword('matkhau-gia-1');
    for (const [user, role, both] of [
      ['thungan', 'cashier', false],
      ['thungan2', 'cashier', false],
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
    for (const n of ['thungan', 'thungan2', 'quanly', 'quanly2', 'chu', 'thukho', 'covan']) {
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

  // W40 (anh chốt 08/12/2026): tiền cuối ca nộp kế toán, ca sau mở từ 0đ — mốc so tiền đầu ca là 0đ, không còn là số đếm ca trước.
  it('1. Tiền đầu ca khác 0đ: phải ghi lý do, quản lý duyệt, mở cảnh báo đỏ', async () => {
    expect((await call('thungan2', 'POST', '/cash/shifts', { openingCash: '1000000' }, randomUUID())).status).toBe(201);
    expect((await call('thungan2', 'POST', '/cash/shifts/close', { countedCash: '1000000' })).status).toBe(201);
    const bad = await call('thungan2', 'POST', '/cash/shifts', { openingCash: '400000' }, randomUUID());
    expect([bad.body.code, bad.body.lastCounted]).toEqual(['SHIFT_OPENING_GAP', '0']);
    // Mở ca có tiền (bỏ tiền lẻ vào két) → quản lý duyệt.
    const body = { openingCash: '400000', note: 'bỏ 400k tiền lẻ vào két' };
    const need = await call('thungan2', 'POST', '/cash/shifts', body, randomUUID());
    expect(need.body.code).toBe('SHIFT_OPEN_GAP_NEEDS_APPROVAL');
    const ask = await call('thungan2', 'POST', '/approvals/requests', need.body.approval, randomUUID());
    expect((await call('quanly', 'POST', `/approvals/requests/${ask.body.id}/decision`, { approve: true })).body.status).toBe('approved');
    const ok = await call('thungan2', 'POST', '/cash/shifts', { ...body, approvalId: ask.body.id }, randomUUID());
    expect(ok.status).toBe(201);
    const al = (await pool.query(`select message from alerts where code = 'SHIFT_OPENING_GAP' and message not like '%ca đầu tiên%'`)).rows;
    expect(al).toHaveLength(1);
    expect(al[0].message).toContain('bỏ 400k tiền lẻ vào két');
    // Đóng lại (tiền nộp kế toán), mở từ 0đ: không cần lý do, không thêm cảnh báo.
    expect((await call('thungan2', 'POST', '/cash/shifts/close', { countedCash: '400000' })).status).toBe(201);
    expect((await call('thungan2', 'POST', '/cash/shifts', { openingCash: '0' }, randomUUID())).status).toBe(201);
    expect((await pool.query(`select count(*)::int n from alerts where code = 'SHIFT_OPENING_GAP' and message not like '%ca đầu tiên%'`)).rows[0].n).toBe(1);
  });

  it('2. Quản lý hạ giá quá 10% so với giá cao nhất 30 ngày cần chủ; hạ rồi nâng lại vẫn tính', async () => {
    const id = (await pool.query(`select id from items where product_code = 'PT-A'`)).rows[0].id;
    const set = (u: string, price: string) => call(u, 'POST', `/catalog/items/${id}/prices`, { price, branchOnly: true }, randomUUID());
    expect((await set('quanly', '185000')).status).toBe(201); // −7,5%: được
    const drop = await set('quanly', '150000');
    expect([drop.status, drop.body.code]).toEqual([403, 'PRICE_DROP_NEEDS_OWNER']);
    // Hạ từng bước nhỏ cũng không lách được: so với giá cao nhất 30 ngày (200000).
    expect((await set('quanly', '175000')).body.code).toBe('PRICE_DROP_NEEDS_OWNER');
    const bulk = await call('quanly', 'POST', '/catalog/items/prices/bulk', { branchOnly: true, lines: [{ productCode: 'PT-A', price: '100000' }] }, randomUUID());
    expect(bulk.body.code).toBe('PRICE_DROP_NEEDS_OWNER');
    expect((await set('chu', '150000')).status).toBe(201);
  });

  it('3. Chi tiền mặt quá số đang có trong két: chặn', async () => {
    const till = new Decimal(await expectedOf('chu'));
    const r = await call('chu', 'POST', '/cash/vouchers', { kind: 'expense', amount: till.plus(1).toFixed(0), method: 'cash', note: 'chi quá két' }, randomUUID());
    expect(r.body.code).toBe('CASH_NOT_ENOUGH');
  });

  it('4. Sửa phiếu chi tiền mặt thành chuyển khoản: mã giao dịch đã dùng thì chặn', async () => {
    expect((await payBank('FT26W13USED1')).status).toBe(201);
    const pc = await call('quanly', 'POST', '/cash/vouchers', { kind: 'expense', amount: '50000', method: 'cash', note: 'mua nước' }, randomUUID());
    expect(pc.status).toBe(201);
    const payId = (await pool.query(`select p.id from payments p join documents d on d.id = p.ref_id where d.doc_no = $1`, [pc.body.docNo])).rows[0]?.id
      ?? (await pool.query(`select id from payments where source = 'expense' and note = 'mua nước'`)).rows[0].id;
    const fix = await call('chu', 'POST', `/cash/payments/${payId}/fix`, { method: 'bank', bankRef: 'FT26W13USED1', reason: 'thật ra chuyển khoản' }, randomUUID());
    expect(fix.body.code).toBe('BANK_REF_USED');
  });

  it('5. Thu chuyển khoản rồi sửa thành tiền mặt: cả dòng gốc và dòng đảo không còn trong "chưa khớp sao kê"', async () => {
    const s = await payBank('FT26W13FIX01');
    const payId = (await pool.query(`select id from payments where ref_id = $1`, [s.body.sale.id])).rows[0].id;
    const listed = async () => (await call('quanly', 'GET', '/cash/bank/unreconciled')).body.filter((r: any) => r.bankRef === 'FT26W13FIX01');
    expect(await listed()).toHaveLength(1);
    expect((await call('quanly', 'POST', `/cash/payments/${payId}/fix`, { method: 'cash', reason: 'khách đưa tiền mặt' }, randomUUID())).status).toBe(201);
    expect(await listed()).toHaveLength(0);
  });

  it('7. Nợ khách: chi nhánh không có phát sinh thì không hiện; "nợ từ" tính sau lần cuối hết nợ', async () => {
    const c2 = (await call('thungan', 'POST', '/customers', { name: 'Khách nợ giả', phone: '0912000777' })).body.id;
    const debt = async (branch: string) => (await call('chu', 'GET', '/cash/customer-debts', undefined, undefined, branch)).body.find((d: any) => d.customerId === c2);
    const sale = () => call('chu', 'POST', '/pos/sales', { warehouseId: wh, customerId: c2, lines: [{ productCode: 'PT-B', qty: '1' }], payments: [] }, randomUUID());
    expect((await sale()).status).toBe(201);
    expect((await call('chu', 'POST', '/cash/vouchers', { kind: 'debt', customerId: c2, amount: '100000', method: 'cash' }, randomUUID())).status).toBe(201);
    expect(await debt(env.hb.branchId)).toBeUndefined();
    const t = new Date();
    expect((await sale()).status).toBe(201);
    const d = await debt(env.hb.branchId);
    expect([d.balance, d.here]).toEqual(['100000', '100000']);
    expect(new Date(d.since).getTime()).toBeGreaterThanOrEqual(t.getTime() - 1000);
    // Chi nhánh kia chưa có phát sinh gì với khách: không hiện.
    expect(await debt(env.kb.branchId)).toBeUndefined();
  });

  it('12b. Phiếu chi xin duyệt vẫn dùng được khi có phiếu chi nhỏ xen giữa', async () => {
    const big = { kind: 'expense', amount: '600000', method: 'bank', bankRef: 'FT26W13EXP01', note: 'sửa máy lạnh' };
    const first = await call('thungan', 'POST', '/cash/vouchers', big, randomUUID());
    expect(first.body.code).toBe('EXPENSE_NEEDS_APPROVAL');
    const ask = await call('thungan', 'POST', '/approvals/requests', first.body.approval, randomUUID());
    expect((await call('quanly', 'POST', `/approvals/requests/${ask.body.id}/decision`, { approve: true })).body.status).toBe('approved');
    expect((await call('thungan', 'POST', '/cash/vouchers', { kind: 'expense', amount: '20000', method: 'cash', note: 'mua nước' }, randomUUID())).status).toBe(201);
    expect((await call('thungan', 'POST', '/cash/vouchers', { ...big, approvalId: ask.body.id }, randomUUID())).status).toBe(201);
  });
});
