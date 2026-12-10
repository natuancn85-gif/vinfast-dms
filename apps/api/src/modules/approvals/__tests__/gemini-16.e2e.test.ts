/** W40: các điểm trong bản kiểm toán Gemini vòng 1 (đợt W40) — chạy như người dùng thật qua HTTP. */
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
import { refInText } from '../../cash/services/cash.service.js';
import { lineKeys } from '../../dms-gateway/services/dms-import.service.js';

describe('W40: luật thuần (kiểm toán Gemini vòng 1)', () => {
  it('7. Mã chuyển khoản phải đứng riêng trong nội dung sao kê, không khớp giữa một số dài hơn', () => {
    expect(refInText('CT DEN 999123456888 NGUYEN VAN A', '123456')).toBe(false);
    expect(refInText('CT DEN 123456 NGUYEN VAN A', '123456')).toBe(true);
    expect(refInText('KHACH CK FT26W40-ABC1 mua do', 'FT26W40ABC1')).toBe(true);
    expect(refInText('KHACH CK FT26 W40 ABC1', 'FT26W40ABC1')).toBe(true);
    expect(refInText('KHACH CK FT26W40ABC12', 'FT26W40ABC1')).toBe(false);
  });

  it('6. Dòng DMS không có STT mà trùng mã: dòng sau có khóa riêng, dòng có STT giữ nguyên', () => {
    const uk = lineKeys();
    expect(uk('DO1', null, 'PT-A||')).toBe('PT-A||');
    expect(uk('DO1', '', 'PT-A||')).toBe('PT-A|||#2');
    expect(uk('DO2', null, 'PT-A||')).toBe('PT-A||');
    expect(uk('DO1', '3', 'PT-A||3')).toBe('PT-A||3');
    expect(uk('DO1', '3', 'PT-A||3')).toBe('PT-A||3');
  });
});

describe.skipIf(!TEST_DB_URL)('W40: sửa theo kiểm toán Gemini vòng 1', () => {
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
    const h = await hashPassword('matkhau-w40-1');
    for (const [user, role] of [
      ['thungan', 'cashier'],
      ['quanly', 'manager'],
      ['chu', 'owner'],
    ] as const) {
      const u = await pool.query(`insert into users (username, full_name, password_hash, must_change_password) values ($1, $1, $2, false) returning id`, [user, h]);
      await pool.query(`insert into user_branch_roles select $1, $2, id from roles where code = $3`, [u.rows[0].id, env.hb.branchId, role]);
    }
    wh = (await pool.query(`select id from warehouses where branch_id = $1 and kind = 'main'`, [env.hb.branchId])).rows[0].id;
    const company = (await pool.query(`select company_id from branches where id = $1`, [env.hb.branchId])).rows[0].company_id;
    for (const [code, price] of [
      ['PT-W40-A', '200000'],
      ['PT-W40-B', '500000'],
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
        { warehouseId: wh, itemKind: 'part', productCode: 'PT-W40-A', qty: new Decimal(20), value: new Decimal(2_000_000) },
        { warehouseId: wh, itemKind: 'part', productCode: 'PT-W40-B', qty: new Decimal(20), value: new Decimal(6_000_000) },
      ],
    });
    const { AppModule } = await import('../../../app.module.js');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost') + '/api/v1';
    for (const n of ['thungan', 'quanly', 'chu']) {
      const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: n, password: 'matkhau-w40-1' }) });
      tokens[n] = ((await r.json()) as { token: string }).token;
    }
    for (const u of ['thungan', 'quanly', 'chu']) await call(u, 'POST', '/cash/shifts', { openingCash: '0' }, randomUUID());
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
  const sell = async (code: string, payments: unknown[]) => {
    const key = randomUUID();
    const r = await call('thungan', 'POST', '/pos/sales', { warehouseId: wh, lines: [{ productCode: code, qty: '1' }], payments }, key);
    expect(r.status).toBe(201);
    return key;
  };

  it('1. Bảng giá riêng thấp hơn giá chung quá 10%: quản lý không tự đặt được, chủ đại lý được', async () => {
    const deep = await call('quanly', 'POST', '/catalog/price-books', { name: 'Xả kho W40', copyPct: -50, branchIds: [env.hb.branchId] });
    expect(deep.status).toBe(403);
    expect(deep.body.code).toBe('PRICE_DROP_NEEDS_OWNER');
    expect((await pool.query(`select count(*)::int n from price_books where name = 'Xả kho W40'`)).rows[0].n).toBe(0);
    const ok = await call('quanly', 'POST', '/catalog/price-books', { name: 'Bán buôn W40', copyPct: -5, branchIds: [env.hb.branchId] });
    expect(ok.status).toBe(201);
    const low = await call('quanly', 'POST', `/catalog/price-books/${ok.body.id}/prices`, { lines: [{ productCode: 'PT-W40-B', price: '100000' }] });
    expect(low.status).toBe(403);
    expect(low.body.code).toBe('PRICE_DROP_NEEDS_OWNER');
    expect((await call('quanly', 'POST', `/catalog/price-books/${ok.body.id}/prices`, { lines: [{ productCode: 'PT-W40-B', price: '460000' }] })).status).toBe(201);
    expect((await call('chu', 'POST', `/catalog/price-books/${ok.body.id}/prices`, { lines: [{ productCode: 'PT-W40-B', price: '100000' }] })).status).toBe(201);
    expect((await call('chu', 'POST', '/catalog/price-books', { name: 'Xả kho W40', copyPct: -50, branchIds: [env.hb.branchId] })).status).toBe(201);
  });

  it('2. Thu tiền mặt rồi sửa thành chuyển khoản, sau đó hủy đơn: hoàn qua ngân hàng, không rút két; sổ quỹ / ngân hàng về như cũ', async () => {
    const cash0 = await acct('cash');
    const bank0 = await acct('bank');
    const saleId = await sell('PT-W40-A', [{ method: 'cash', amount: '200000' }]);
    const pay = (await pool.query(`select p.id from payments p join retail_sales s on s.doc_id = p.doc_id where s.id = $1`, [saleId])).rows[0].id;
    expect((await call('quanly', 'POST', `/cash/payments/${pay}/fix`, { method: 'bank', bankRef: 'FT26W40FIX01', reason: 'khách chuyển khoản' }, randomUUID())).status).toBe(201);
    const c = await call('quanly', 'POST', `/pos/sales/${saleId}/cancel`, { reason: 'khách hủy' }, randomUUID());
    expect(c.status).toBe(201);
    expect(await acct('cash')).toBe(cash0);
    expect(await acct('bank')).toBe(bank0);
    const out = (await pool.query(`select method from payments where ref_id = $1 and direction = 'out' and source in ('cancel', 'refund')`, [saleId])).rows;
    expect(out.map((r) => r.method)).toEqual(['bank']);
  });

  it('2b. Hủy phiếu thu đã sửa hình thức: chặn (hủy sẽ hoàn sai hình thức)', async () => {
    const v = await call('quanly', 'POST', '/cash/vouchers', { kind: 'other_in', method: 'cash', amount: '150000', note: 'thu khác W40' }, randomUUID());
    expect(v.status).toBe(201);
    const { id: docId, pay } = (await pool.query(`select d.id, p.id pay from documents d join payments p on p.doc_id = d.id where d.doc_no = $1`, [v.body.docNo])).rows[0];
    expect((await call('chu', 'POST', `/cash/payments/${pay}/fix`, { method: 'bank', bankRef: 'FT26W40FIX02', reason: 'chuyển khoản' }, randomUUID())).status).toBe(201);
    const c = await call('quanly', 'POST', `/cash/vouchers/${docId}/cancel`, { reason: 'nhầm' }, randomUUID());
    expect(c.body.code).toBe('PAYMENT_METHOD_FIXED');
  });

  it('4. Trả hàng của đơn đã xuất hóa đơn: phiếu duyệt ghi số hóa đơn, mở cảnh báo cho kế toán lập hóa đơn điều chỉnh', async () => {
    const saleId = await sell('PT-W40-A', [{ method: 'cash', amount: '200000' }]);
    expect((await call('thungan', 'PATCH', `/pos/sales/${saleId}/invoice`, { invoiceNo: 'HD0000123' })).status).toBe(200);
    expect((await call('quanly', 'POST', `/pos/sales/${saleId}/cancel`, { reason: 'khách hủy' }, randomUUID())).body.code).toBe('SALE_INVOICED');
    const r = await call('quanly', 'POST', `/pos/sales/${saleId}/return`, { lines: [{ productCode: 'PT-W40-A', qty: '1' }], method: 'bank', bankRef: 'FT26W40HOAN1', reason: 'khách trả' }, randomUUID());
    expect(r.body).toMatchObject({ duplicate: false });
    // W44 vòng 6: khóa chống trùng là mã chứng từ bán (BL) của chính đơn: báo trùng khóa, không giả vờ đã trả hàng.
    const reuse = await call('quanly', 'POST', `/pos/sales/${saleId}/return`, { lines: [{ productCode: 'PT-W40-A', qty: '1' }], method: 'cash', reason: 'khách trả' }, saleId);
    expect([reuse.status, reuse.body.code]).toEqual([409, 'IDEMPOTENCY_CONFLICT']);
    const a = (await pool.query(`select message from alerts where code = 'RETURN_ON_INVOICED_SALE'`)).rows;
    expect(a).toHaveLength(1);
    expect(a[0].message).toContain('HD0000123');
    const ap = (await pool.query(`select summary from approval_requests where kind = 'pos_return' order by created_at desc limit 1`)).rows[0];
    expect(ap.summary).toContain('đã xuất hóa đơn HD0000123');
  });

  it('7. Dán sao kê: số dài chứa mã giao dịch không khớp nhầm; chọn tài khoản khác thì không khớp dòng của tài khoản này', async () => {
    await sell('PT-W40-B', [{ method: 'bank', amount: '500000', ref: 'FT26W40REC1' }]);
    const wrong = await call('quanly', 'POST', '/cash/bank/reconcile', { lines: [{ amount: '500000', text: 'CT DEN 99FT26W40REC188 KHAC' }] });
    expect(wrong.body.matched).toHaveLength(0);
    const acc = (await pool.query(`select bank_account_id from payments where bank_ref = 'FT26W40REC1'`)).rows[0].bank_account_id as string | null;
    if (acc) {
      const other = await call('quanly', 'POST', '/cash/bank/reconcile', { bankAccountId: randomUUID(), lines: [{ amount: '500000', text: 'CK FT26W40REC1' }] });
      expect(other.body.matched).toHaveLength(0);
    }
    const ok = await call('quanly', 'POST', '/cash/bank/reconcile', { ...(acc ? { bankAccountId: acc } : {}), lines: [{ amount: '500000', text: 'CK FT26W40REC1 mua do' }] });
    expect(ok.body.matched).toHaveLength(1);
  });
});
