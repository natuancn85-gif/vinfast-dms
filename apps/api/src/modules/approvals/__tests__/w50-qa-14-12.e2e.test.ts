/** Kiểm tra QA 14/12/2026 (10 lỗi): bài hồi quy cho các lỗi sửa ở máy chủ — dữ liệu giả. Lỗi 1, 6 ở finance/__tests__/w47-tra-gop.e2e.test.ts. */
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

describe.skipIf(!TEST_DB_URL)('QA 14/12: hoàn tiền đúng tài khoản, bấm lại sau rớt mạng, nợ cùng lúc, báo trùng khách', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let base: string;
  let env: Awaited<ReturnType<typeof freshDb>>;
  const tokens: Record<string, string> = {};
  const ids: Record<string, string> = {};
  let wh = '';
  let accA = '';
  let accB = '';
  let customerId = '';

  beforeAll(async () => {
    env = await freshDb();
    pool = env.pool;
    process.env.DATABASE_URL = TEST_DB_URL;
    process.env.AUTH_SECRET = 's'.repeat(40);
    const h = await hashPassword('matkhau-gia-1');
    for (const [user, role] of [['quanly', 'manager'], ['quanly2', 'manager']] as const) {
      const u = await pool.query(`insert into users (username, full_name, password_hash, must_change_password) values ($1, $1, $2, false) returning id`, [user, h]);
      ids[user] = u.rows[0].id;
      await pool.query(`insert into user_branch_roles select $1, $2, id from roles where code = $3`, [u.rows[0].id, env.hb.branchId, role]);
    }
    await pool.query(`update roles set permissions = permissions || '{cash.collect,sales.manage}' where code = 'manager'`);
    wh = (await pool.query(`select id from warehouses where branch_id = $1 and kind = 'main'`, [env.hb.branchId])).rows[0].id;
    const company = (await pool.query(`select company_id from branches where id = $1`, [env.hb.branchId])).rows[0].company_id;
    const part = await pool.query(`insert into items (company_id, kind, product_code, name, tracking, source) values ($1, 'part', 'PT-QA', 'PT-QA', 'qty', 'manual') returning id`, [company]);
    await pool.query(`insert into item_prices (item_id, kind, price, effective_from, source) values ($1, 'retail', '1500000', now() - interval '1 day', 'manual')`, [part.rows[0].id]);
    const part2 = await pool.query(`insert into items (company_id, kind, product_code, name, tracking, source) values ($1, 'part', 'PT-QA2', 'PT-QA2', 'qty', 'manual') returning id`, [company]);
    await pool.query(`insert into item_prices (item_id, kind, price, effective_from, source) values ($1, 'retail', '1500000', now() - interval '1 day', 'manual')`, [part2.rows[0].id]);
    const car = await pool.query(`insert into items (company_id, kind, product_code, name, tracking, source) values ($1, 'vehicle', 'EVO_QA_GIA', 'EVO_QA_GIA', 'serial', 'manual') returning id`, [company]);
    await pool.query(`insert into item_prices (item_id, kind, price, effective_from, source) values ($1, 'retail', '30000000', now() - interval '1 day', 'manual')`, [car.rows[0].id]);
    await new PostingEngine(env.db).post({ id: randomUUID(), docType: 'OB', branchId: env.hb.branchId, createdBy: null, money: [], stock: [{ warehouseId: wh, itemKind: 'part', productCode: 'PT-QA', qty: new Decimal(20), value: new Decimal(20_000_000) }, { warehouseId: wh, itemKind: 'part', productCode: 'PT-QA2', qty: new Decimal(20), value: new Decimal(20_000_000) }] });
    // Hai tài khoản ngân hàng: A mặc định, B khách chuyển vào.
    await pool.query(`update bank_accounts set is_default = false where company_id = $1`, [company]);
    accA = (await pool.query(`insert into bank_accounts (company_id, bank_name, account_no, account_name, is_default) values ($1, 'Vietcombank', '0000000001', 'CUA HANG GIA', true) returning id`, [company])).rows[0].id;
    accB = (await pool.query(`insert into bank_accounts (company_id, bank_name, account_no, account_name, is_default) values ($1, 'BIDV', '0000000002', 'CUA HANG GIA', false) returning id`, [company])).rows[0].id;
    const { AppModule } = await import('../../../app.module.js');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost') + '/api/v1';
    for (const n of ['quanly', 'quanly2']) {
      const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: n, password: 'matkhau-gia-1' }) });
      tokens[n] = ((await r.json()) as { token: string }).token;
      await call(n, 'POST', '/cash/shifts', { openingCash: '0' }, randomUUID());
    }
    customerId = (await call('quanly', 'POST', '/customers', { name: 'Khách Giả QA', phone: '0901000001' })).body.id;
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
  const refundAccount = async (refId: string, source: string) =>
    (await pool.query(`select bank_account_id a from payments where ref_id = $1 and source = $2 and direction = 'out' and method = 'bank'`, [refId, source])).rows.map((r) => r.a);

  it('lỗi 2: khách trả hàng quầy hoàn chuyển khoản → từ đúng tài khoản đã nhận (không về tài khoản mặc định)', async () => {
    const s = await call('quanly', 'POST', '/pos/sales', { warehouseId: wh, customerId, lines: [{ productCode: 'PT-QA', qty: '1' }], payments: [{ method: 'bank', amount: '1500000', ref: 'FTQA000001', bankAccountId: accB }] }, randomUUID());
    expect(s.status).toBe(201);
    const r = await call('quanly', 'POST', `/pos/sales/${s.body.sale.id}/return`, { lines: [{ productCode: 'PT-QA', qty: '1' }], method: 'bank', bankRef: 'HOANQA0001', reason: 'khách đổi ý' }, randomUUID());
    expect(r.status).toBe(201);
    expect(await refundAccount(s.body.sale.id, 'refund')).toEqual([accB]);
  });

  it('lỗi 2: hủy đơn xe hoàn tiền chuyển khoản → hoàn từ đúng tài khoản đã nhận', async () => {
    const v = await call('quanly', 'POST', '/vehicle-sales', { customerId, productCode: 'EVO_QA_GIA', model: 'EVO', batteryService: 'Thuê pin', payments: [{ method: 'bank', amount: '5000000', ref: 'FTQA000002', bankAccountId: accB }] }, randomUUID());
    expect(v.status).toBe(201);
    const c = await call('quanly', 'POST', `/vehicle-sales/${v.body.sale.id}/cancel`, { reason: 'khách không mua', refund: true, refundBankRef: 'HOANQA0002' }, randomUUID());
    expect(c.status).toBe(201);
    expect(await refundAccount(v.body.sale.id, 'vehicle_refund')).toEqual([accB]);
    expect(accA).not.toBe(accB);
  });

  it('lỗi 3: bấm lại cùng khóa sau rớt mạng nhưng đã đổi tiền mặt → chuyển khoản: báo IDEMPOTENCY_CONFLICT, không báo "đã bán"', async () => {
    const key = randomUUID();
    const body = { warehouseId: wh, customerId, lines: [{ productCode: 'PT-QA', qty: '1' }], payments: [{ method: 'cash', amount: '1500000' }] };
    expect((await call('quanly', 'POST', '/pos/sales', body, key)).status).toBe(201);
    expect((await call('quanly', 'POST', '/pos/sales', body, key)).body.duplicate).toBe(true);
    const changed = await call('quanly', 'POST', '/pos/sales', { ...body, payments: [{ method: 'bank', amount: '1500000', ref: 'FTQA000003' }] }, key);
    expect([changed.status, changed.body.code]).toEqual([409, 'IDEMPOTENCY_CONFLICT']);
    const vkey = randomUUID();
    const vbody = { customerId, productCode: 'EVO_QA_GIA', model: 'EVO', batteryService: 'Thuê pin', payments: [{ method: 'cash', amount: '1000000' }] };
    expect((await call('quanly', 'POST', '/vehicle-sales', vbody, vkey)).status).toBe(201);
    expect((await call('quanly', 'POST', '/vehicle-sales', { ...vbody, payments: [{ method: 'cash', amount: '3000000' }] }, vkey)).body.code).toBe('IDEMPOTENCY_CONFLICT');
  });

  it('lỗi 4: hai đơn quầy cho cùng khách nợ ghi cùng lúc: đơn sau thấy nợ của đơn trước (vượt ngưỡng quản lý → chủ đại lý duyệt)', async () => {
    const c = (await call('quanly', 'POST', '/customers', { name: 'Khách Nợ Giả', phone: '0901000002' })).body.id;
    // Hai mã khác nhau (khóa tồn kho khác nhau): chỉ khóa nợ của khách mới bắt hai đơn chạy lần lượt.
    const debtSale = (code: string) => ({ warehouseId: wh, customerId: c, lines: [{ productCode: code, qty: '1' }], payments: [] });
    const rs = await Promise.all([call('quanly', 'POST', '/pos/sales', debtSale('PT-QA'), randomUUID()), call('quanly2', 'POST', '/pos/sales', debtSale('PT-QA2'), randomUUID())]);
    // Ngưỡng quản lý bán quầy 2 triệu: một đơn nợ 1,5 triệu qua, đơn thứ hai (tổng nợ 3 triệu) phải chủ đại lý.
    expect(rs.map((r) => r.status).sort()).toEqual([201, 403]);
    expect(rs.find((r) => r.status === 403)!.body.approval.level).toBe('owner');
  });

  it('lỗi 9: tạo khách trùng SĐT của khách nhân viên khác phụ trách → không lộ tên khách đó', async () => {
    const owned = await call('quanly2', 'POST', '/customers', { name: 'Tên Bí Mật Giả', phone: '0901000003', ownerUserId: ids.quanly2 });
    expect(owned.status).toBe(201);
    await pool.query(`update users set view_others_customers = false where id = $1`, [ids.quanly]);
    const dup = await call('quanly', 'POST', '/customers', { name: 'Ai Đó', phone: '0901000003' });
    expect([dup.status, dup.body.code]).toEqual([409, 'CUSTOMER_PHONE_TAKEN']);
    expect(dup.body.message).not.toContain('Tên Bí Mật Giả');
    await pool.query(`update users set view_others_customers = true where id = $1`, [ids.quanly]);
    expect((await call('quanly', 'POST', '/customers', { name: 'Ai Đó', phone: '0901000003' })).body.message).toContain('Tên Bí Mật Giả');
  });
});
