/** Kiểm tra QA 14/12/2026 vòng 3: bấm lại cùng khóa (sau rớt mạng) mà nội dung đã đổi → 409, không trả chứng từ cũ như đã ghi theo số mới. Dữ liệu giả. */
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

describe.skipIf(!TEST_DB_URL)('QA 14/12 vòng 3: bấm lại cùng khóa mà đã sửa nội dung', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let base: string;
  let env: Awaited<ReturnType<typeof freshDb>>;
  let token = '';
  let wh = '';
  let customerId = '';
  const VIN = 'RPXQA3AAA00000001';

  beforeAll(async () => {
    env = await freshDb();
    pool = env.pool;
    process.env.DATABASE_URL = TEST_DB_URL;
    process.env.AUTH_SECRET = 's'.repeat(40);
    const h = await hashPassword('matkhau-gia-1');
    const u = await pool.query(`insert into users (username, full_name, password_hash, must_change_password) values ('chu3', 'Chủ giả', $1, false) returning id`, [h]);
    await pool.query(`insert into user_branch_roles select $1, $2, id from roles where code = 'owner'`, [u.rows[0].id, env.hb.branchId]);
    wh = (await pool.query(`select id from warehouses where branch_id = $1 and kind = 'main'`, [env.hb.branchId])).rows[0].id;
    const company = (await pool.query(`select company_id from branches where id = $1`, [env.hb.branchId])).rows[0].company_id;
    for (const [code, kind, price] of [
      ['PT-Q3-A', 'part', '200000'],
      ['PT-Q3-B', 'part', '50000'],
      ['CV-Q3', 'labor', '100000'],
    ]) {
      const it = await pool.query(`insert into items (company_id, kind, product_code, name, tracking, source) values ($1, $2, $3, $3, $4, 'manual') returning id`, [company, kind, code, kind === 'labor' ? 'none' : 'qty']);
      await pool.query(`insert into item_prices (item_id, kind, price, effective_from, source) values ($1, 'retail', $2, now() - interval '1 day', 'manual')`, [it.rows[0].id, price]);
    }
    await new PostingEngine(env.db).post({
      id: randomUUID(),
      docType: 'OB',
      branchId: env.hb.branchId,
      createdBy: null,
      money: [],
      stock: [
        { warehouseId: wh, itemKind: 'part', productCode: 'PT-Q3-A', qty: new Decimal(20), value: new Decimal(2_000_000) },
        { warehouseId: wh, itemKind: 'part', productCode: 'PT-Q3-B', qty: new Decimal(20), value: new Decimal(600_000) },
      ],
    });
    const { AppModule } = await import('../../../app.module.js');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost') + '/api/v1';
    const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'chu3', password: 'matkhau-gia-1' }) });
    token = ((await r.json()) as { token: string }).token;
    await call('POST', '/cash/shifts', { openingCash: '0' }, randomUUID());
    customerId = (await call('POST', '/customers', { name: 'Khách Giả QA3', phone: '0903000001' })).body.id;
  });
  afterAll(async () => {
    await app?.close();
    await pool?.end();
  });

  const call = async (method: string, path: string, body?: unknown, key?: string) => {
    const r = await fetch(`${base}${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, 'x-branch-id': env.hb.branchId, ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(key ? { 'idempotency-key': key } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, body: (await r.json().catch(() => null)) as any };
  };

  it('lỗi 1, 2: màn Sửa chữa gộp — bấm lại cùng khóa mà đổi cách trả hay đổi dòng → 409; gửi y hệt vẫn trả lệnh cũ', async () => {
    const body = { kind: 'repair', vin: VIN, customerId, lines: [{ lineType: 'part', productCode: 'PT-Q3-A', qty: '1' }, { lineType: 'labor', productCode: 'CV-Q3', qty: '1' }], finish: true, payments: [{ method: 'cash', amount: '300000' }] };
    const k = randomUUID();
    const a = await call('POST', '/workshop/quick', body, k);
    expect([a.status, a.body.status, a.body.paid]).toEqual([201, 'closed', '300000']);
    // Rớt mạng, người làm đổi sang chuyển khoản rồi bấm lại: không được báo "đã thu" như chuyển khoản.
    const bank = await call('POST', '/workshop/quick', { ...body, payments: [{ method: 'bank', amount: '300000', ref: 'FT-QA3-1' }] }, k);
    expect([bank.status, bank.body.code]).toEqual([409, 'IDEMPOTENCY_CONFLICT']);
    // Đổi dòng (thêm phụ tùng) cùng khóa: không trả lệnh cũ.
    const more = await call('POST', '/workshop/quick', { ...body, lines: [...body.lines, { lineType: 'part', productCode: 'PT-Q3-B', qty: '1' }] }, k);
    expect([more.status, more.body.code]).toEqual([409, 'IDEMPOTENCY_CONFLICT']);
    const same = await call('POST', '/workshop/quick', body, k);
    expect([same.status, same.body.id]).toEqual([201, a.body.id]);
    const got = (await pool.query(`select method, sum(amount)::text s from payments where ref_id = $1 group by 1`, [a.body.id])).rows;
    expect(got).toEqual([{ method: 'cash', s: '300000' }]);
  });

  it('lỗi 9: xuất phụ tùng cho lệnh — bấm lại cùng khóa mà đổi số lượng → 409, kho chỉ trừ một lần', async () => {
    const ro = await call('POST', '/workshop/quick', { kind: 'repair', vin: VIN, customerId, lines: [{ lineType: 'labor', productCode: 'CV-Q3', qty: '1' }], finish: false }, randomUUID());
    expect(ro.body.status).toBe('in_progress');
    const k = randomUUID();
    const one = await call('POST', `/workshop/repair-orders/${ro.body.id}/issue`, { warehouseId: wh, lines: [{ productCode: 'PT-Q3-B', qty: '1' }] }, k);
    expect(one.status).toBe(201);
    const two = await call('POST', `/workshop/repair-orders/${ro.body.id}/issue`, { warehouseId: wh, lines: [{ productCode: 'PT-Q3-B', qty: '3' }] }, k);
    expect([two.status, two.body.code]).toEqual([409, 'IDEMPOTENCY_CONFLICT']);
    expect((await call('POST', `/workshop/repair-orders/${ro.body.id}/issue`, { warehouseId: wh, lines: [{ productCode: 'PT-Q3-B', qty: '1' }] }, k)).body.duplicate).toBe(true);
    const q = (await pool.query(`select sum(qty)::text q from stock_ledger where product_code = 'PT-Q3-B'`)).rows[0].q;
    expect(new Decimal(q).toString()).toBe('19');
  });

  it('lỗi 5: nhập hàng ngoài — bấm lại cùng khóa mà sửa giá nhập → 409 (giá vốn, nợ nhà cung cấp không lệch với màn)', async () => {
    const k = randomUUID();
    const body = { warehouseId: wh, supplier: 'NCC Giả QA3', lines: [{ productCode: 'PT-Q3-A', qty: '5', unitCost: '90000' }] };
    expect((await call('POST', '/receiving/manual', body, k)).status).toBe(201);
    const changed = await call('POST', '/receiving/manual', { ...body, lines: [{ productCode: 'PT-Q3-A', qty: '5', unitCost: '95000' }] }, k);
    expect([changed.status, changed.body.code]).toEqual([409, 'IDEMPOTENCY_CONFLICT']);
    expect((await call('POST', '/receiving/manual', body, k)).body.duplicate).toBe(true);
  });

  it('lỗi 8: chuyển kho — bấm lại cùng khóa mà đổi số lượng → 409', async () => {
    const k = randomUUID();
    const body = { fromWarehouseId: wh, toWarehouseId: env.kb.mainWarehouseId, lines: [{ productCode: 'PT-Q3-A', qty: '2' }] };
    const a = await call('POST', '/inventory/transfers', body, k);
    expect(a.status).toBe(201);
    const b = await call('POST', '/inventory/transfers', { ...body, lines: [{ productCode: 'PT-Q3-A', qty: '4' }] }, k);
    expect([b.status, b.body.code]).toEqual([409, 'IDEMPOTENCY_CONFLICT']);
    expect((await call('POST', '/inventory/transfers', body, k)).body.duplicate).toBe(true);
  });
});
