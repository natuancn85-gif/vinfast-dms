/** W45 (tiếp): sửa các lỗi của vòng kiểm tra 7 và 8 ngày 13/12/2026 — dữ liệu giả. */
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { freshDb, TEST_DB_URL } from '../../../test-kit/db.js';
import { hashPassword } from '../../platform/index.js';

describe.skipIf(!TEST_DB_URL)('W45: sửa theo vòng kiểm tra 7 và 8', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let base: string;
  let env: Awaited<ReturnType<typeof freshDb>>;
  const tokens: Record<string, string> = {};

  beforeAll(async () => {
    env = await freshDb();
    pool = env.pool;
    process.env.DATABASE_URL = TEST_DB_URL;
    process.env.AUTH_SECRET = 's'.repeat(40);
    const h = await hashPassword('matkhau-gia-1');
    for (const [user, role] of [['quanly', 'manager'], ['quanly2', 'manager'], ['chu', 'owner']] as const) {
      const u = await pool.query(`insert into users (username, full_name, password_hash, must_change_password) values ($1, $1, $2, false) returning id`, [user, h]);
      for (const b of [env.hb.branchId, env.kb.branchId]) await pool.query(`insert into user_branch_roles select $1, $2, id from roles where code = $3`, [u.rows[0].id, b, role]);
    }
    const company = (await pool.query(`select company_id from branches where id = $1`, [env.hb.branchId])).rows[0].company_id;
    await pool.query(`insert into items (company_id, kind, product_code, name, tracking, source) values ($1, 'part', 'PT-V7', 'PT-V7', 'qty', 'manual')`, [company]);
    const { AppModule } = await import('../../../app.module.js');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost') + '/api/v1';
    for (const n of ['quanly', 'quanly2', 'chu']) {
      const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: n, password: 'matkhau-gia-1' }) });
      tokens[n] = ((await r.json()) as { token: string }).token;
    }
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

  it('vòng 7 lỗi 1: người lập phiếu thu tiền mặt không tự hủy phiếu của mình; quản lý khác hủy được', async () => {
    for (const u of ['quanly', 'quanly2']) expect((await call(u, 'POST', '/cash/shifts', { openingCash: '1000000' }, randomUUID())).status).toBe(201);
    const v = await call('quanly', 'POST', '/cash/vouchers', { kind: 'other_in', method: 'cash', amount: '300000', note: 'Thu giả vòng bảy' }, randomUUID());
    expect(v.status).toBe(201);
    const docId = (await pool.query(`select id from documents where doc_no = $1`, [v.body.docNo])).rows[0].id;
    const self = await call('quanly', 'POST', `/cash/vouchers/${docId}/cancel`, { reason: 'tự hủy thử' }, randomUUID());
    expect([self.status, self.body.code]).toEqual([403, 'VOUCHER_CANCEL_SELF']);
    const other = await call('quanly2', 'POST', `/cash/vouchers/${docId}/cancel`, { reason: 'lập nhầm phiếu' }, randomUUID());
    expect([other.status, other.body.code]).toEqual([201, undefined]);
  });

  it('vòng 7 lỗi 2: chia phiếu trả nhà cung cấp trong ngày không né được ngưỡng chủ đại lý', async () => {
    const wh = (await pool.query(`select id from warehouses where branch_id = $1 and kind = 'main'`, [env.hb.branchId])).rows[0].id;
    const rc = await call('quanly', 'POST', '/receiving/manual', { warehouseId: wh, supplier: 'NCC giả vòng bảy', lines: [{ productCode: 'PT-V7', qty: '1', unitCost: '30000000' }] }, randomUUID());
    expect(rc.status).toBe(201);
    const supplierId = (await pool.query(`select id from suppliers where name = 'NCC giả vòng bảy'`)).rows[0].id;
    const pay = (ref: string) => call('quanly', 'POST', '/cash/vouchers', { kind: 'supplier_pay', method: 'bank', amount: '15000000', supplierId, bankRef: ref, note: 'Trả nợ giả' }, randomUUID());
    const first = await pay('CKV7000001');
    expect(first.status).toBe(201);
    const second = await pay('CKV7000002');
    expect([second.status, second.body.code, second.body.details?.approval?.level ?? second.body.approval?.level]).toEqual([403, 'SUPPLIER_PAY_NEEDS_APPROVAL', 'owner']);
    // Vòng 8 lỗi 4: phiếu đầu bị hủy (lập nhầm) thì lập lại 15 triệu không bị đòi chủ đại lý duyệt oan.
    const docId = (await pool.query(`select id from documents where doc_no = $1`, [first.body.docNo])).rows[0].id;
    expect((await call('quanly2', 'POST', `/cash/vouchers/${docId}/cancel`, { reason: 'lập nhầm phiếu' }, randomUUID())).status).toBe(201);
    expect((await pay('CKV7000003')).status).toBe(201);
    expect((await pay('CKV7000004')).status).toBe(403);
  });

  it('vòng 8 lỗi 6: một kho không mở hai phiên kiểm kê chồng nhau', async () => {
    const wh = (await pool.query(`select id from warehouses where branch_id = $1 and kind = 'main'`, [env.hb.branchId])).rows[0].id;
    const a = await call('quanly', 'POST', '/inventory/counts', { warehouseId: wh, kind: 'cycle' }, randomUUID());
    expect(a.status).toBe(201);
    const b = await call('quanly2', 'POST', '/inventory/counts', { warehouseId: wh, kind: 'cycle' }, randomUUID());
    expect([b.status, b.body.code]).toEqual([409, 'COUNT_ALREADY_OPEN']);
  });

  it('vòng 8 lỗi 3: đổi mật khẩu phải khác mật khẩu đang dùng', async () => {
    const r = await call('quanly2', 'POST', '/auth/change-password', { oldPassword: 'matkhau-gia-1', newPassword: 'matkhau-gia-1' });
    expect([r.status, r.body.code]).toEqual([400, 'VALIDATION_FAILED']);
  });
});
