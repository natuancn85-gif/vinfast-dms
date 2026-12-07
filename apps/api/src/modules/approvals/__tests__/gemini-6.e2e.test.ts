/** W14: các điểm thật trong bản kiểm toán thứ sáu của Gemini — chạy như người dùng thật qua HTTP. */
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

describe.skipIf(!TEST_DB_URL)('W14: sửa theo kiểm toán Gemini lần 6', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let base: string;
  let env: Awaited<ReturnType<typeof freshDb>>;
  const tokens: Record<string, string> = {};
  let wh = '';
  let company = '';
  let cust = '';
  const VIN_A = 'RLLW14TEST0000001';
  const VIN_STUB = 'RLLW14STUB0000001';
  const start = new Date(Date.now() - 60_000);

  beforeAll(async () => {
    env = await freshDb();
    pool = env.pool;
    process.env.DATABASE_URL = TEST_DB_URL;
    process.env.AUTH_SECRET = 's'.repeat(40);
    const h = await hashPassword('matkhau-gia-1');
    // Vai trò tự đặt: quản lý xưởng có quyền duyệt nhưng không phụ trách quỹ.
    await pool.query(`insert into roles (code, name, permissions) values ('ql_xuong', 'Quản lý xưởng', array['approve.manager','docs.view','workshop.ro.manage','alerts.view'])`);
    for (const [user, role, both] of [
      ['thungan', 'cashier', false],
      ['thungan2', 'cashier', false],
      ['thungan3', 'cashier', false],
      ['qlxuong', 'ql_xuong', false],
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
    for (const n of ['thungan', 'thungan2', 'thungan3', 'qlxuong', 'quanly', 'quanly2', 'chu', 'thukho', 'covan']) {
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


  const payOf = async (docNo: string) => (await pool.query(`select p.id from payments p join documents d on d.id = p.doc_id where d.doc_no = $1`, [docNo])).rows[0].id;
  const docId = async (docNo: string) => (await pool.query(`select id from documents where doc_no = $1`, [docNo])).rows[0].id;

  it('2. Sửa hình thức làm tiền mặt rời két: két phải đủ; phiếu nộp ngân hàng không sửa hình thức', async () => {
    expect((await call('thungan3', 'POST', '/cash/shifts', { openingCash: '0' }, randomUUID())).status).toBe(201);
    const pc = await call('thungan3', 'POST', '/cash/vouchers', { kind: 'expense', amount: '400000', method: 'bank', bankRef: 'FT26W14OUT01', note: 'trả tiền điện' }, randomUUID());
    expect(pc.status).toBe(201);
    const fix = await call('quanly', 'POST', `/cash/payments/${await payOf(pc.body.docNo)}/fix`, { method: 'cash', reason: 'thật ra chi tiền mặt' }, randomUUID());
    expect(fix.body.code).toBe('CASH_NOT_ENOUGH');
    const dep = await call('chu', 'POST', '/cash/vouchers', { kind: 'deposit_bank', amount: '100000', bankRef: 'NOP26W1401', note: 'nộp' }, randomUUID());
    expect(dep.status).toBe(201);
    const f2 = await call('quanly', 'POST', `/cash/payments/${await payOf(dep.body.docNo)}/fix`, { method: 'bank', bankRef: 'NOP26W1402', reason: 'thử' }, randomUUID());
    expect(f2.body.code).toBe('PAYMENT_NOT_FIXABLE');

    // 5. Hủy phiếu nộp ngân hàng chưa khớp sao kê: không còn treo trong "chưa khớp sao kê".
    const listed = async () => (await call('quanly', 'GET', '/cash/bank/unreconciled')).body.filter((r: any) => r.bankRef === 'NOP26W1401');
    expect(await listed()).toHaveLength(1);
    expect((await call('chu', 'POST', `/cash/vouchers/${await docId(dep.body.docNo)}/cancel`, { reason: 'nộp nhầm' }, randomUUID())).status).toBe(201);
    expect(await listed()).toHaveLength(0);
  });

  it('4. Hai tab mở ca cùng lúc: một ca mở, tab kia báo đã có ca', async () => {
    const rs = await Promise.all([1, 2, 3].map(() => call('quanly2', 'POST', '/cash/shifts', { openingCash: '0' }, randomUUID())));
    expect(rs.map((r) => r.status).sort()).toEqual([201, 400, 400]);
    expect(rs.filter((r) => r.status === 400).map((r) => r.body.code)).toEqual(['SHIFT_ALREADY_OPEN', 'SHIFT_ALREADY_OPEN']);
  });

  it('6 + 10. Kết ca lệch do đếm nhầm: quản lý cho đếm lại; bấm kết ca lại (mất mạng) trả lại ca vừa kết', async () => {
    expect((await call('thungan2', 'POST', '/cash/shifts', { openingCash: '0' }, randomUUID())).status).toBe(201);
    const s = await call('thungan2', 'POST', '/cash/vouchers', { kind: 'debt', customerId: cust, amount: '1', method: 'cash' }, randomUUID());
    expect(s.status === 201 || s.body.code === 'DEBT_OVERPAID').toBe(true);
    const sale = await call('thungan2', 'POST', '/pos/sales', { warehouseId: wh, lines: [{ productCode: 'PT-A', qty: '5' }], payments: [{ method: 'cash', amount: '1000000' }] }, randomUUID());
    expect(sale.status).toBe(201);
    const exp = await expectedOf('thungan2');
    const closed = await call('thungan2', 'POST', '/cash/shifts/close', { countedCash: '100000' });
    expect(closed.body.status).toBe('pending_approval');
    // Quản lý xưởng (vai trò tự đặt có quyền duyệt) không duyệt / cho đếm lại ca thu ngân.
    expect((await call('qlxuong', 'POST', `/cash/shifts/${closed.body.id}/approve`, {})).body.code).toBe('APPROVE_NOT_YOUR_AREA');
    expect((await call('thungan2', 'POST', `/cash/shifts/${closed.body.id}/recount`, { reason: 'đếm lại' })).status).toBe(403);
    const re = await call('quanly', 'POST', `/cash/shifts/${closed.body.id}/recount`, { reason: 'gõ thiếu một số 0' });
    expect([re.body.status, re.body.countedCash]).toEqual(['open', null]);
    expect((await pool.query(`select count(*)::int n from alerts where code = 'SHIFT_CASH_DIFF' and resolved_at is null`)).rows[0].n).toBe(0);
    const again = await call('thungan2', 'POST', '/cash/shifts/close', { countedCash: exp });
    expect([again.body.status, again.body.diff]).toEqual(['closed', '0']);
    // Mất mạng, bấm lại cùng số: trả lại ca vừa kết, không báo lỗi.
    const dup = await call('thungan2', 'POST', '/cash/shifts/close', { countedCash: exp });
    expect([dup.status, dup.body.id, dup.body.duplicate]).toEqual([201, again.body.id, true]);
    expect((await call('thungan2', 'POST', '/cash/shifts/close', { countedCash: '1' })).body.code).toBe('SHIFT_NOT_OPEN');
  });

  it('6b. Phiếu xin duyệt chi: người có quyền duyệt nhưng không phụ trách quỹ thì không duyệt được', async () => {
    const big = { kind: 'expense', amount: '600000', method: 'bank', bankRef: 'FT26W14EXP01', note: 'sửa cửa cuốn' };
    const first = await call('thungan', 'POST', '/cash/vouchers', big, randomUUID());
    expect(first.body.code).toBe('EXPENSE_NEEDS_APPROVAL');
    const ask = await call('thungan', 'POST', '/approvals/requests', first.body.approval, randomUUID());
    expect((await call('qlxuong', 'POST', `/approvals/requests/${ask.body.id}/decision`, { approve: true })).body.code).toBe('APPROVE_NOT_YOUR_AREA');
    expect((await call('quanly', 'POST', `/approvals/requests/${ask.body.id}/decision`, { approve: true })).body.status).toBe('approved');
  });

  it('7. Hơn 2000 cảnh báo vàng mới: cảnh báo đỏ cũ vẫn ở đầu Bảng lệch, số đếm đúng', async () => {
    await pool.query(`insert into alerts (branch_id, code, ref_id, message, created_at) values ($1, 'VEH_DMS_NOT_IN_STOCK', 'RLLW14OLDRED00001', 'xe cũ', now() - interval '20 days')`, [env.hb.branchId]);
    await pool.query(`insert into alerts (branch_id, code, ref_id, message) select $1, 'PART_STOCK_MISMATCH', 'PT-W14-' || g, 'lệch' from generate_series(1, 2100) g`, [env.hb.branchId]);
    const red = await call('chu', 'GET', '/alerts?severity=red');
    expect(red.body.items.map((a: any) => a.refId)).toContain('RLLW14OLDRED00001');
    const all = await call('chu', 'GET', '/alerts');
    expect(all.body.items[0].refId).toBe('RLLW14OLDRED00001');
    expect(all.body.truncated).toBe(true);
    expect(all.body.summary.yellow).toBeGreaterThanOrEqual(2100);
  });
});
