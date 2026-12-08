/** W40 — kiểm toán Gemini vòng 6: số khung đúng kho, nộp gộp nhiều ca + tài khoản ngân hàng, ca đầu mở 0đ, tự sửa hình thức, bảng giá chi nhánh khác. */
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
import { LoginLimiter } from '../../platform/services/login-limit.js';

describe.skipIf(!TEST_DB_URL)('W40: Gemini vòng 6', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let base: string;
  let env: Awaited<ReturnType<typeof freshDb>>;
  const tokens: Record<string, string> = {};
  let wh = '';

  beforeAll(async () => {
    env = await freshDb();
    pool = env.pool;
    process.env.DATABASE_URL = TEST_DB_URL;
    process.env.AUTH_SECRET = 's'.repeat(40);
    const h = await hashPassword('matkhau-w40-g6');
    for (const [user, role] of [
      ['thungan', 'cashier'],
      ['quanly', 'manager'],
      ['chu', 'owner'],
      ['thukho', 'warehouse'],
      ['ketoan', 'accountant'],
    ] as const) {
      const u = await pool.query(`insert into users (username, full_name, password_hash, must_change_password) values ($1, $1, $2, false) returning id`, [user, h]);
      await pool.query(`insert into user_branch_roles select $1, $2, id from roles where code = $3`, [u.rows[0].id, env.hb.branchId, role]);
    }
    wh = (await pool.query(`select id from warehouses where branch_id = $1 and kind = 'main'`, [env.hb.branchId])).rows[0].id;
    const company = (await pool.query(`select company_id from branches where id = $1`, [env.hb.branchId])).rows[0].company_id;
    for (const [code, price] of [
      ['PT-W40-OC', '400'],
      ['PT-W40-C', '300000'],
    ]) {
      const it = await pool.query(`insert into items (company_id, kind, product_code, name, tracking, source, uom) values ($1, 'part', $2, $2, 'qty', 'manual', 'Cái') returning id`, [company, code]);
      await pool.query(`insert into item_prices (item_id, kind, price, effective_from, source) values ($1, 'retail', $2, now() - interval '40 days', 'manual')`, [it.rows[0].id, price]);
    }
    await new PostingEngine(env.db).post({
      id: randomUUID(),
      docType: 'OB',
      branchId: env.hb.branchId,
      createdBy: null,
      money: [],
      stock: [
        { warehouseId: wh, itemKind: 'part', productCode: 'PT-W40-OC', qty: new Decimal(100), value: new Decimal(20_000) },
        { warehouseId: wh, itemKind: 'part', productCode: 'PT-W40-C', qty: new Decimal(20), value: new Decimal(4_000_000) },
      ],
    });
    const { AppModule } = await import('../../../app.module.js');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost') + '/api/v1';
    for (const n of ['thungan', 'quanly', 'chu', 'thukho', 'ketoan']) {
      const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: n, password: 'matkhau-w40-g6' }) });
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
  const acct = async (a: string) => (await pool.query(`select coalesce(sum(amount),0)::text s from money_ledger where account = $1`, [a])).rows[0].s as string;

  const sellCash = (user: string, amount = '300000') =>
    call(user, 'POST', '/pos/sales', { warehouseId: wh, lines: [{ productCode: 'PT-W40-C', qty: '1' }], payments: [{ method: 'cash', amount }] }, randomUUID());
  const handovers = async () => (await call('ketoan', 'GET', '/cash/handovers')).body;


  it('1. Xuất số khung phải đúng kho đang giữ và đúng mã hàng', async () => {
    const eng = new PostingEngine(env.db);
    const vin = 'RLHG6TEST0000001';
    await eng.post({ id: randomUUID(), docType: 'OB', branchId: env.hb.branchId, createdBy: null, money: [], stock: [{ warehouseId: wh, itemKind: 'vehicle', productCode: 'XE-G6-A', serial: vin, qty: new Decimal(1), value: new Decimal(20_000_000) }] });
    const out = (warehouseId: string, productCode: string, branchId: string) =>
      eng.post({ id: randomUUID(), docType: 'XN', branchId, createdBy: null, money: [], stock: [{ warehouseId, itemKind: 'vehicle', productCode, serial: vin, qty: new Decimal(-1), value: new Decimal(-20_000_000) }] });
    await expect(out(env.kb.mainWarehouseId, 'XE-G6-A', env.kb.branchId)).rejects.toMatchObject({ code: 'SERIAL_NOT_IN_WAREHOUSE' });
    await expect(out(wh, 'XE-G6-B', env.hb.branchId)).rejects.toMatchObject({ code: 'SERIAL_NOT_IN_WAREHOUSE' });
    await out(wh, 'XE-G6-A', env.hb.branchId);
  });

  it('2. Mở ca khác 0đ: câu báo nói rõ phải mở 0đ (không in "ca trước kết với 0đ")', async () => {
    expect((await call('chu', 'POST', '/cash/shifts', { openingCash: '0' }, randomUUID())).status).toBe(201);
    expect((await call('chu', 'POST', '/cash/shifts/close', { countedCash: '0' })).status).toBe(201);
    const r = await call('chu', 'POST', '/cash/shifts', { openingCash: '500000' }, randomUUID());
    expect([r.status, r.body.code]).toEqual([400, 'SHIFT_OPENING_GAP']);
    expect(r.body.message).toContain('ca mới mở với 0đ');
  });

  it('3. Quản lý không tự sửa khoản thu tiền mặt của mình sang chuyển khoản', async () => {
    expect((await call('quanly', 'POST', '/cash/shifts', { openingCash: '0' }, randomUUID())).status).toBe(201);
    expect((await sellCash('quanly')).status).toBe(201);
    const pid = (await pool.query(`select p.id from payments p join users u on u.id = p.created_by where u.username = 'quanly' and p.method = 'cash' order by p.created_at desc limit 1`)).rows[0].id;
    const r = await call('quanly', 'POST', `/cash/payments/${pid}/fix`, { method: 'bank', bankRef: 'FT99887766', reason: 'khách chuyển khoản' }, randomUUID());
    expect([r.status, r.body.code]).toEqual([403, 'PAYMENT_FIX_SELF']);
  });

  it('4. Kế toán nộp gộp nhiều ca vào ngân hàng: một chứng từ, một mã, tiền vào tài khoản mặc định', async () => {
    const company = (await pool.query(`select company_id from branches where id = $1`, [env.hb.branchId])).rows[0].company_id;
    const acc = (await pool.query(`insert into bank_accounts (company_id, bank_name, account_no, account_name, is_default) values ($1, 'NH Giả', '0001112223', 'DAI LY GIA', true) returning id`, [company])).rows[0].id;
    expect((await call('quanly', 'PUT', '/cash/handover-method', { method: 'bank' })).status).toBe(200);
    const a = await call('quanly', 'POST', '/cash/shifts/close', { countedCash: '300000' });
    expect((await call('thungan', 'POST', '/cash/shifts', { openingCash: '0' }, randomUUID())).status).toBe(201);
    expect((await sellCash('thungan')).status).toBe(201);
    const b = await call('thungan', 'POST', '/cash/shifts/close', { countedCash: '300000' });
    const bank0 = new Decimal(await acct('bank'));
    const key = randomUUID();
    const r = await call('ketoan', 'POST', '/cash/handovers', { shiftIds: [a.body.id, b.body.id], bankRef: 'NOPGOP20261208' }, key);
    expect(r.status).toBe(201);
    expect(new Decimal(await acct('bank')).minus(bank0).toFixed(0)).toBe('600000');
    const pays = (await pool.query(`select amount, bank_account_id from payments where source = 'deposit_bank' and bank_ref = 'NOPGOP20261208'`)).rows;
    expect(pays).toEqual([{ amount: '600000', bank_account_id: acc }]);
    const sum = (await call('ketoan', 'GET', '/bank-accounts/summary')).body.find((x: any) => x.id === acc);
    expect(sum.moneyIn).toBe('600000');
    expect((await call('ketoan', 'POST', '/cash/handovers', { shiftIds: [a.body.id, b.body.id], bankRef: 'NOPGOP20261208' }, key)).body.duplicate).toBe(true);
    expect((await handovers()).shifts).toEqual([]);
  });

  it('5. Bảng giá áp cho chi nhánh mình không được đặt giá → chặn', async () => {
    const all = await call('quanly', 'POST', '/catalog/price-books', { name: 'Bảng G6 mọi chi nhánh', branchIds: [] });
    expect([all.status, all.body.code]).toEqual([403, 'PRICE_BOOK_SCOPE']);
    const other = await call('quanly', 'POST', '/catalog/price-books', { name: 'Bảng G6 Kim Bôi', branchIds: [env.kb.branchId] });
    expect(other.body.code).toBe('PRICE_BOOK_SCOPE');
    expect((await call('quanly', 'POST', '/catalog/price-books', { name: 'Bảng G6 Hòa Bình', branchIds: [env.hb.branchId] })).status).toBe(201);
    // Chủ có quyền ở mọi chi nhánh → được.
    await pool.query(`insert into user_branch_roles select u.id, $1, r.id from users u, roles r where u.username = 'chu' and r.code = 'owner'`, [env.kb.branchId]);
    expect((await call('chu', 'POST', '/catalog/price-books', { name: 'Bảng G6 chủ', branchIds: [] })).status).toBe(201);
  });

  it('6. Bộ chống dò mật khẩu đầy bộ nhớ không xóa tên đang bị khóa', () => {
    const l = new LoginLimiter(() => 1_000);
    for (let i = 0; i < 5; i++) l.fail('chu', '1.1.1.1');
    expect(l.waitMinutes('chu', '9.9.9.9')).toBeGreaterThan(0);
    for (let i = 0; i < 5_001; i++) l.fail(`x${i}`, `2.0.${i >> 8}.${i & 255}`);
    expect(l.waitMinutes('chu', '9.9.9.9')).toBeGreaterThan(0);
  });

  it('7. Một lệnh hai ĐXBH ghi sổ cùng lúc: giá vốn chia theo phần đề nghị, không ghi trùng', async () => {
    const b = env.hb.branchId;
    const ro = (await pool.query(`insert into repair_orders (ro_no, branch_id, vin, opened_at, status, dms_ro_no) values ('RO-G6', $1, 'RLHG6WTY00000001', now(), 'closed', 'LSCG6') returning id`, [b])).rows[0].id;
    await pool.query(
      `insert into repair_order_lines (ro_id, line_no, line_type, product_code, name, pay_type, qty, unit_price, discount, amount, vat_rate, qty_issued, qty_returned, cost)
       values ($1, 1, 'part', 'PT-W40-C', 'PT', 'warranty', 1, 3000000, 0, 3000000, 10, 1, 0, 2000000)`,
      [ro],
    );
    await pool.query(`insert into dms_warranty_claims (dms_wc_no, branch_id, dms_status, dms_ro_no, total_requested, approved_amount) values ('WCG6A', $1, 'Đã duyệt', 'LSCG6', 1000000, 1000000), ('WCG6B', $1, 'Đã duyệt', 'LSCG6', 1000000, 1000000)`, [b]);
    const [x, y] = await Promise.all(['WCG6A', 'WCG6B'].map((w) => call('ketoan', 'POST', `/vf-ledger/warranty/${w}/book`, undefined, randomUUID())));
    expect([x!.status, y!.status]).toEqual([201, 201]);
    const costs = (await pool.query(`select dms_wc_no, cost from wty_bookings where ro_id = $1 order by dms_wc_no`, [ro])).rows;
    expect(costs).toEqual([{ dms_wc_no: 'WCG6A', cost: '1000000' }, { dms_wc_no: 'WCG6B', cost: '1000000' }]);
  });
});
