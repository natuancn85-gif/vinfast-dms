/** W40 — kiểm toán Gemini vòng 14–16. */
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

describe.skipIf(!TEST_DB_URL)('W40: Gemini vòng 14–16', () => {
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
    const h = await hashPassword('matkhau-w40-g14');
    for (const [user, role] of [
      ['chu', 'owner'],
      ['quanly', 'manager'],
    ] as const) {
      const u = await pool.query(`insert into users (username, full_name, password_hash, must_change_password) values ($1, $1, $2, false) returning id`, [user, h]);
      await pool.query(`insert into user_branch_roles select $1, $2, id from roles where code = $3`, [u.rows[0].id, env.hb.branchId, role]);
    }
    const company = (await pool.query(`select company_id from branches where id = $1`, [env.hb.branchId])).rows[0].company_id;
    const it = await pool.query(`insert into items (company_id, kind, product_code, name, tracking, source, uom, vat_rate) values ($1, 'part', 'PT-G17', 'PT-G17', 'qty', 'manual', 'Cái', 10) returning id`, [company]);
    await pool.query(`insert into item_prices (item_id, kind, price, effective_from, source) values ($1, 'retail', '100', now() - interval '40 days', 'manual')`, [it.rows[0].id]);
    await new PostingEngine(env.db).post({
      id: randomUUID(),
      docType: 'OB',
      branchId: env.hb.branchId,
      createdBy: null,
      money: [
        { account: 'inventory', amount: new Decimal(100) },
        { account: 'opening_balance', amount: new Decimal(-100) },
      ],
      stock: [{ warehouseId: env.hb.mainWarehouseId, itemKind: 'part', productCode: 'PT-G17', qty: new Decimal(3), value: new Decimal(100) }],
    });
    const { AppModule } = await import('../../../app.module.js');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost') + '/api/v1';
    for (const n of ['chu', 'quanly']) {
      const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: n, password: 'matkhau-w40-g14' }) });
      tokens[n] = ((await r.json()) as { token: string }).token;
    }
  });
  afterAll(async () => {
    await app?.close();
    await pool?.end();
  });

  const call = async (user: string, method: string, path: string, body?: unknown, branch?: string) => {
    const r = await fetch(`${base}${path}`, {
      method,
      headers: { authorization: `Bearer ${tokens[user]}`, 'x-branch-id': branch ?? env.hb.branchId, ...(body !== undefined ? { 'content-type': 'application/json' } : {}), 'idempotency-key': randomUUID() },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, body: (await r.json().catch(() => null)) as any };
  };

  it('1. Phiếu thu chuyển khoản ghi đúng tài khoản ngân hàng đã chọn; tài khoản chi nhánh khác bị chặn', async () => {
    const a = await call('chu', 'POST', '/bank-accounts', { bankName: 'Ngân hàng A', accountNo: '1111222233', accountName: 'DAI LY THU', isDefault: true, branchId: env.hb.branchId });
    const b = await call('chu', 'POST', '/bank-accounts', { bankName: 'Ngân hàng B', accountNo: '4444555566', accountName: 'DAI LY THU', branchId: env.hb.branchId });
    const other = await call('chu', 'POST', '/bank-accounts', { bankName: 'Ngân hàng C', accountNo: '7777888899', accountName: 'DAI LY THU', branchId: env.kb.branchId });
    expect([a.status, b.status, other.status]).toEqual([201, 201, 201]);
    const cat = await call('quanly', 'POST', '/cash/categories', { direction: 'in', name: 'Thu khác G14', affectPnl: true });
    await call('quanly', 'POST', '/cash/shifts', { openingCash: '0' });
    const v = await call('quanly', 'POST', '/cash/vouchers', { kind: 'other_in', categoryId: cat.body.id, method: 'bank', amount: '150000', bankRef: 'FTG14B0001', bankAccountId: b.body.id, note: 'thu thử' });
    expect(v.status).toBe(201);
    const row = (await pool.query(`select bank_account_id from payments where bank_ref = 'FTG14B0001'`)).rows[0];
    expect(row.bank_account_id).toBe(b.body.id);
    // W43 (Gemini H6): hủy phiếu → dòng đảo về đúng tài khoản B, không về tài khoản mặc định A.
    const docId = (await pool.query(`select doc_id from payments where bank_ref = 'FTG14B0001'`)).rows[0].doc_id;
    const cx = await call('quanly', 'POST', `/cash/vouchers/${docId}/cancel`, { reason: 'thu nhầm' });
    expect([cx.status, cx.body?.code]).toEqual([201, undefined]);
    const back = (await pool.query(`select bank_account_id from payments where source = 'cancel' and ref_id = $1`, [docId])).rows;
    expect(back.map((x: any) => x.bank_account_id)).toEqual([b.body.id]);
    const bad = await call('quanly', 'POST', '/cash/vouchers', { kind: 'other_in', categoryId: cat.body.id, method: 'bank', amount: '150000', bankRef: 'FTG14C0001', bankAccountId: other.body.id, note: 'thu thử' });
    expect(bad.body.code).toBe('BANK_ACCOUNT_INVALID');
    const def = await call('quanly', 'POST', '/cash/vouchers', { kind: 'other_in', categoryId: cat.body.id, method: 'bank', amount: '150000', bankRef: 'FTG14A0001', note: 'thu thử' });
    expect(def.status).toBe(201);
    expect((await pool.query(`select bank_account_id from payments where bank_ref = 'FTG14A0001'`)).rows[0].bank_account_id).toBe(a.body.id);
  });

  it('2. Khách để lại thông tin trên web bằng số máy bàn 11 số (02x) được nhận', async () => {
    const send = async (phone: string) => {
      const r = await fetch(`${base}/shop/leads`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ branchId: env.hb.branchId, kind: 'consult', name: 'Khách thử G16', phone, consent: true }) });
      return { status: r.status, body: (await r.json().catch(() => null)) as any };
    };
    expect((await send('024 3999 8888')).status).toBe(201);
    expect((await send('0249998888')).status).toBe(201);
    expect((await send('01234567890')).body.code).toBe('SHOP_PHONE_INVALID');
  });

  it('3. Trả hàng từng cái một: tổng tiền hoàn và giá vốn đúng bằng dòng gốc (không lệch do làm tròn)', async () => {
    await call('chu', 'POST', '/cash/shifts', { openingCash: '0' });
    const s = await call('chu', 'POST', '/pos/sales', { warehouseId: env.hb.mainWarehouseId, lines: [{ productCode: 'PT-G17', qty: '3', discount: '1' }], payments: [{ method: 'cash', amount: '299' }] });
    expect(s.status).toBe(201);
    const id = (s.body.sale ?? s.body).id;
    for (let i = 0; i < 3; i++) expect((await call('chu', 'POST', `/pos/sales/${id}/return`, { lines: [{ productCode: 'PT-G17', qty: '1' }], method: 'cash', reason: `trả cái ${i + 1}` })).status).toBe(201);
    const back = (await pool.query(`select coalesce(sum(amount),0)::text s from payments where ref_id = $1 and direction = 'out'`, [id])).rows[0].s;
    expect(back).toBe('299');
    const st = (await pool.query(`select sum(qty)::text q, sum(value)::text v from stock_ledger where product_code = 'PT-G17'`)).rows[0];
    expect([Number(st.q), st.v]).toEqual([3, '100']);
  });
});
