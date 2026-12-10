/** W40 — kiểm toán Gemini vòng 12: chốt khách web gắn luôn khách của đơn xe. */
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

describe.skipIf(!TEST_DB_URL)('W40: Gemini vòng 12', () => {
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
    const h = await hashPassword('matkhau-w40-g12');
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
      const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: n, password: 'matkhau-w40-g12' }) });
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

  it('1. Chốt khách web với đơn xe: tự gắn khách của đơn (không cần bấm chuyển thành khách)', async () => {
    const company = (await pool.query(`select company_id from branches where id = $1`, [env.hb.branchId])).rows[0].company_id;
    const cus = (await pool.query(`insert into customers (company_id, name) values ($1, 'Khách Web Giả G12') returning id`, [company])).rows[0].id;
    const sp = (await pool.query(`select id from users where username = 'thungan'`)).rows[0].id;
    const sale = (
      await pool.query(
        `insert into vehicle_sales (id, branch_id, customer_id, salesperson_id, product_code, model, battery_service, price_date, list_price, total, vat_rate, status)
         values (gen_random_uuid(), $1, $2, $3, 'XE-G12', 'G12', 'rent', now()::date, 30000000, 30000000, 10, 'ordered') returning id`,
        [env.hb.branchId, cus, sp],
      )
    ).rows[0].id;
    const lead = (await pool.query(`insert into online_leads (branch_id, kind, name, phone, consent_at) values ($1, 'consult', 'Khách Web Giả G12', '0900000912', now()) returning id`, [env.hb.branchId])).rows[0].id;
    // W44 vòng 6: đơn đã hủy không gắn chốt được.
    await pool.query(`update vehicle_sales set status = 'cancelled' where id = $1`, [sale]);
    expect((await call('quanly', 'POST', `/online-leads/${lead}/status`, { status: 'won', vehicleSaleId: sale })).body.code).toBe('VEHICLE_SALE_CANCELLED');
    await pool.query(`update vehicle_sales set status = 'ordered' where id = $1`, [sale]);
    const r = await call('quanly', 'POST', `/online-leads/${lead}/status`, { status: 'won', vehicleSaleId: sale });
    expect([r.status, r.body?.message]).toEqual([201, undefined]);
    expect((await pool.query(`select customer_id from online_leads where id = $1`, [lead])).rows[0].customer_id).toBe(cus);
  });
});
