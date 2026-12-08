/** W40 (anh chốt 08/12/2026): ca mở từ 0đ, tiền mặt cuối ca nộp kế toán; ngày chưa nộp có cảnh báo. Chạy qua HTTP. */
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

describe.skipIf(!TEST_DB_URL)('W40: nộp tiền ca cho kế toán', () => {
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
    const h = await hashPassword('matkhau-w40-nop');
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
      const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: n, password: 'matkhau-w40-nop' }) });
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

  it('1. Kết ca có tiền mặt → chờ nộp kế toán; kế toán duyệt nộp quỹ tiền mặt; ca sau mở 0đ không cần lý do', async () => {
    expect((await call('thungan', 'POST', '/cash/shifts', { openingCash: '0' }, randomUUID())).status).toBe(201);
    expect((await sellCash('thungan')).status).toBe(201);
    const closed = await call('thungan', 'POST', '/cash/shifts/close', { countedCash: '300000' });
    expect(closed.body.status).toBe('closed');
    const h = await handovers();
    expect(h.method).toBe('cash');
    expect(h.shifts.map((x: any) => [x.cashier, x.amount])).toEqual([['thungan', '300000']]);
    // Thu ngân không có quyền duyệt nộp.
    expect((await call('thungan', 'POST', `/cash/shifts/${closed.body.id}/handover`, {}, randomUUID())).status).toBe(403);
    const cash0 = (await pool.query(`select coalesce(sum(amount),0)::text s from money_ledger where account = 'cash'`)).rows[0].s;
    const ok = await call('ketoan', 'POST', `/cash/shifts/${closed.body.id}/handover`, {}, randomUUID());
    expect([ok.status, ok.body.handoverMethod]).toEqual([201, 'cash']);
    // Nộp quỹ tiền mặt: tiền vẫn là tiền mặt của chi nhánh, sổ không đổi.
    expect((await pool.query(`select coalesce(sum(amount),0)::text s from money_ledger where account = 'cash'`)).rows[0].s).toBe(cash0);
    expect((await handovers()).shifts).toEqual([]);
    expect((await call('ketoan', 'POST', `/cash/shifts/${closed.body.id}/handover`, {}, randomUUID())).body.duplicate).toBe(true);
    // Ca sau mở 0đ: không phải ghi lý do.
    expect((await call('thungan', 'POST', '/cash/shifts', { openingCash: '0' }, randomUUID())).status).toBe(201);
  });

  it('2. Ca kết từ hôm trước chưa nộp → cảnh báo; nộp xong tự đóng. Không tự duyệt nộp tiền ca mình', async () => {
    expect((await call('quanly', 'POST', '/cash/shifts', { openingCash: '0' }, randomUUID())).status).toBe(201);
    expect((await sellCash('quanly')).status).toBe(201);
    const closed = await call('quanly', 'POST', '/cash/shifts/close', { countedCash: '300000' });
    await pool.query(`update cash_shifts set closed_at = now() - interval '2 days' where id = $1`, [closed.body.id]);
    // Sự kiện ca bất kỳ (kết ca của người khác) làm mới cảnh báo.
    expect((await call('thungan', 'POST', '/cash/shifts/close', { countedCash: '0' })).body.status).toBe('closed');
    const open = async () => (await pool.query(`select message from alerts where code = 'SHIFT_CASH_NOT_HANDED' and ref_id = $1 and resolved_at is null`, [closed.body.id])).rows;
    expect((await open())[0]?.message).toContain('chưa nộp kế toán');
    expect((await call('quanly', 'POST', `/cash/shifts/${closed.body.id}/handover`, {}, randomUUID())).body.code).toBe('HANDOVER_SELF');
    expect((await call('ketoan', 'POST', `/cash/shifts/${closed.body.id}/handover`, {}, randomUUID())).status).toBe(201);
    expect(await open()).toEqual([]);
  });

  it('3. Chi nhánh nộp ngân hàng: phải có mã phiếu nộp; sổ chuyển tiền mặt sang ngân hàng; mã không dùng lại', async () => {
    expect((await call('quanly', 'PUT', '/cash/handover-method', { method: 'bank' })).body.method).toBe('bank');
    expect((await call('thungan', 'POST', '/cash/shifts', { openingCash: '0' }, randomUUID())).status).toBe(201);
    expect((await sellCash('thungan')).status).toBe(201);
    const closed = await call('thungan', 'POST', '/cash/shifts/close', { countedCash: '300000' });
    expect((await call('ketoan', 'POST', `/cash/shifts/${closed.body.id}/handover`, {}, randomUUID())).body.code).toBe('BANK_REF_REQUIRED');
    const bank0 = new Decimal((await pool.query(`select coalesce(sum(amount),0)::text s from money_ledger where account = 'bank'`)).rows[0].s);
    const ok = await call('ketoan', 'POST', `/cash/shifts/${closed.body.id}/handover`, { bankRef: 'NOPCA26W40A1' }, randomUUID());
    expect([ok.status, ok.body.handoverMethod, ok.body.handoverBankRef]).toEqual([201, 'bank', 'NOPCA26W40A1']);
    const bank1 = new Decimal((await pool.query(`select coalesce(sum(amount),0)::text s from money_ledger where account = 'bank'`)).rows[0].s);
    expect(bank1.minus(bank0).toFixed(0)).toBe('300000');
    // Mã phiếu nộp chỉ dùng một lần.
    expect((await call('thungan', 'POST', '/cash/shifts', { openingCash: '0' }, randomUUID())).status).toBe(201);
    expect((await sellCash('thungan')).status).toBe(201);
    const c2 = await call('thungan', 'POST', '/cash/shifts/close', { countedCash: '300000' });
    expect((await call('ketoan', 'POST', `/cash/shifts/${c2.body.id}/handover`, { bankRef: 'NOPCA26W40A1' }, randomUUID())).body.code).toBe('BANK_REF_USED');
  });

  it('4. Ca lệch tiền chờ duyệt: chưa nộp được, duyệt kết ca trước', async () => {
    expect((await call('thungan', 'POST', '/cash/shifts', { openingCash: '0' }, randomUUID())).status).toBe(201);
    expect((await sellCash('thungan')).status).toBe(201);
    const closed = await call('thungan', 'POST', '/cash/shifts/close', { countedCash: '200000' });
    expect(closed.body.status).toBe('pending_approval');
    expect((await call('ketoan', 'POST', `/cash/shifts/${closed.body.id}/handover`, { bankRef: 'NOPCA26W40B2' }, randomUUID())).body.code).toBe('SHIFT_NOT_PENDING');
    expect((await handovers()).shifts.find((x: any) => x.id === closed.body.id)?.waitingDiff).toBe(true);
  });
});
