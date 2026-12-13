/** W45: sửa các lỗi của 3 vòng kiểm tra bảo mật / tiền / kho ngày 13/12/2026 — mỗi điểm một kiểm thử, chạy như người dùng thật qua HTTP. */
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Decimal } from '@vin/shared';
import { clientIp } from '../../../common/request-context.js';
import { freshDb, TEST_DB_URL } from '../../../test-kit/db.js';
import { PostingEngine } from '../../ledger/index.js';
import { hashPassword } from '../../platform/index.js';

describe('W45: địa chỉ người gọi', () => {
  it('máy lạ gọi thẳng: không tin header tự gửi; qua máy trung gian nội bộ: lấy địa chỉ cuối của x-forwarded-for', () => {
    expect(clientIp({ socket: { remoteAddress: '203.0.113.9' }, headers: { 'cf-connecting-ip': '1.2.3.4', 'x-forwarded-for': '5.6.7.8' } })).toBe('203.0.113.9');
    process.env.TRUSTED_PROXIES = '172.';
    expect(clientIp({ socket: { remoteAddress: '172.18.0.2' }, headers: { 'cf-connecting-ip': '1.2.3.4', 'x-forwarded-for': '5.6.7.8, 198.51.100.7' } })).toBe('198.51.100.7');
  });
});

describe.skipIf(!TEST_DB_URL)('W45: sửa theo 3 vòng kiểm tra 13/12', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let base: string;
  let env: Awaited<ReturnType<typeof freshDb>>;
  const tokens: Record<string, string> = {};
  let wh = '';
  let showroom = '';
  let cust = '';
  const VIN = 'RLLW45TEST0000001';

  beforeAll(async () => {
    env = await freshDb();
    pool = env.pool;
    process.env.DATABASE_URL = TEST_DB_URL;
    process.env.AUTH_SECRET = 's'.repeat(40);
    const h = await hashPassword('matkhau-gia-1');
    for (const [user, role, both, mustChange] of [
      ['thungan', 'cashier', false, false],
      ['quanly', 'manager', true, false],
      ['chu', 'owner', true, false],
      ['thukho', 'warehouse', true, false],
      ['nguoimoi', 'cashier', false, true],
    ] as const) {
      const u = await pool.query(`insert into users (username, full_name, password_hash, must_change_password) values ($1, $1, $2, $3) returning id`, [user, h, mustChange]);
      for (const b of both ? [env.hb.branchId, env.kb.branchId] : [env.hb.branchId]) await pool.query(`insert into user_branch_roles select $1, $2, id from roles where code = $3`, [u.rows[0].id, b, role]);
    }
    wh = (await pool.query(`select id from warehouses where branch_id = $1 and kind = 'main'`, [env.hb.branchId])).rows[0].id;
    showroom = (await pool.query(`select id from warehouses where branch_id = $1 and kind = 'showroom'`, [env.hb.branchId])).rows[0].id;
    const company = (await pool.query(`select company_id from branches where id = $1`, [env.hb.branchId])).rows[0].company_id;
    for (const [kind, code, price, tracking] of [
      ['part', 'PT-W45', '200000', 'qty'],
      ['vehicle', 'XE-W45', '30000000', 'serial'],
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
        { warehouseId: wh, itemKind: 'part', productCode: 'PT-W45', qty: new Decimal(100), value: new Decimal(12_000_000) },
        { warehouseId: showroom, itemKind: 'vehicle', productCode: 'XE-W45', serial: VIN, qty: new Decimal(1), value: new Decimal(25_000_000) },
      ],
    });
    const { AppModule } = await import('../../../app.module.js');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost') + '/api/v1';
    for (const n of ['thungan', 'quanly', 'chu', 'thukho', 'nguoimoi']) {
      const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: n, password: 'matkhau-gia-1' }) });
      tokens[n] = ((await r.json()) as { token: string }).token;
    }
    for (const u of ['thungan', 'quanly', 'chu']) await call(u, 'POST', '/cash/shifts', { openingCash: '20000000' }, randomUUID());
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

  it('vòng 1 lỗi 3: mật khẩu tạm chưa đổi thì không lách được bằng ?x=/auth/me', async () => {
    expect((await call('nguoimoi', 'GET', '/auth/me')).status).toBe(200);
    expect((await call('nguoimoi', 'GET', '/customers?x=/auth/me')).status).toBe(403);
  });

  it('vòng 3 lỗi 7: bấm lại cùng khóa gửi nhưng giỏ hàng đã sửa → báo trùng khóa, không báo "đã bán" theo giỏ mới', async () => {
    const key = randomUUID();
    const body = { warehouseId: wh, lines: [{ productCode: 'PT-W45', qty: '1' }], payments: [{ method: 'cash', amount: '200000' }] };
    expect((await call('thungan', 'POST', '/pos/sales', body, key)).status).toBe(201);
    expect((await call('thungan', 'POST', '/pos/sales', body, key)).body.duplicate).toBe(true);
    const edited = await call('thungan', 'POST', '/pos/sales', { ...body, lines: [{ productCode: 'PT-W45', qty: '3' }], payments: [{ method: 'cash', amount: '600000' }] }, key);
    expect([edited.status, edited.body.code]).toEqual([409, 'IDEMPOTENCY_CONFLICT']);
  });

  it('vòng 3 lỗi 2: quản lý chia nhỏ phiếu chi không né được ngưỡng chủ đại lý', async () => {
    expect((await call('quanly', 'POST', '/cash/vouchers', { kind: 'expense', amount: '3000000', method: 'cash', note: 'sửa mái lần 1' }, randomUUID())).status).toBe(201);
    const second = await call('quanly', 'POST', '/cash/vouchers', { kind: 'expense', amount: '3000000', method: 'cash', note: 'sửa mái lần 2' }, randomUUID());
    expect([second.status, second.body.approval?.level]).toEqual([403, 'owner']);
  });

  it('vòng 2 lỗi 1 + 3: xe đã ghép đơn không chuyển chi nhánh được; hàng treo "Đang chuyển" bên gửi nhận lại được', async () => {
    const s = await call('thungan', 'POST', '/vehicle-sales', { customerId: cust, productCode: 'XE-W45', model: 'Test', batteryService: 'Thuê pin', vin: VIN, payments: [{ method: 'cash', amount: '1000000' }] }, randomUUID());
    expect(s.status).toBe(201);
    const kbWh = (await pool.query(`select id from warehouses where branch_id = $1 and kind = 'showroom'`, [env.kb.branchId])).rows[0].id;
    const t = await call('thukho', 'POST', '/inventory/transfers', { fromWarehouseId: showroom, toWarehouseId: kbWh, lines: [{ productCode: 'XE-W45', serial: VIN }] }, randomUUID());
    expect(t.body.code).toBe('VIN_RESERVED');
    const kbMain = (await pool.query(`select id from warehouses where branch_id = $1 and kind = 'main'`, [env.kb.branchId])).rows[0].id;
    const p = await call('thukho', 'POST', '/inventory/transfers', { fromWarehouseId: wh, toWarehouseId: kbMain, lines: [{ productCode: 'PT-W45', qty: '5' }] }, randomUUID());
    expect(p.status).toBe(201);
    const qty = async () => (await pool.query(`select coalesce(sum(qty), 0)::text s from stock_ledger where warehouse_id = $1 and product_code = 'PT-W45'`, [wh])).rows[0].s;
    const before = new Decimal(await qty());
    const id = p.body.transfer?.id ?? p.body.id;
    const back = await call('quanly', 'POST', `/inventory/transfers/${id}/return`, { reason: 'bên nhận không nhận hàng' }, randomUUID());
    expect(back.status).toBe(201);
    expect(new Decimal(await qty()).minus(before).toString()).toBe('5');
  });
});
