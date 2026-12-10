/** W40 — kiểm toán Gemini vòng 11: sửa hình thức sau hoàn tiền, loại thu chi tính lãi lỗ, xuất nội bộ hàng giá vốn 0đ, chống dò mật khẩu, che tên ngắn. */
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
import { LoginLimiter, LOGIN_LIMIT } from '../../platform/services/login-limit.js';
import { maskNames } from '../../agent/services/pii-mask.js';

describe.skipIf(!TEST_DB_URL)('W40: Gemini vòng 11', () => {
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
    const h = await hashPassword('matkhau-w40-g11');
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
      ['PT-W40-Z', '90000'],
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
        { warehouseId: wh, itemKind: 'part', productCode: 'PT-W40-Z', qty: new Decimal(5), value: new Decimal(0) },
      ],
    });
    const { AppModule } = await import('../../../app.module.js');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost') + '/api/v1';
    for (const n of ['thungan', 'quanly', 'chu', 'thukho', 'thukho2', 'ketoan']) {
      const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: n, password: 'matkhau-w40-g11' }) });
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

  it('1. Đơn đã hoàn tiền (trả hàng): không sửa hình thức khoản thu gốc', async () => {
    expect((await call('thungan', 'POST', '/cash/shifts', { openingCash: '0' }, randomUUID())).status).toBe(201);
    const s = await call('thungan', 'POST', '/pos/sales', { warehouseId: wh, lines: [{ productCode: 'PT-W40-C', qty: '1' }], payments: [{ method: 'cash', amount: '300000' }] }, randomUUID());
    expect(s.status).toBe(201);
    const id = s.body.sale.id;
    expect((await call('quanly', 'POST', '/cash/shifts', { openingCash: '0' }, randomUUID())).status).toBe(201);
    expect((await call('quanly', 'POST', '/pos/sales', { warehouseId: wh, lines: [{ productCode: 'PT-W40-C', qty: '1' }], payments: [{ method: 'cash', amount: '300000' }] }, randomUUID())).status).toBe(201);
    const ret = await call('quanly', 'POST', `/pos/sales/${id}/return`, { lines: [{ productCode: 'PT-W40-C', qty: '1' }], method: 'cash', reason: 'khách trả lại' }, randomUUID());
    expect([ret.status, ret.body?.code, ret.body?.message]).toEqual([201, undefined, undefined]);
    const pay = (await pool.query(`select id from payments where ref_id = $1 and source = 'pos'`, [id])).rows[0].id;
    const fix = await call('quanly', 'POST', `/cash/payments/${pay}/fix`, { method: 'bank', bankRef: 'FT26TEST1234', reason: 'khách chuyển khoản' }, randomUUID());
    expect(fix.body.code).toBe('PAYMENT_HAS_REFUND');
  });

  it('2. Phiếu nộp ngân hàng không gắn loại chi tính lãi lỗ', async () => {
    const c = await call('quanly', 'POST', '/cash/categories', { direction: 'out', name: 'Chi lạ G11', affectPnl: true });
    expect(c.status).toBe(201);
    const v = await call('quanly', 'POST', '/cash/vouchers', { kind: 'deposit_bank', categoryId: c.body.id, method: 'cash', amount: '1000', bankRef: 'NOP26G11X1', note: 'nộp' }, randomUUID());
    expect(v.body.code).toBe('CATEGORY_WRONG_KIND');
  });

  it('3. Xuất dùng nội bộ hàng giá vốn 0đ: cần quản lý', async () => {
    const r = await call('thukho', 'POST', '/inventory/issues', { warehouseId: wh, kind: 'internal', reason: 'dùng thử hàng tặng', lines: [{ productCode: 'PT-W40-Z', qty: '1' }] }, randomUUID());
    expect([r.status, r.body.code]).toEqual([403, 'INTERNAL_ISSUE_NEEDS_MANAGER']);
  });

  it('4. Chống dò mật khẩu: hàng loạt tên bịa không đẩy được tên thật đã sai 4 lần', () => {
    let t = 0;
    const l = new LoginLimiter(() => t);
    for (let i = 0; i < 4; i++) l.fail('chu', 'ip-a');
    for (let i = 0; i < 12_000; i++) l.fail(`rac${i}`, `ip-${i}`, false);
    l.fail('chu', 'ip-a');
    expect(l.waitMinutes('chu', 'ip-a')).toBeGreaterThan(0);
    // tên không có thật chỉ đếm theo địa chỉ
    const l2 = new LoginLimiter(() => t);
    for (let i = 0; i < LOGIN_LIMIT.perUser; i++) l2.fail('khongco', `ip-x${i}`, false);
    expect(l2.waitMinutes('khongco', 'ip-y')).toBe(0);
    t += 1;
  });

  it('5. Che tên khách ngắn khi đứng riêng, không che trong chữ khác', () => {
    expect(maskNames('Nợ của khách An bao nhiêu? An toàn không, bản an', ['An'])).toBe('Nợ của khách [tên khách đã che] bao nhiêu? [tên khách đã che] toàn không, bản [tên khách đã che]');
    expect(maskNames('trung bình tháng', ['Bình'])).toBe('trung [tên khách đã che] tháng');
    expect(maskNames('Bình thường', ['Bìn'])).toBe('Bình thường');
  });
});
