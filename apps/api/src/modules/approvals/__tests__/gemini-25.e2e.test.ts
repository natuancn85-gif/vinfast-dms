/** W40 — kiểm toán Gemini vòng 9: nhận lại xe đã bán, xuất nội bộ chia nhỏ, đồng ý đối soát khi lệch, hoa hồng xe chưa giao. */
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

describe.skipIf(!TEST_DB_URL)('W40: Gemini vòng 9', () => {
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
    const h = await hashPassword('matkhau-w40-g9');
    for (const [user, role] of [
      ['thungan', 'cashier'],
      ['quanly', 'manager'],
      ['chu', 'owner'],
      ['thukho', 'warehouse'],
      ['thukho2', 'warehouse'],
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
    for (const n of ['thungan', 'quanly', 'chu', 'thukho', 'thukho2', 'ketoan']) {
      const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: n, password: 'matkhau-w40-g9' }) });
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

  const tsv = (rows: string[][]) => rows.map((r) => r.join('\t')).join('\n');

  it('1. Xe đã nhận rồi bán đi: không nhận lại lần nữa', async () => {
    const company = (await pool.query(`select company_id from branches where id = $1`, [env.hb.branchId])).rows[0].company_id;
    await pool.query(`insert into items (company_id, kind, product_code, name, tracking, source) values ($1, 'vehicle', 'XE-G9', 'Xe G9', 'serial', 'manual')`, [company]);
    const vin = 'RLHG9D0000000001X';
    await pool.query(`insert into dms_delivery_order_lines (branch_id, dms_do_no, line_key, product_code, vin, qty_delivered, wholesale_price, dms_status) values ($1, 'DOG9', 'XE-G9|${vin}|', 'XE-G9', $2, 1, 30000000, 'Đã xuất kho')`, [env.hb.branchId, vin]);
    const r = await call('thukho', 'POST', '/receiving/vehicles', { warehouseId: wh, vehicles: [{ vin }] }, randomUUID());
    expect([r.status, r.body?.message]).toEqual([201, undefined]);
    // Xe ra khỏi kho (bán / xuất).
    await new PostingEngine(env.db).post({ id: randomUUID(), docType: 'XH', branchId: env.hb.branchId, createdBy: null, money: [], stock: [{ warehouseId: wh, itemKind: 'vehicle', productCode: 'XE-G9', serial: vin, qty: new Decimal(-1), value: new Decimal(-30_000_000) }] });
    const again = await call('thukho', 'POST', '/receiving/vehicles', { warehouseId: wh, vehicles: [{ vin }] }, randomUUID());
    expect(again.body.code).toBe('VEH_ALREADY_RECEIVED');
  });

  it('2. Xuất nội bộ chia nhỏ nhiều phiếu trong ngày: cộng dồn, quá hạn mức cần quản lý', async () => {
    const one = { warehouseId: wh, kind: 'internal', reason: 'dùng sửa xe trưng bày', lines: [{ productCode: 'PT-W40-C', qty: '2' }] };
    expect((await call('thukho', 'POST', '/inventory/issues', one, randomUUID())).status).toBe(201);
    expect((await call('thukho', 'POST', '/inventory/issues', one, randomUUID())).status).toBe(201);
    const third = await call('thukho', 'POST', '/inventory/issues', one, randomUUID());
    expect([third.status, third.body.code]).toEqual([403, 'INTERNAL_ISSUE_NEEDS_MANAGER']);
    expect((await call('quanly', 'POST', '/inventory/issues', one, randomUUID())).status).toBe(201);
    // Vòng 10: nhờ người khác (cũng không phải quản lý) xuất hộ cũng bị chặn — hạn mức tính chung cả chi nhánh.
    const other = await call('thukho2', 'POST', '/inventory/issues', { ...one, lines: [{ productCode: 'PT-W40-C', qty: '1' }] }, randomUUID());
    expect(other.body.code).toBe('INTERNAL_ISSUE_NEEDS_MANAGER');
  });

  it('3. Đối soát VinFast còn lệch: kế toán không tự bấm Đồng ý, quản lý mới được', async () => {
    const period = '11/2026';
    const r = await call('ketoan', 'POST', '/vf-recons', { period, group: 'vehicle', text: tsv([['Số chứng từ', 'Số tiền'], ['DOLECH9', '5.000.000']]) });
    expect([r.status, r.body.recon.agreeAll]).toEqual([201, false]);
    const a = await call('ketoan', 'POST', `/vf-recons/${r.body.recon.id}/answered`, { agree: true });
    expect([a.status, a.body.code]).toEqual([403, 'RECON_AGREE_NEEDS_MANAGER']);
    expect((await call('quanly', 'POST', `/vf-recons/${r.body.recon.id}/answered`, { agree: true })).status).toBe(201);
  });

  it('4. Hoa hồng: đơn xe chưa giao không tính', async () => {
    const day = new Date().toISOString().slice(0, 10);
    const sp = (await pool.query(`select id from users where username = 'thungan'`)).rows[0].id;
    const company = (await pool.query(`select company_id from branches where id = $1`, [env.hb.branchId])).rows[0].company_id;
    const cus = (await pool.query(`insert into customers (company_id, name) values ($1, 'Khách Giả G9') returning id`, [company])).rows[0].id;
    await pool.query(
      `insert into vehicle_sales (id, branch_id, customer_id, salesperson_id, product_code, model, battery_service, price_date, list_price, total, vat_rate, status)
       values (gen_random_uuid(), $1, $2, $3, 'XE-G9', 'G9 chua giao', 'rent', now()::date, 30000000, 30000000, 10, 'ordered')`,
      [env.hb.branchId, cus, sp],
    );
    const rep = await call('quanly', 'GET', `/commissions/report?from=${day}&to=${day}`);
    expect(rep.status).toBe(200);
    expect(JSON.stringify(rep.body)).not.toContain('G9 chua giao');
  });
});
