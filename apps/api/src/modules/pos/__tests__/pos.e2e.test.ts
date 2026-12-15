/** T09 qua HTTP thật: mở ca, bán quầy (giá tự ra, giảm giá, khách nợ), hủy đơn, thu nợ, chi, kết ca lệch chờ duyệt, sổ quỹ. */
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

describe.skipIf(!TEST_DB_URL)('T09: bán quầy, quỹ, kết ca', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let base: string;
  let env: Awaited<ReturnType<typeof freshDb>>;
  const tokens: Record<string, string> = {};
  let wh = '';
  let customerId = '';
  let saleId = '';

  beforeAll(async () => {
    env = await freshDb();
    pool = env.pool;
    process.env.DATABASE_URL = TEST_DB_URL;
    process.env.AUTH_SECRET = 's'.repeat(40);
    const h = await hashPassword('matkhau-gia-1');
    for (const [user, role] of [
      ['thungangia', 'cashier'],
      ['quanlygia', 'manager'],
    ]) {
      const u = await pool.query(`insert into users (username, full_name, password_hash, must_change_password) values ($1, $1, $2, false) returning id`, [user, h]);
      await pool.query(`insert into user_branch_roles select $1, $2, id from roles where code = $3`, [u.rows[0].id, env.hb.branchId, role]);
    }
    // quản lý cũng thu tiền được (để hủy đơn, duyệt).
    await pool.query(`update roles set permissions = permissions || '{cash.collect,sales.manage}' where code = 'manager'`);
    wh = (await pool.query(`select id from warehouses where branch_id = $1 and kind = 'main'`, [env.hb.branchId])).rows[0].id;
    const company = (await pool.query(`select company_id from branches where id = $1`, [env.hb.branchId])).rows[0].company_id;
    for (const [code, kind, price] of [
      ['PTGIA000001', 'part', '110000'],
      ['NGOAI-MU-01', 'external', '150000'],
      ['EH9M_2026_BLK', 'vehicle', '30000000'],
    ]) {
      const it = await pool.query(`insert into items (company_id, kind, product_code, name, tracking, source) values ($1, $2, $3, $3, 'qty', 'manual') returning id`, [company, kind, code]);
      await pool.query(`insert into item_prices (item_id, kind, price, effective_from, source) values ($1, 'retail', $2, now() - interval '1 day', 'manual')`, [it.rows[0].id, price]);
    }
    await new PostingEngine(env.db).post({
      id: randomUUID(),
      docType: 'OB',
      branchId: env.hb.branchId,
      createdBy: null,
      money: [],
      stock: [
        { warehouseId: wh, itemKind: 'part', productCode: 'PTGIA000001', qty: new Decimal(10), value: new Decimal(600_000) },
        { warehouseId: wh, itemKind: 'external', productCode: 'NGOAI-MU-01', qty: new Decimal(5), value: new Decimal(400_000) },
      ],
    });
    const { AppModule } = await import('../../../app.module.js');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost') + '/api/v1';
    for (const n of ['thungangia', 'quanlygia']) {
      const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: n, password: 'matkhau-gia-1' }) });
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
  const acct = async (a: string) => (await pool.query(`select coalesce(sum(amount),0)::text s from money_ledger where account = $1`, [a])).rows[0].s;

  it('chưa mở ca thì không thu tiền; mở ca', async () => {
    const r = await call('thungangia', 'POST', '/pos/sales', { warehouseId: wh, lines: [{ productCode: 'PTGIA000001', qty: '1' }], payments: [{ method: 'cash', amount: '110000' }] }, randomUUID());
    expect(r.body.code).toBe('SHIFT_NOT_OPEN');
    expect((await call('thungangia', 'POST', '/cash/shifts', { openingCash: '500000' }, randomUUID())).status).toBe(201);
    expect((await call('thungangia', 'POST', '/cash/shifts', { openingCash: '0' }, randomUUID())).body.code).toBe('SHIFT_ALREADY_OPEN');
  });

  it('bán quầy: giá tự ra theo bảng giá, giá vốn bình quân, tách thuế; gửi lại không bán 2 lần', async () => {
    const key = randomUUID();
    const r = await call('thungangia', 'POST', '/pos/sales', { warehouseId: wh, lines: [{ productCode: 'PTGIA000001', qty: '2', discount: '20000' }], payments: [{ method: 'cash', amount: '100000' }, { method: 'bank', amount: '100000', ref: 'FT-GIA-001' }] }, key);
    expect(r.status).toBe(201);
    expect([r.body.sale.total, r.body.sale.paid, r.body.sale.debt, r.body.docNo.slice(0, 10)]).toEqual(['200000', '200000', '0', 'BL-N64703-']);
    expect((await call('thungangia', 'POST', '/pos/sales', { warehouseId: wh, lines: [{ productCode: 'PTGIA000001', qty: '2', discount: '20000' }], payments: [{ method: 'cash', amount: '100000' }, { method: 'bank', amount: '100000', ref: 'FT-GIA-001' }] }, key)).body.duplicate).toBe(true);
    // W50 (QA 14/12, lỗi 3): gửi lại cùng khóa nhưng bỏ giảm giá / tiền trả → báo khác nội dung, không trả "đã bán".
    expect((await call('thungangia', 'POST', '/pos/sales', { warehouseId: wh, lines: [{ productCode: 'PTGIA000001', qty: '2' }], payments: [] }, key)).body.code).toBe('IDEMPOTENCY_CONFLICT');
    expect([await acct('revenue_retail'), await acct('vat_output'), await acct('cogs')]).toEqual(['-181818', '-18182', '120000']);
  });

  it('W43 (Gemini H2): hai dòng cùng mã cộng lại quá tồn → chặn (trước đây mỗi dòng đọc tồn riêng, kho âm)', async () => {
    const r = await call('thungangia', 'POST', '/pos/sales', { warehouseId: wh, lines: [{ productCode: 'NGOAI-MU-01', qty: '3' }, { productCode: 'NGOAI-MU-01', qty: '3' }], payments: [{ method: 'cash', amount: '900000' }] }, randomUUID());
    expect(r.body.code).toBe('STOCK_NOT_ENOUGH');
  });

  it('chặn: xe không bán ở quầy, giảm quá 10% cần quản lý, khách nợ phải có khách, thiếu hàng', async () => {
    const sale = (lines: unknown, payments: unknown = [], extra = {}) => call('thungangia', 'POST', '/pos/sales', { warehouseId: wh, lines, payments, ...extra }, randomUUID());
    expect((await sale([{ productCode: 'EH9M_2026_BLK', qty: '1' }])).body.code).toBe('POS_ITEM_NOT_RETAIL');
    expect((await sale([{ productCode: 'NGOAI-MU-01', qty: '1', discount: '30000' }], [{ method: 'cash', amount: '120000' }])).body.code).toBe('DISCOUNT_NEEDS_APPROVAL');
    expect((await sale([{ productCode: 'NGOAI-MU-01', qty: '1' }], [{ method: 'cash', amount: '50000' }])).body.code).toBe('DEBT_NEEDS_CUSTOMER');
    expect((await sale([{ productCode: 'NGOAI-MU-01', qty: '99' }])).body.code).toBe('STOCK_NOT_ENOUGH');
    // W43 (thử nghiệm 09/12): số lượng 0 → hóa đơn 0đ: chặn.
    expect((await sale([{ productCode: 'NGOAI-MU-01', qty: '0' }])).status).toBe(400);
    expect((await sale([{ productCode: 'NGOAI-MU-01', qty: '0.000' }])).status).toBe(400);
  });

  it('khách nợ → thu nợ sau; không thu quá số nợ', async () => {
    const c = await call('thungangia', 'POST', '/customers', { name: 'Khách Giả', phone: '+84 900 000 001' });
    expect(c.body.phone).toBe('0900000001');
    customerId = c.body.id;
    const key = randomUUID();
    saleId = key;
    const body = { warehouseId: wh, customerId, lines: [{ productCode: 'NGOAI-MU-01', qty: '2' }], payments: [{ method: 'cash', amount: '100000' }], invoiceRequested: true };
    // Bán nợ: thu ngân xin duyệt → quản lý duyệt trên máy của mình → thu ngân bấm lại (phiếu duyệt dùng một lần).
    const need = await call('thungangia', 'POST', '/pos/sales', body, key);
    expect([need.status, need.body.code, need.body.approval.kind, need.body.approval.amount]).toEqual([403, 'DEBT_NEEDS_APPROVAL', 'pos_sale', '200000']);
    const ask = await call('thungangia', 'POST', '/approvals/requests', need.body.approval, randomUUID());
    expect((await call('thungangia', 'POST', '/pos/sales', { ...body, approvalId: ask.body.id }, key)).body.code).toBe('APPROVAL_PENDING');
    expect((await call('thungangia', 'POST', `/approvals/requests/${ask.body.id}/decision`, { approve: true })).status).toBe(403);
    expect((await call('quanlygia', 'GET', '/approvals')).body.some((i: any) => i.kind === 'request' && i.id === ask.body.id)).toBe(true);
    expect((await call('quanlygia', 'POST', `/approvals/requests/${ask.body.id}/decision`, { approve: true })).body.status).toBe('approved');
    const r = await call('thungangia', 'POST', '/pos/sales', { ...body, approvalId: ask.body.id }, key);
    expect(r.body.sale.debt).toBe('200000');
    expect((await call('thungangia', 'POST', '/pos/sales', { ...body, approvalId: ask.body.id }, randomUUID())).body.code).toBe('APPROVAL_INVALID');
    expect((await call('thungangia', 'GET', `/customers/${customerId}`)).body.debt).toBe('200000');
    expect((await call('thungangia', 'POST', '/cash/vouchers', { kind: 'debt', amount: '300000', customerId }, randomUUID())).body.code).toBe('DEBT_OVERPAID');
    expect((await call('thungangia', 'POST', '/cash/vouchers', { kind: 'debt', amount: '50000', customerId }, randomUUID())).status).toBe(201);
    expect((await call('thungangia', 'GET', `/customers/${customerId}`)).body.debt).toBe('150000');
    const debts = (await call('quanlygia', 'GET', '/cash/customer-debts')).body;
    expect(debts.find((d: any) => d.customerId === customerId)?.balance).toBe('150000');
    expect((await call('thungangia', 'GET', '/cash/customer-debts')).status).toBe(403);
    const day = (await call('thungangia', 'GET', '/pos/sales')).body;
    expect(day.find((s: any) => s.id === saleId).invoicePending).toBe(true);
  });

  it('hủy đơn: hàng về kho, tiền trả ra ca người hủy (thu ngân không có quyền hủy)', async () => {
    const id = (await call('thungangia', 'POST', '/pos/sales', { warehouseId: wh, lines: [{ productCode: 'PTGIA000001', qty: '1' }], payments: [{ method: 'cash', amount: '110000' }] }, randomUUID())).body.sale.id;
    expect((await call('thungangia', 'POST', `/pos/sales/${id}/cancel`, { reason: 'khách đổi ý' }, randomUUID())).status).toBe(403);
    expect((await call('quanlygia', 'POST', `/pos/sales/${id}/cancel`, { reason: 'khách đổi ý' }, randomUUID())).body.code).toBe('SHIFT_NOT_OPEN');
    // W22: trả tiền mặt cho khách không quá tiền trong két của ca người hủy.
    await call('quanlygia', 'POST', '/cash/shifts', { openingCash: '110000' }, randomUUID());
    const c = await call('quanlygia', 'POST', `/pos/sales/${id}/cancel`, { reason: 'khách đổi ý' }, randomUUID());
    expect(c.body.docNo).toMatch(/-HUY$/);
    const st = (await pool.query(`select sum(qty)::text q from stock_ledger where product_code = 'PTGIA000001'`)).rows[0].q;
    expect(st).toBe('8.000');
  });

  it('kết ca: lệch quá ngưỡng chờ quản lý duyệt; không tự duyệt; sổ quỹ khớp', async () => {
    // Thu ngân: đầu ca 500.000 + 100.000 + 100.000 + 50.000 + 110.000 (đơn bị hủy, trả ra ca quản lý) = 860.000; chi 30.000.
    expect((await call('thungangia', 'POST', '/cash/vouchers', { kind: 'expense', amount: '30000', note: 'mua nước' }, randomUUID())).status).toBe(201);
    const shift = (await call('thungangia', 'GET', '/cash/shifts/mine')).body;
    const day = (await call('quanlygia', 'GET', '/cash/shifts')).body;
    expect(day.find((s: any) => s.id === shift.id).expectedCash).toBe('830000');
    const closed = await call('thungangia', 'POST', '/cash/shifts/close', { countedCash: '700000' });
    expect([closed.body.status, closed.body.diff]).toEqual(['pending_approval', '-130000']);
    expect((await pool.query(`select count(*)::int n from alerts where code = 'SHIFT_CASH_DIFF' and resolved_at is null`)).rows[0].n).toBe(1);
    const ap = await call('quanlygia', 'POST', `/cash/shifts/${shift.id}/approve`);
    expect(ap.body.status).toBe('closed');
    expect((await pool.query(`select count(*)::int n from alerts where code = 'SHIFT_CASH_DIFF' and resolved_at is null`)).rows[0].n).toBe(0);
    // Sổ quỹ: tổng tiền mặt = thu ngân 700.000 đếm thật − 500.000 đầu ca (đầu ca không ghi sổ) + quản lý trả lại 110.000 → 200.000 − 110.000.
    const book = (await call('quanlygia', 'GET', '/cash/book?account=cash')).body;
    expect(book.closing).toBe(String(700_000 - 500_000 - 110_000));
  });
});
