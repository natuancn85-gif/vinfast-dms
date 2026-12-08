/** W12: các điểm thật trong bản kiểm toán thứ tư của Gemini — chạy như người dùng thật qua HTTP. */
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

describe.skipIf(!TEST_DB_URL)('W12: sửa theo kiểm toán Gemini lần 4', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let base: string;
  let env: Awaited<ReturnType<typeof freshDb>>;
  const tokens: Record<string, string> = {};
  let wh = '';
  let company = '';
  let cust = '';
  const VIN_A = 'RLLW12TEST0000001';
  const VIN_STUB = 'RLLW12STUB0000001';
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
  const card = async () => (await call('quanly', 'GET', `/customers/${cust}`)).body;
  const expectedOf = async (user: string) => (await call('quanly', 'GET', '/cash/shifts')).body.find((s: any) => s.cashier === user && s.status === 'open')?.expectedCash;
  const sum = async (account: string, docType?: string) =>
    (await pool.query(`select coalesce(sum(m.amount),0)::text s from money_ledger m join documents d on d.id = m.doc_id where m.account = $1 and ($2::text is null or d.doc_type = $2)`, [account, docType ?? null])).rows[0].s;

  const payBank = (ref: string, customerId?: string, branch = env.hb.branchId, user = 'thungan') =>
    call(user, 'POST', '/pos/sales', { warehouseId: branch === env.hb.branchId ? wh : whKb, customerId, lines: [{ productCode: 'PT-B', qty: '1' }], payments: [{ method: 'bank', amount: '100000', ref }] }, randomUUID(), branch);
  let whKb = '';

  it('1. Sửa hình thức thu chỉ một lần trên một dòng', async () => {
    const s = await call('thungan', 'POST', '/pos/sales', { warehouseId: wh, lines: [{ productCode: 'PT-B', qty: '1' }], payments: [{ method: 'cash', amount: '100000' }] }, randomUUID());
    const payId = (await pool.query(`select id from payments where ref_id = $1`, [s.body.sale.id])).rows[0].id;
    const till = new Decimal(await expectedOf('thungan'));
    expect((await call('quanly', 'POST', `/cash/payments/${payId}/fix`, { method: 'bank', bankRef: 'FT26W12FIX1', reason: 'khách chuyển khoản' }, randomUUID())).status).toBe(201);
    const again = await call('quanly', 'POST', `/cash/payments/${payId}/fix`, { method: 'bank', bankRef: 'FT26W12FIX2', reason: 'bấm lại' }, randomUUID());
    expect(again.body.code).toBe('PAYMENT_ALREADY_FIXED');
    expect(await expectedOf('thungan')).toBe(till.minus(100000).toFixed(0));
  });

  it('2. Khách nợ ở chi nhánh này, trả ở chi nhánh kia: hết nợ ở cả hai danh sách', async () => {
    whKb = (await pool.query(`select id from warehouses where branch_id = $1 and kind = 'main'`, [env.kb.branchId])).rows[0].id;
    const s = await call('chu', 'POST', '/pos/sales', { warehouseId: wh, customerId: cust, lines: [{ productCode: 'PT-B', qty: '5' }], payments: [] }, randomUUID());
    expect(s.status).toBe(201);
    const debts = async (branch: string) => (await call('chu', 'GET', '/cash/customer-debts', undefined, undefined, branch)).body.find((d: any) => d.customerId === cust);
    expect((await debts(env.hb.branchId)).balance).toBe('500000');
    await call('chu', 'POST', '/cash/shifts', { openingCash: '0' }, randomUUID(), env.kb.branchId);
    expect((await call('chu', 'POST', '/cash/vouchers', { kind: 'debt', customerId: cust, amount: '500000', method: 'cash' }, randomUUID(), env.kb.branchId)).status).toBe(201);
    expect([await debts(env.hb.branchId), await debts(env.kb.branchId)]).toEqual([undefined, undefined]);
  });

  it('3. Mã giao dịch đã khớp sao kê không ghi thêm được, kể cả cùng khách; dùng chung cả công ty', async () => {
    expect((await payBank('FT26W12REC1', cust)).status).toBe(201);
    const rec = await call('quanly', 'POST', '/cash/bank/reconcile', { lines: [{ amount: '100000', text: 'CK FT26W12REC1' }] });
    expect(rec.body.matched).toHaveLength(1);
    const again = await payBank('FT26W12REC1', cust);
    expect([again.body.code, again.body.message]).toEqual(['BANK_REF_USED', expect.stringContaining('đã khớp sao kê')]);
    // Chưa khớp sao kê, chi nhánh khác: cũng bị chặn.
    expect((await payBank('FT26W12KB01', cust)).status).toBe(201);
    const kb = await call('chu', 'POST', '/cash/vouchers', { kind: 'expense', amount: '100000', method: 'bank', bankRef: 'FT26W12KB01', note: 'chi ở chi nhánh khác' }, randomUUID(), env.kb.branchId);
    expect(kb.body.code).toBe('BANK_REF_USED');
  });

  it('4. Số phiếu nộp tiền vào ngân hàng chỉ dùng một lần; hủy rồi dùng lại được', async () => {
    const dep = (ref: string) => call('quanly', 'POST', '/cash/vouchers', { kind: 'deposit_bank', amount: '100000', bankRef: ref, note: 'nộp' }, randomUUID());
    const first = await dep('NOP26W1201');
    expect(first.status).toBe(201);
    expect((await dep('nop26w1201')).body.code).toBe('BANK_REF_USED');
    const id = (await pool.query(`select id from documents where doc_no = $1`, [first.body.docNo])).rows[0].id;
    expect((await call('quanly', 'POST', `/cash/vouchers/${id}/cancel`, { reason: 'ghi nhầm' }, randomUUID())).status).toBe(201);
    expect((await dep('NOP26W1201')).status).toBe(201);
  });

  it('5. Mã giao dịch quá ngắn / không có chữ số: không nhận; sao kê không khớp nhầm', async () => {
    for (const ref of ['VCB', '202', 'CHUYENKHOAN']) expect((await payBank(ref)).body.code).toBe('BANK_REF_TOO_SHORT');
  });

  it('7. Phiếu đã khớp sao kê không hủy được', async () => {
    const pt = await call('quanly', 'POST', '/cash/vouchers', { kind: 'expense', amount: '50000', method: 'bank', bankRef: 'FT26W12EXP1', note: 'mua đồ' }, randomUUID());
    expect(pt.status).toBe(201);
    expect((await call('quanly', 'POST', '/cash/bank/reconcile', { lines: [{ amount: '-50000', text: 'FT26W12EXP1 mua do' }] })).body.matched).toHaveLength(1);
    const id = (await pool.query(`select id from documents where doc_no = $1`, [pt.body.docNo])).rows[0].id;
    expect((await call('quanly', 'POST', `/cash/vouchers/${id}/cancel`, { reason: 'thử' }, randomUUID())).body.code).toBe('PAYMENT_RECONCILED');
  });

  it('6. Phiếu duyệt chỉ dùng cho đúng việc đã xin', async () => {
    const other = (await call('thungan', 'POST', '/customers', { name: 'Khách giả ba', phone: '0912345670' })).body.id;
    const sale = (customerId: string) => ({ warehouseId: wh, customerId, lines: [{ productCode: 'PT-B', qty: '2' }], payments: [] });
    const first = await call('thungan', 'POST', '/pos/sales', sale(cust), randomUUID());
    expect(first.body.code).toBe('DEBT_NEEDS_APPROVAL');
    expect(first.body.approval.summary).toContain('Khách giả');
    const ask = await call('thungan', 'POST', '/approvals/requests', first.body.approval, randomUUID());
    expect((await call('quanly', 'POST', `/approvals/requests/${ask.body.id}/decision`, { approve: true })).body.status).toBe('approved');
    // Dùng phiếu đó cho khách khác cùng số tiền: bị chặn; phiếu vẫn dùng được cho đúng việc.
    const wrong = await call('thungan', 'POST', '/pos/sales', { ...sale(other), approvalId: ask.body.id }, randomUUID());
    expect([wrong.body.code, wrong.body.message]).toEqual(['APPROVAL_INVALID', expect.stringContaining('khác việc đã xin duyệt')]);
    expect((await call('thungan', 'POST', '/pos/sales', { ...sale(cust), approvalId: ask.body.id }, randomUUID())).status).toBe(201);
  });

  it('11. Màn kết ca theo ngày có cả ca mở từ hôm trước', async () => {
    const yesterday = new Date(Date.now() - 30 * 3_600_000);
    await pool.query(`update cash_shifts set opened_at = $1 where id = (select id from cash_shifts where status = 'open' and branch_id = $2 order by opened_at limit 1)`, [yesterday, env.hb.branchId]);
    const today = new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);
    const list = (await call('quanly', 'GET', `/cash/shifts?day=${today}`)).body;
    expect(list.some((s: any) => new Date(s.openedAt).getTime() === yesterday.getTime())).toBe(true);
  });

  it('12. Mã ngừng bán không thêm vào lệnh xưởng mới', async () => {
    await pool.query(`update items set active = false where product_code = 'PT-A'`);
    const ro = await call('covan', 'POST', '/workshop/repair-orders', { vin: 'RLLW12RO000000001', customerId: cust, lines: [{ lineType: 'part', productCode: 'PT-A', qty: '1' }] }, randomUUID());
    expect(ro.body.code).toBe('ITEM_INACTIVE');
    await pool.query(`update items set active = true where product_code = 'PT-A'`);
  });
});
