/** W23: các điểm trong bản kiểm toán thứ mười lăm của Gemini — chạy như người dùng thật qua HTTP. */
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

describe.skipIf(!TEST_DB_URL)('W23: sửa theo kiểm toán Gemini lần 15', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let base: string;
  let env: Awaited<ReturnType<typeof freshDb>>;
  const tokens: Record<string, string> = {};
  let wh = '';
  let showroom = ''; // kho đến

  beforeAll(async () => {
    env = await freshDb();
    pool = env.pool;
    process.env.DATABASE_URL = TEST_DB_URL;
    process.env.AUTH_SECRET = 's'.repeat(40);
    const h = await hashPassword('matkhau-gia-1');
    // Vai trò tự đặt: được dùng trợ lý nhưng không làm claim / sổ VinFast.
    await pool.query(`insert into roles (code, name, permissions) values ('bh_ai', 'Bán hàng dùng trợ lý', array['agent.use','sales.manage','alerts.view'])`);
    for (const [user, role] of [
      ['thukho', 'warehouse'],
      ['banhang', 'sales'],
      ['banhang2', 'sales'],
      ['quanly', 'manager'],
      ['ketoan', 'accountant'],
      ['bhai', 'bh_ai'],
    ] as const) {
      const u = await pool.query(`insert into users (username, full_name, password_hash, must_change_password) values ($1, $1, $2, false) returning id`, [user, h]);
      for (const b of user === 'thukho' ? [env.hb.branchId, env.kb.branchId] : [env.hb.branchId]) await pool.query(`insert into user_branch_roles select $1, $2, id from roles where code = $3`, [u.rows[0].id, b, role]);
    }
    wh = (await pool.query(`select id from warehouses where branch_id = $1 and kind = 'main'`, [env.hb.branchId])).rows[0].id;
    showroom = env.kb.mainWarehouseId; // kho chi nhánh khác: chuyển qua kho Đang chuyển
    const company = (await pool.query(`select company_id from branches where id = $1`, [env.hb.branchId])).rows[0].company_id;
    for (const code of ['PT-A', 'PT-B']) await pool.query(`insert into items (company_id, kind, product_code, name, tracking, source) values ($1, 'part', $2, $2, 'qty', 'manual')`, [company, code]);
    await new PostingEngine(env.db).post({
      id: randomUUID(),
      docType: 'OB',
      branchId: env.hb.branchId,
      createdBy: null,
      money: [],
      stock: [
        { warehouseId: wh, itemKind: 'part', productCode: 'PT-A', qty: new Decimal(100), value: new Decimal(12_000_000) },
        { warehouseId: wh, itemKind: 'part', productCode: 'PT-B', qty: new Decimal(100), value: new Decimal(6_000_000) },
      ],
    });
    const { AppModule } = await import('../../../app.module.js');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost') + '/api/v1';
    for (const n of ['thukho', 'banhang', 'banhang2', 'quanly', 'ketoan', 'bhai']) {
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
  const stockAt = async (warehouseId: string, code: string) =>
    (await pool.query(`select coalesce(sum(qty),0)::int q, coalesce(sum(value),0)::text v from stock_ledger where warehouse_id = $1 and product_code = $2`, [warehouseId, code])).rows[0];

  it('10. Chuyển kho phụ tùng: nhận thiếu theo số thực nhận (có lý do), phần thiếu nhận tiếp lần sau', async () => {
    const t = await call('thukho', 'POST', '/inventory/transfers', { fromWarehouseId: wh, toWarehouseId: showroom, lines: [{ productCode: 'PT-A', qty: '10' }] }, randomUUID());
    expect(t.status).toBe(201);
    const id = t.body.transfer.id;
    // Nhận 7/10 mà không ghi lý do: không được.
    expect((await call('thukho', 'POST', `/inventory/transfers/${id}/receive`, { parts: { 'PT-A': '7' } }, randomUUID(), env.kb.branchId)).body.code).toBe('TRANSFER_SCAN_MISMATCH');
    expect((await call('thukho', 'POST', `/inventory/transfers/${id}/receive`, { parts: { 'PT-A': '11' } }, randomUUID(), env.kb.branchId)).body.code).toBe('TRANSFER_PART_OVER');
    const r1 = await call('thukho', 'POST', `/inventory/transfers/${id}/receive`, { parts: { 'PT-A': '7' }, partial: { reason: 'thiếu 3 cái trên xe' } }, randomUUID(), env.kb.branchId);
    expect([r1.status, r1.body.missing]).toEqual([201, ['PT-A thiếu 3']]);
    expect(await stockAt(showroom, 'PT-A')).toEqual({ q: 7, v: '840000' });
    const list = (await call('thukho', 'GET', '/inventory/transfers?status=in_transit', undefined, undefined, env.kb.branchId)).body;
    expect(list.find((x: any) => x.id === id).partsLeft).toEqual({ 'PT-A': '3' });
    // Nhận nốt 3 cái: phiếu xong, đủ 10 cái, đúng giá trị sổ.
    const r2 = await call('thukho', 'POST', `/inventory/transfers/${id}/receive`, {}, randomUUID(), env.kb.branchId);
    expect([r2.status, r2.body.transfer.status]).toEqual([201, 'received']);
    expect(await stockAt(showroom, 'PT-A')).toEqual({ q: 10, v: '1200000' });
  });

  it('11. Trợ lý: người không làm claim không gửi được lệnh ghi sổ GSM (kế toán thì được)', async () => {
    expect((await call('bhai', 'POST', '/agent/commands', { kind: 'gsm.book', params: { dmsGsmNo: 'GSM-GIA-1' } }, randomUUID())).status).toBe(403);
    expect((await call('ketoan', 'POST', '/agent/commands', { kind: 'gsm.book', params: { dmsGsmNo: 'GSM-GIA-1' } }, randomUUID())).status).toBe(201);
  });

  it('13. Khách web: người khác không giành được; quản lý nhận lại được (ghi nhật ký)', async () => {
    const lead = (await pool.query(`insert into online_leads (branch_id, kind, name, phone, consent_at) values ($1, 'consult', 'Khách web giả', '0900000099', now()) returning id`, [env.hb.branchId])).rows[0].id;
    expect((await call('banhang', 'POST', `/online-leads/${lead}/claim`)).status).toBe(201);
    expect((await call('banhang2', 'POST', `/online-leads/${lead}/claim`)).body.code).toBe('LEAD_TAKEN');
    expect((await call('quanly', 'POST', `/online-leads/${lead}/claim`)).status).toBe(201);
    const a = (await pool.query(`select count(*)::int n from audit_log where action = 'lead_takeover' and entity_id = $1`, [lead])).rows[0].n;
    expect(a).toBe(1);
  });

  it('2. Kiểm kê phụ tùng: còn mã chưa đếm thì phải chọn tính 0 hay bỏ qua (không lặng lẽ coi là khớp)', async () => {
    const id = randomUUID();
    expect((await call('thukho', 'POST', '/inventory/counts', { warehouseId: wh, kind: 'cycle' }, id)).status).toBe(201);
    await call('thukho', 'PUT', `/inventory/counts/${id}/entries`, { counts: [{ productCode: 'PT-A', qty: '85' }] });
    const s1 = await call('thukho', 'POST', `/inventory/counts/${id}/submit`, {});
    expect([s1.status, s1.body.code, s1.body.codes]).toEqual([409, 'COUNT_BLANK_LINES', ['PT-B']]);
    const s2 = await call('thukho', 'POST', `/inventory/counts/${id}/submit`, { blank: 'zero' });
    expect(s2.status).toBe(201);
    const d = Object.fromEntries(s2.body.diffs.map((x: any) => [x.productCode, x.diff]));
    expect(d).toEqual({ 'PT-A': '-5', 'PT-B': '-100' });
  });
});
