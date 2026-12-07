/** W11: các điểm thật trong bản kiểm toán thứ ba của Gemini — chạy như người dùng thật qua HTTP. */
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

describe.skipIf(!TEST_DB_URL)('W11: sửa theo kiểm toán Gemini lần 3', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let base: string;
  let env: Awaited<ReturnType<typeof freshDb>>;
  const tokens: Record<string, string> = {};
  let wh = '';
  let company = '';
  let cust = '';
  const VIN_A = 'RLLW11TEST0000001';
  const VIN_STUB = 'RLLW11STUB0000001';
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

  it('4b. Một mã giao dịch ngân hàng chỉ dùng cho một lần thu; hủy phiếu thì dùng lại được', async () => {
    const pay = (ref: string) => ({ warehouseId: wh, lines: [{ productCode: 'PT-B', qty: '1' }], payments: [{ method: 'bank', amount: '100000', ref }] });
    const first = await call('thungan', 'POST', '/pos/sales', pay('FT26W11001'), randomUUID());
    expect(first.status).toBe(201);
    const again = await call('thungan', 'POST', '/pos/sales', pay(' ft26w11001 '), randomUUID());
    expect([again.status, again.body.code]).toEqual([400, 'BANK_REF_USED']);
    const saleId = first.body.sale?.id ?? first.body.id;
    expect((await call('quanly', 'POST', `/pos/sales/${saleId}/cancel`, { reason: 'ghi nhầm khách' }, randomUUID())).status).toBe(201);
    expect((await call('thungan', 'POST', '/pos/sales', pay('FT26W11001'), randomUUID())).status).toBe(201);
  });

  it('12 + 8. Trả hàng giữ làm tiền cọc; cùng mã nhiều dòng thì trả dòng giá thấp trước', async () => {
    const s = await call('quanly', 'POST', '/pos/sales', { warehouseId: wh, customerId: cust, lines: [{ productCode: 'PT-A', qty: '1' }, { productCode: 'PT-A', qty: '1', discount: '50000' }], payments: [{ method: 'cash', amount: '350000' }] }, randomUUID());
    expect(s.status).toBe(201);
    const saleId = s.body.sale?.id ?? s.body.id;
    const till = await expectedOf('quanly');
    const dep0 = (await card()).freeDeposit;
    const r = await call('quanly', 'POST', `/pos/sales/${saleId}/return`, { lines: [{ productCode: 'PT-A', qty: '1' }], method: 'deposit', reason: 'khách đổi ý' }, randomUUID());
    expect([r.status, r.body.code, r.body.message]).toEqual([201, undefined, undefined]);
    // Trả 150.000đ (dòng đã giảm giá), không phải 200.000đ; tiền không ra khỏi két, vào tiền cọc của khách.
    expect([(await card()).freeDeposit, await expectedOf('quanly')]).toEqual([new Decimal(dep0).plus(150000).toString(), till]);
    // Đơn không có khách thì không giữ cọc được.
    const anon = await call('thungan', 'POST', '/pos/sales', { warehouseId: wh, lines: [{ productCode: 'PT-B', qty: '1' }], payments: [{ method: 'cash', amount: '100000' }] }, randomUUID());
    const r2 = await call('quanly', 'POST', `/pos/sales/${anon.body.sale?.id ?? anon.body.id}/return`, { lines: [{ productCode: 'PT-B', qty: '1' }], method: 'deposit', reason: 'khách đổi ý' }, randomUUID());
    expect(r2.body.code).toBe('DEPOSIT_NO_CUSTOMER');
  });

  it('9. Phụ tùng chưa có giá trong danh mục: không cho gõ giá tay trên lệnh xưởng', async () => {
    const ro = await call('covan', 'POST', '/workshop/repair-orders', { vin: 'RLLW11RO000000001', customerId: cust, lines: [{ lineType: 'part', productCode: 'PT-KHONGGIA', qty: '1', unitPrice: '1000' }] }, randomUUID());
    expect([ro.status, ro.body.code]).toEqual([400, 'PRICE_MISSING']);
    expect(ro.body.message).toContain('Danh mục');
  });

  it('13. Dán bảng giá nhiều mã: lỗi một dòng thì không lưu dòng nào; đúng hết thì lưu cả bảng', async () => {
    const before = (await pool.query(`select count(*)::int n from item_prices`)).rows[0].n;
    const bad = await call('quanly', 'POST', '/catalog/items/prices/bulk', { branchOnly: true, lines: [{ productCode: 'PT-A', price: '210000' }, { productCode: 'KHONG-CO', price: '1000' }, { productCode: 'pt-a', price: '220000' }] }, randomUUID());
    expect([bad.status, bad.body.code]).toEqual([400, 'PRICE_BULK_INVALID']);
    expect(bad.body.errors).toEqual([
      { line: 2, productCode: 'KHONG-CO', message: 'Mã chưa có trong danh mục' },
      { line: 3, productCode: 'pt-a', message: 'Mã trùng trong bảng' },
    ]);
    expect((await pool.query(`select count(*)::int n from item_prices`)).rows[0].n).toBe(before);
    // Giá chung cả công ty: quản lý một chi nhánh không được.
    expect((await call('quanly', 'POST', '/catalog/items/prices/bulk', { lines: [{ productCode: 'PT-A', price: '210000' }] }, randomUUID())).body.code).toBe('PRICE_COMPANY_FORBIDDEN');
    // Thiếu khóa chống gửi trùng: không nhận.
    expect((await call('quanly', 'POST', '/catalog/items/prices/bulk', { branchOnly: true, lines: [{ productCode: 'PT-A', price: '210000' }] })).body.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
    // Thu ngân không có quyền đặt giá.
    expect((await call('thungan', 'POST', '/catalog/items/prices/bulk', { branchOnly: true, lines: [{ productCode: 'PT-A', price: '210000' }] }, randomUUID())).status).toBe(403);
    const key = randomUUID();
    const body = { branchOnly: true, note: 'bảng giá tháng 12', lines: [{ productCode: 'PT-A', price: '210000' }, { productCode: 'pt-khonggia', price: '55000' }] };
    const ok = await call('quanly', 'POST', '/catalog/items/prices/bulk', body, key);
    expect([ok.status, ok.body.saved, ok.body.duplicate]).toEqual([201, 2, false]);
    // Mạng chập chờn, gửi lại cùng khóa: không thêm dòng giá, không thêm nhật ký.
    const again = await call('quanly', 'POST', '/catalog/items/prices/bulk', body, key);
    expect([again.status, again.body.saved, again.body.duplicate]).toEqual([201, 2, true]);
    expect((await pool.query(`select count(*)::int n from item_prices`)).rows[0].n).toBe(before + 2);
    expect((await pool.query(`select count(*)::int n from audit_log where entity = 'price_bulk'`)).rows[0].n).toBe(1);
    const look = (await call('thungan', 'GET', '/catalog/items/lookup/PT-KHONGGIA')).body;
    expect(look.retailPrice ?? look.price).toBe('55000');
  });

  it('W11b-1. Phiếu trả tiền gõ lại mã giao dịch thu cũ: bị chặn, không mở khóa mã đó', async () => {
    const s1 = await call('thungan', 'POST', '/pos/sales', { warehouseId: wh, customerId: cust, lines: [{ productCode: 'PT-B', qty: '2' }], payments: [{ method: 'bank', amount: '200000', ref: 'FT26W11B01' }] }, randomUUID());
    expect(s1.status).toBe(201);
    const id = s1.body.sale?.id ?? s1.body.id;
    const r = await call('quanly', 'POST', `/pos/sales/${id}/return`, { lines: [{ productCode: 'PT-B', qty: '1' }], method: 'bank', bankRef: 'FT26W11B01', reason: 'khách trả 1 cái' }, randomUUID());
    expect([r.status, r.body.code]).toEqual([400, 'BANK_REF_USED']);
    // Trả bằng mã chuyển khoản mới của lần chuyển trả khách: được.
    expect((await call('quanly', 'POST', `/pos/sales/${id}/return`, { lines: [{ productCode: 'PT-B', qty: '1' }], method: 'bank', bankRef: 'FT26W11B02', reason: 'khách trả 1 cái' }, randomUUID())).status).toBe(201);
    // Mã thu cũ vẫn bị khóa cho khách khác.
    const other = (await call('thungan', 'POST', '/customers', { name: 'Khách giả hai', phone: '0912345679' })).body.id;
    const s2 = await call('thungan', 'POST', '/pos/sales', { warehouseId: wh, customerId: other, lines: [{ productCode: 'PT-B', qty: '1' }], payments: [{ method: 'bank', amount: '100000', ref: 'FT26W11B01' }] }, randomUUID());
    expect(s2.body.code).toBe('BANK_REF_USED');
  });

  it('W11b-2. Khách chuyển một lần trả hai phiếu: ghi cùng mã cho cùng khách; sao kê khớp theo tổng', async () => {
    const pay = (customerId: string | undefined, amount: string) => ({ warehouseId: wh, customerId, lines: [{ productCode: 'PT-B', qty: String(Number(amount) / 100000) }], payments: [{ method: 'bank', amount, ref: 'FT26W11GOP' }] });
    expect((await call('thungan', 'POST', '/pos/sales', pay(cust, '100000'), randomUUID())).status).toBe(201);
    expect((await call('thungan', 'POST', '/pos/sales', pay(cust, '200000'), randomUUID())).status).toBe(201);
    // Đơn không có khách hoặc khách khác: không dùng chung được.
    expect((await call('thungan', 'POST', '/pos/sales', pay(undefined, '100000'), randomUUID())).body.code).toBe('BANK_REF_USED');
    const rec = await call('quanly', 'POST', '/cash/bank/reconcile', { lines: [{ amount: '300000', text: 'KHACH CK FT26W11GOP' }] });
    expect([rec.status, rec.body.unmatched, rec.body.matched.length]).toEqual([201, [], 2]);
  });
});
