/** W10: các điểm thật trong bản kiểm toán thứ hai của Gemini — mỗi điểm một kiểm thử, chạy như người dùng thật qua HTTP. */
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Decimal } from '@vin/shared';
import { freshDb, TEST_DB_URL } from '../../../test-kit/db.js';
import { compareParts } from '../../inventory/services/inventory-rules.js';
import { posNetSince } from '../../inventory/services/stock.service.js';
import { PostingEngine } from '../../ledger/index.js';
import { hashPassword } from '../../platform/index.js';
import { openItems } from '../../vf-ledger/services/vf-ledger.service.js';

describe.skipIf(!TEST_DB_URL)('W10: sửa theo kiểm toán Gemini lần 2', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let base: string;
  let env: Awaited<ReturnType<typeof freshDb>>;
  const tokens: Record<string, string> = {};
  let wh = '';
  let company = '';
  let cust = '';
  const VIN_A = 'RLLW10TEST0000001';
  const VIN_STUB = 'RLLW10STUB0000001';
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
      ['vehicle', 'XE-TEST', '30000000', 'serial'],
    ]) {
      const it = await pool.query(`insert into items (company_id, kind, product_code, name, tracking, source) values ($1, $2, $3, $3, $4, 'manual') returning id`, [company, kind, code, tracking]);
      await pool.query(`insert into item_prices (item_id, kind, price, effective_from, source) values ($1, 'retail', $2, now() - interval '1 day', 'manual')`, [it.rows[0].id, price]);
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

  it('3. Quản lý không tự làm việc vượt ngưỡng của mình: phải chủ đại lý duyệt', async () => {
    const body = { kind: 'expense', amount: '6000000', note: 'sửa mái tôn lớn' };
    const key = randomUUID();
    const first = await call('quanly', 'POST', '/cash/vouchers', body, key);
    expect([first.status, first.body.code, first.body.approval.level]).toEqual([403, 'EXPENSE_NEEDS_APPROVAL', 'owner']);
    expect(first.body.message).toContain('chủ đại lý');
    const ask = await call('quanly', 'POST', '/approvals/requests', first.body.approval, randomUUID());
    // Quản lý khác duyệt không được, chủ đại lý duyệt được.
    expect((await call('quanly2', 'POST', `/approvals/requests/${ask.body.id}/decision`, { approve: true })).body.code).toBe('NEEDS_OWNER_APPROVAL');
    const inbox = (await call('chu', 'GET', '/approvals')).body;
    expect(inbox.find((i: any) => i.id === ask.body.id).level).toBe('owner');
    expect((await call('chu', 'POST', `/approvals/requests/${ask.body.id}/decision`, { approve: true })).body.status).toBe('approved');
    expect((await call('quanly', 'POST', '/cash/vouchers', { ...body, approvalId: ask.body.id }, key)).status).toBe(201);
    // Trong ngưỡng: quản lý vẫn tự làm được (ghi tự duyệt).
    expect((await call('quanly', 'POST', '/cash/vouchers', { kind: 'expense', amount: '900000', note: 'mua đồ' }, randomUUID())).status).toBe(201);
    // Chủ đại lý tự làm việc lớn được.
    expect((await call('chu', 'POST', '/cash/vouchers', { kind: 'expense', amount: '7000000', note: 'trả tiền thuê' }, randomUUID())).status).toBe(201);
  });

  it('3. Duyệt ca lệch lớn và ưu đãi xe lớn: quản lý không duyệt được, chủ đại lý duyệt', async () => {
    await call('thungan2', 'POST', '/cash/shifts', { openingCash: '0' }, randomUUID());
    const closed = await call('thungan2', 'POST', '/cash/shifts/close', { countedCash: '3000000', note: 'đếm thừa' });
    expect(closed.body.status).toBe('pending_approval');
    expect((await call('quanly', 'POST', `/cash/shifts/${closed.body.id}/approve`)).body.code).toBe('NEEDS_OWNER_APPROVAL');
    expect((await call('chu', 'POST', `/cash/shifts/${closed.body.id}/approve`)).body.status).toBe('closed');

    // Quản lý tự giảm 6 triệu: đơn vẫn chờ duyệt (vượt ngưỡng 5 triệu), quản lý khác không duyệt được.
    const s = await call('quanly', 'POST', '/vehicle-sales', { customerId: cust, productCode: 'XE-TEST', model: 'Test', batteryService: 'Thuê pin', discount: '6000000' }, randomUUID());
    expect([s.status, s.body.pendingApproval]).toEqual([201, true]);
    expect((await call('quanly2', 'POST', `/vehicle-sales/${s.body.sale.id}/approve`)).body.code).toBe('NEEDS_OWNER_APPROVAL');
    expect((await call('chu', 'POST', `/vehicle-sales/${s.body.sale.id}/approve`)).status).toBe(201);
    expect((await call('chu', 'POST', `/vehicle-sales/${s.body.sale.id}/cancel`, { reason: 'thử xong', refund: true }, randomUUID())).status).toBe(201);
  });

  it('8. Kiểm kê lệch tính ra tiền theo giá vốn; lệch lớn phải chủ đại lý duyệt', async () => {
    const c = await call('thukho', 'POST', '/inventory/counts', { warehouseId: wh, kind: 'cycle' }, randomUUID());
    expect((await call('thukho', 'PUT', `/inventory/counts/${c.body.id}/entries`, { counts: [{ productCode: 'PT-A', qty: '50' }] })).status).toBe(200);
    expect((await call('thukho', 'POST', `/inventory/counts/${c.body.id}/submit`, { blank: 'skip' })).status).toBe(201);
    const item = (await call('quanly', 'GET', '/approvals')).body.find((i: any) => i.id === c.body.id);
    // Thiếu 50 cái × 120.000đ giá vốn = 6.000.000đ > 5 triệu.
    expect([item.amount, item.level]).toEqual(['6000000', 'owner']);
    expect((await call('quanly', 'POST', `/inventory/counts/${c.body.id}/decision`, { approve: true })).body.code).toBe('NEEDS_OWNER_APPROVAL');
    const ok = await call('chu', 'POST', `/inventory/counts/${c.body.id}/decision`, { approve: true });
    expect([ok.body.status, ok.body.value]).toEqual(['approved', '6000000']);
  });

  it('6. Đặt giá chung cả công ty: phải có quyền đặt giá ở mọi chi nhánh', async () => {
    const id = (await pool.query(`select id from items where product_code = 'PT-B'`)).rows[0].id;
    const r = await call('quanly', 'POST', `/catalog/items/${id}/prices`, { price: '120000', branchOnly: false });
    expect([r.status, r.body.code]).toEqual([403, 'PRICE_COMPANY_FORBIDDEN']);
    expect((await call('quanly', 'POST', `/catalog/items/${id}/prices`, { price: '120000', branchOnly: true })).status).toBe(201);
    expect((await call('chu', 'POST', `/catalog/items/${id}/prices`, { price: '110000', branchOnly: false })).status).toBe(201);
  });

  it('5. So phụ tùng với DMS cộng phần bán quầy chưa khai DMS', async () => {
    expect((await call('thungan', 'POST', '/pos/sales', { warehouseId: wh, lines: [{ productCode: 'PT-B', qty: '3' }], payments: [{ method: 'cash', amount: '330000' }] }, randomUUID())).status).toBe(201);
    const pos = await posNetSince(env.db, env.hb.branchId, start);
    expect(pos.get('PT-B')?.toString()).toBe('3');
    // Kho PM 97, DMS vẫn 100 (chưa khai bán quầy): khớp. DMS 98: lệch 2.
    expect(compareParts(new Map([['PT-B', new Decimal(97)]]), new Map([['PT-B', 100]]), pos)).toEqual([]);
    const bad = compareParts(new Map([['PT-B', new Decimal(97)]]), new Map([['PT-B', 98]]), pos);
    expect(bad[0]!.message).toContain('bán quầy chưa khai DMS 3');
  });

  it('9. Xe nhận tạm (chưa có trên đơn giao hàng DMS, chưa có giá vốn) không giao được', async () => {
    expect((await call('thukho', 'POST', '/receiving/vehicles', { warehouseId: wh, vehicles: [{ vin: VIN_STUB, productCode: 'XE-TEST' }] }, randomUUID())).status).toBe(201);
    const s = await call('thungan', 'POST', '/vehicle-sales', { customerId: cust, productCode: 'XE-TEST', model: 'Test', batteryService: 'Thuê pin', vin: VIN_STUB, payments: [{ method: 'bank', amount: '30000000', ref: 'FT26W10STUB01' }] }, randomUUID());
    expect(s.status).toBe(201);
    const ho = { checklist: ['Giấy tờ xe'], photos: ['anh-gia.jpg'], signature: 'chu-ky-gia.png' };
    expect((await call('thungan', 'POST', `/vehicle-sales/${s.body.sale.id}/deliver`, ho, randomUUID())).body.code).toBe('VIN_STUB_PENDING');
    // W22: hoàn chuyển khoản ghi mã giao dịch chuyển trả.
    expect((await call('quanly', 'POST', `/vehicle-sales/${s.body.sale.id}/cancel`, { reason: 'thử xong', refund: true, refundBankRef: 'FT26W10HOAN01' }, randomUUID())).status).toBe(201);
  });

  it('11. Trừ tiền cọc còn lại vào đơn mới: không qua két, không dùng quá phần còn lại', async () => {
    const s = await call('thungan', 'POST', '/vehicle-sales', { customerId: cust, productCode: 'XE-TEST', model: 'Test', batteryService: 'Thuê pin', payments: [{ method: 'cash', amount: '1000000' }] }, randomUUID());
    expect((await call('quanly', 'POST', `/vehicle-sales/${s.body.sale.id}/cancel`, { reason: 'khách đổi xe', refund: false }, randomUUID())).status).toBe(201);
    // Một đơn xe khác đang giữ 2 triệu: phần đó không dùng được.
    const open = await call('thungan', 'POST', '/vehicle-sales', { customerId: cust, productCode: 'XE-TEST', model: 'Test', batteryService: 'Thuê pin', payments: [{ method: 'cash', amount: '2000000' }] }, randomUUID());
    expect(open.status).toBe(201);
    expect((await card()).freeDeposit).toBe('1000000');
    const till = await expectedOf('thungan');
    expect((await call('thungan', 'POST', '/pos/sales', { warehouseId: wh, customerId: cust, lines: [{ productCode: 'PT-A', qty: '6' }], payments: [{ method: 'deposit', amount: '1200000' }] }, randomUUID())).body.code).toBe('DEPOSIT_NOT_ENOUGH');
    const ok = await call('thungan', 'POST', '/pos/sales', { warehouseId: wh, customerId: cust, lines: [{ productCode: 'PT-A', qty: '5' }], payments: [{ method: 'deposit', amount: '1000000' }] }, randomUUID());
    expect(ok.status).toBe(201);
    expect([(await card()).freeDeposit, await expectedOf('thungan')]).toEqual(['0', till]);
    // Dùng hết rồi: gửi thêm lệnh trừ cọc bị chặn.
    expect((await call('thungan', 'POST', '/pos/sales', { warehouseId: wh, customerId: cust, lines: [{ productCode: 'PT-A', qty: '1' }], payments: [{ method: 'deposit', amount: '200000' }] }, randomUUID())).body.code).toBe('DEPOSIT_NOT_ENOUGH');
    expect((await call('quanly', 'POST', `/vehicle-sales/${open.body.sale.id}/cancel`, { reason: 'thử xong', refund: true }, randomUUID())).status).toBe(201);
  });

  it('4a. Mở lại lệnh xưởng đã đóng: đảo chứng từ, tiền đã thu thành tiền cọc, đóng lại trừ cọc', async () => {
    const ro = await call('covan', 'POST', '/workshop/repair-orders', { vin: 'RLLW10RO000000001', customerId: cust, lines: [{ lineType: 'labor', productCode: 'CV-BAODUONG', qty: '1' }] }, randomUUID());
    const path = (s = '') => `/workshop/repair-orders/${ro.body.ro?.id ?? ro.body.id}${s}`;
    await call('covan', 'POST', path('/quote'));
    await call('covan', 'POST', path('/release'));
    const till = await expectedOf('thungan');
    expect((await call('thungan', 'POST', path('/close'), { payments: [{ method: 'cash', amount: '500000' }] }, randomUUID())).status).toBe(201);
    const rev0 = await sum('revenue_service');
    expect((await call('thungan', 'POST', path('/reopen'), { reason: 'ghi nhầm khách' }, randomUUID())).status).toBe(403);
    const key = randomUUID();
    const r = await call('quanly', 'POST', path('/reopen'), { reason: 'ghi nhầm hình thức thu' }, key);
    expect([r.status, r.body.ro.status, r.body.keptAsDeposit]).toEqual([201, 'done', '500000']);
    expect((await call('quanly', 'POST', path('/reopen'), { reason: 'ghi nhầm hình thức thu' }, key)).body.duplicate).toBe(true);
    // Tiền vẫn nằm trong két (không rút ra), khách có 500.000đ tiền cọc.
    expect([await expectedOf('thungan'), (await card()).freeDeposit]).toEqual([(BigInt(till) + 500000n).toString(), '500000']);
    expect(new Decimal(await sum('revenue_service')).minus(rev0).abs().gt(0)).toBe(true);
    const again = await call('thungan', 'POST', path('/close'), { payments: [{ method: 'deposit', amount: '500000' }] }, randomUUID());
    expect([again.status, again.body.ro.status, again.body.ro.debt]).toEqual([201, 'closed', '0']);
    // Doanh thu xưởng chỉ ghi một lần; tiền cọc về 0; két không đổi.
    expect([await sum('revenue_service'), (await card()).freeDeposit, await expectedOf('thungan')]).toEqual([rev0, '0', (BigInt(till) + 500000n).toString()]);
  });

  it('4b. Nhận lại xe đã giao: xe về kho, tiền về tiền cọc, giao lại được', async () => {
    const s = await call('thungan', 'POST', '/vehicle-sales', { customerId: cust, productCode: 'XE-TEST', model: 'Test', batteryService: 'Thuê pin', vin: VIN_A, payments: [{ method: 'cash', amount: '30000000' }] }, randomUUID());
    expect(s.status).toBe(201);
    const id = s.body.sale.id;
    const ho = { checklist: ['Giấy tờ xe'], photos: ['anh-gia.jpg'], signature: 'chu-ky-gia.png' };
    expect((await call('thungan', 'POST', `/vehicle-sales/${id}/deliver`, ho, randomUUID())).body.sale.status).toBe('delivered');
    const inStock = async () => Number((await pool.query(`select coalesce(sum(qty),0) n from stock_ledger where serial = $1`, [VIN_A])).rows[0].n);
    expect(await inStock()).toBe(0);
    // W44 vòng 6: khóa chống trùng là mã của chứng từ khác (chính đơn bán) → báo trùng khóa, không giả vờ đã nhận lại xe.
    const reuse = await call('quanly', 'POST', `/vehicle-sales/${id}/return-delivery`, { reason: 'giao nhầm màu' }, (await pool.query(`select id from documents where doc_type = 'BX' and payload->>'vehicleSaleId' = $1`, [id])).rows[0].id);
    expect([reuse.status, reuse.body.code, await inStock()]).toEqual([409, 'IDEMPOTENCY_CONFLICT', 0]);
    const rk = randomUUID();
    const r = await call('quanly', 'POST', `/vehicle-sales/${id}/return-delivery`, { reason: 'giao nhầm màu' }, rk);
    expect([r.status, r.body.sale.status, await inStock()]).toEqual([201, 'vin_matched', 1]);
    expect((await call('quanly', 'POST', `/vehicle-sales/${id}/return-delivery`, { reason: 'giao nhầm màu' }, rk)).body.duplicate).toBe(true);
    expect(await sum('revenue_vehicle', 'BX')).toBe('0');
    expect((await call('thungan', 'POST', `/vehicle-sales/${id}/deliver`, ho, randomUUID())).body.sale.status).toBe('delivered');
    expect(await inStock()).toBe(0);
    // W43 (Gemini G3): nhận lại lần nữa rồi hủy đơn có hoàn: trả về số đã hoàn và số còn giữ ở tiền cọc (để màn hình báo đúng).
    expect((await call('quanly', 'POST', `/vehicle-sales/${id}/return-delivery`, { reason: 'khách đổi ý' }, randomUUID())).status).toBe(201);
    expect((await call('quanly', 'POST', '/cash/vouchers', { kind: 'other_in', amount: '30000000', method: 'cash', note: 'tiền két giả' }, randomUUID())).status).toBe(201);
    const c = await call('quanly', 'POST', `/vehicle-sales/${id}/cancel`, { reason: 'khách không lấy xe', refund: true }, randomUUID());
    expect([c.status, c.body.refunded, c.body.keptAsDeposit]).toEqual([201, '30000000', '0']);
  });

  it('7. Đợt claim DC gửi lúc chưa có Mã đề nghị: có mã rồi thì sổ công nợ VinFast ghép theo mã', async () => {
    const batch = randomUUID();
    await pool.query(`insert into claim_batches (id, branch_id, batch_no, status, up_to, total) values ($1, $2, 'DC-THU-01', 'sent', current_date, '1500000')`, [batch, env.hb.branchId]);
    await new PostingEngine(env.db).post({
      id: randomUUID(),
      docType: 'CL',
      branchId: env.hb.branchId,
      createdBy: null,
      stock: [],
      money: [
        { account: 'ar_vf_dc', amount: new Decimal(1_500_000), memo: 'Đợt claim thử' },
        { account: 'revenue_vehicle', amount: new Decimal(-1_500_000), memo: 'Đợt claim thử' },
      ],
      payload: { batchId: batch },
    });
    expect((await openItems(env.db, env.hb.branchId, new Date())).find((i) => i.account === 'ar_vf_dc')!.ref).toMatch(/^CL-/);
    await pool.query(`update claim_batches set dms_dc_no = 'N64703DC2612001' where id = $1`, [batch]);
    expect((await openItems(env.db, env.hb.branchId, new Date())).find((i) => i.account === 'ar_vf_dc')!.ref).toBe('N64703DC2612001');
  });
});
