/** W43: kiểm toán Gemini vòng G2 (Hydrogen Cao, câu hỏi mới) — quỹ: che SĐT, tự sửa hình thức, bấm cùng lúc. Dữ liệu giả. */
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import type pg from 'pg';
import { encryptPii } from '@vin/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { freshDb, TEST_DB_URL } from '../../../test-kit/db.js';
import { hashPassword } from '../../platform/index.js';
import { Decimal } from '@vin/shared';
import { PostingEngine } from '../../ledger/index.js';

const QR = '001099000301|123456789|Nguyễn Văn Giả|01021990|Nam|Thôn Một, Xã Hai, Huyện Ba, Tỉnh Bốn|15082021';

describe.skipIf(!TEST_DB_URL)('W43: kiểm toán Gemini G2', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let base: string;
  let env: Awaited<ReturnType<typeof freshDb>>;
  const tokens: Record<string, string> = {};
  const ids: Record<string, string> = {};
  let cust = '';

  beforeAll(async () => {
    env = await freshDb();
    pool = env.pool;
    process.env.DATABASE_URL = TEST_DB_URL;
    process.env.AUTH_SECRET = 's'.repeat(40);
    const h = await hashPassword('matkhau-gia-1');
    // Nhân viên không có quyền xem SĐT khách, không xem khách người khác.
    await pool.query(`insert into roles (code, name, permissions) values ('nv_g30', 'NV không xem SĐT (giả)', array['customer.view','customer.create','customer_debt.view','cashbook.view','audit.view'])`);
    for (const [user, role, both] of [
      ['chu', 'owner', true],
      ['quanly', 'manager', false],
      ['quanly2', 'manager', false],
      ['nv', 'nv_g30', false],
    ] as const) {
      const u = await pool.query(`insert into users (username, full_name, password_hash, must_change_password) values ($1, $1, $2, false) returning id`, [user, h]);
      ids[user] = u.rows[0].id;
      for (const b of both ? [env.hb.branchId, env.kb.branchId] : [env.hb.branchId]) await pool.query(`insert into user_branch_roles select $1, $2, id from roles where code = $3`, [u.rows[0].id, b, role]);
    }
    await pool.query(`update users set view_others_customers = false where username = 'nv'`);
    const { AppModule } = await import('../../../app.module.js');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost') + '/api/v1';
    for (const n of Object.keys(ids)) {
      const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: n, password: 'matkhau-gia-1' }) });
      tokens[n] = ((await r.json()) as { token: string }).token;
    }
    cust = (await call('chu', 'POST', '/customers', { name: 'Khách G30 giả', phone: '0912300301' })).body.id;
    // W51 vòng 4: CCCD lưu mã hóa (ghi tay bằng SQL thì phải tự mã hóa).
    await pool.query(`update customers set id_no = $3, owner_user_id = $2 where id = $1`, [cust, ids.chu, encryptPii('001099000301')]);
    for (const u of ['quanly', 'quanly2']) expect((await call(u, 'POST', '/cash/shifts', { openingCash: '0' }, randomUUID())).status).toBe(201);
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
  const docOf = async (docNo: string) => (await pool.query(`select id from documents where doc_no = $1`, [docNo])).rows[0].id as string;
  const payOf = async (docNo: string) => (await pool.query(`select p.id from payments p join documents d on d.id = p.doc_id where d.doc_no = $1`, [docNo])).rows[0].id as string;

  it('G2-3: quét QR CCCD khách người khác phụ trách → không trả; được xem thì SĐT vẫn che khi không có quyền SĐT', async () => {
    expect((await call('nv', 'POST', '/customers/cccd', { qr: QR })).body.code).toBe('CUSTOMER_NOT_FOUND');
    await pool.query(`update users set view_others_customers = true where username = 'nv'`);
    const r = await call('nv', 'POST', '/customers/cccd', { qr: QR });
    expect([r.status, r.body.existing?.id]).toEqual([201, cust]);
    expect(r.body.existing.phone).not.toBe('0912300301');
    expect((await call('chu', 'POST', '/customers/cccd', { qr: QR })).body.existing.phone).toBe('0912300301');
    await pool.query(`update users set view_others_customers = false where username = 'nv'`);
  });

  it('G2-4 (đã chặn từ W42, bộ che chung): sổ quỹ, bảng nợ khách che SĐT khi không có quyền SĐT', async () => {
    const v = await call('quanly', 'POST', '/cash/vouchers', { kind: 'other_in', customerId: cust, amount: '1000000', method: 'cash', note: 'thu giả' }, randomUUID());
    expect(v.status).toBe(201);
    const day = new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);
    const line = (b: any) => b.lines.find((l: any) => l.customerPhone);
    expect(line((await call('chu', 'GET', `/cash/book?account=cash&from=${day}&to=${day}`)).body).customerPhone).toBe('0912300301');
    const nvBook = (await call('nv', 'GET', `/cash/book?account=cash&from=${day}&to=${day}`)).body;
    expect(line(nvBook).customerPhone).not.toBe('0912300301');
    const debts = (await call('nv', 'GET', '/cash/customer-debts')).body as any[];
    expect(debts.every((d) => !d.phone || d.phone !== '0912300301')).toBe(true);
  });

  it('G2-2: quản lý không tự sửa khoản chi chuyển khoản của mình sang tiền mặt (tự rút tiền két)', async () => {
    await call('quanly', 'POST', '/cash/vouchers', { kind: 'other_in', amount: '2000000', method: 'cash', note: 'tiền két giả' }, randomUUID());
    const v = await call('quanly', 'POST', '/cash/vouchers', { kind: 'expense', amount: '300000', method: 'bank', bankRef: 'FT26G30EXP01', note: 'chi giả' }, randomUUID());
    expect(v.status).toBe(201);
    const pay = await payOf(v.body.docNo);
    const self = await call('quanly', 'POST', `/cash/payments/${pay}/fix`, { method: 'cash', reason: 'chi nhầm CK' }, randomUUID());
    expect([self.status, self.body.code]).toEqual([403, 'PAYMENT_FIX_SELF']);
    expect((await call('quanly2', 'POST', `/cash/payments/${pay}/fix`, { method: 'cash', reason: 'chi nhầm CK' }, randomUUID())).status).toBe(201);
  });

  it('G2-1: hủy phiếu và sửa hình thức cùng lúc → chỉ một việc thành, tiền mặt không rời két 2 lần', async () => {
    for (let i = 0; i < 4; i++) {
      const v = await call('quanly', 'POST', '/cash/vouchers', { kind: 'other_in', amount: '500000', method: 'cash', note: `thu giả ${i}` }, randomUUID());
      const [doc, pay] = [await docOf(v.body.docNo), await payOf(v.body.docNo)];
      const [c, f] = await Promise.all([
        call('quanly', 'POST', `/cash/vouchers/${doc}/cancel`, { reason: 'thu nhầm' }, randomUUID()),
        call('quanly2', 'POST', `/cash/payments/${pay}/fix`, { method: 'bank', bankRef: `FT26G30C0${i}`, reason: 'khách CK' }, randomUUID()),
      ]);
      expect([c.status, f.status].filter((s) => s === 201)).toHaveLength(1);
      // Tiền của phiếu: cộng vào rồi rời đi đúng một lần (tiền mặt về 0 với phiếu này).
      const cash = (await pool.query(`select coalesce(sum(m.amount),0)::text s from money_ledger m join documents d on d.id = m.doc_id where m.account = 'cash' and (d.id = $1 or d.payload->>'paymentId' = $2 or d.reverses_id = $1)`, [doc, pay])).rows[0].s;
      expect([i, cash]).toEqual([i, '0']);
    }
  });

  it('G4-1: ca đầu tiên (chưa ca nào kết) tự khai tiền lẻ ban đầu → mở được nhưng báo chủ đại lý', async () => {
    const al = (await pool.query(`select message from alerts where code = 'SHIFT_OPENING_GAP' and branch_id = $1`, [env.hb.branchId])).rows;
    expect(al).toEqual([]); // hai ca mở 0đ ở đầu test: không báo
    await pool.query(`insert into user_branch_roles select id, $1, (select id from roles where code = 'manager') from users where username = 'quanly'`, [env.kb.branchId]);
    const r = await fetch(`${base}/cash/shifts`, { method: 'POST', headers: { authorization: `Bearer ${tokens.quanly}`, 'x-branch-id': env.kb.branchId, 'content-type': 'application/json', 'idempotency-key': randomUUID() }, body: JSON.stringify({ openingCash: '5000000' }) });
    expect(r.status).toBe(201);
    const al2 = (await pool.query(`select message from alerts where code = 'SHIFT_OPENING_GAP' and branch_id = $1`, [env.kb.branchId])).rows;
    expect(al2.map((a: any) => a.message)).toEqual([expect.stringContaining('ca đầu tiên với 5000000đ')]);
  });

  it('G5-2/3: quản lý nhân viên chỉ ghi ở chi nhánh mình có quyền ghi; không sửa vai trò đang dùng ở chi nhánh khác', async () => {
    const h = await hashPassword('matkhau-gia-1');
    const role = async (code: string, perms: string[]) => (await pool.query(`insert into roles (code, name, permissions) values ($1, $1, $2) returning id`, [code, perms])).rows[0].id as string;
    const qlnsR = await role('qlns_g30', ['user.view', 'user.update', 'user.create', 'customer.view']);
    const xemR = await role('xem_g30', ['user.view']);
    const banR = await role('ban_g30', ['customer.view']);
    const mk = async (name: string, list: [string, string][]) => {
      const id = (await pool.query(`insert into users (username, full_name, password_hash, must_change_password) values ($1, $1, $2, false) returning id`, [name, h])).rows[0].id as string;
      for (const [b, r] of list) await pool.query(`insert into user_branch_roles (user_id, branch_id, role_id) values ($1, $2, $3)`, [id, b, r]);
      return id;
    };
    const hb = env.hb.branchId;
    const kb = env.kb.branchId;
    await mk('qlns', [[hb, qlnsR], [kb, xemR]]);
    const nvkb = await mk('nvkb', [[hb, banR], [kb, banR]]);
    await mk('nv2kb', [[kb, banR]]);
    const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'qlns', password: 'matkhau-gia-1' }) });
    tokens.qlns = ((await r.json()) as { token: string }).token;
    // Gán vai trò ở chi nhánh chỉ được xem → chặn.
    expect((await call('qlns', 'PUT', `/staff/users/${nvkb}/roles`, { roles: [{ branchId: hb, roleId: banR }, { branchId: kb, roleId: banR }] })).status).toBe(403);
    // Đặt lại vai trò ở chi nhánh mình: vai trò ở chi nhánh kia giữ nguyên (trước: bị xóa).
    const okSet = await call('qlns', 'PUT', `/staff/users/${nvkb}/roles`, { roles: [{ branchId: hb, roleId: banR }] });
    expect([okSet.status, okSet.body.message]).toEqual([200, undefined]);
    const left = (await pool.query(`select branch_id from user_branch_roles where user_id = $1 order by branch_id = $2`, [nvkb, hb])).rows.map((x: any) => x.branch_id);
    expect(left.sort()).toEqual([hb, kb].sort());
    // Vai trò «ban_g30» đang dùng ở chi nhánh kia → không sửa được.
    const ur = await call('qlns', 'PUT', `/staff/roles/${banR}`, { name: 'ban_g30', permissions: [] });
    expect([ur.status, ur.body.code]).toEqual([403, 'ROLE_USED_ELSEWHERE']);
    expect((await pool.query(`select permissions from roles where id = $1`, [banR])).rows[0].permissions).toEqual(['customer.view']);
  });

  it('G5-4: lịch sử thao tác che SĐT khách khi không có quyền xem SĐT', async () => {
    expect((await call('chu', 'PATCH', `/customers/${cust}`, { phone: '0912300399' })).status).toBe(200);
    const day = new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);
    const rows = (await call('nv', 'GET', `/settings/history?from=${day}&to=${day}&features=customers`)).body.rows as any[];
    const text = JSON.stringify(rows);
    expect(rows.length).toBeGreaterThan(0);
    expect([text.includes('0912300399'), text.includes('0912300301')]).toEqual([false, false]);
    expect(JSON.stringify((await call('chu', 'GET', `/settings/history?from=${day}&to=${day}&features=customers`)).body.rows)).toContain('0912300399');
  });

  it('G5-5/7: tiền VinFast: ngày giao dịch trong kỳ khóa sổ → chặn; tiền mặt đi qua ca, chi phải đủ két', async () => {
    await new PostingEngine(env.db).post({ id: randomUUID(), docType: 'GRN', branchId: env.hb.branchId, createdBy: null, stock: [], money: [{ account: 'inventory', amount: new Decimal(3_000_000), dmsRef: 'DOG30' }, { account: 'ap_vf', partner: 'VinFast', amount: new Decimal(-3_000_000), dmsRef: 'DOG30' }] });
    const back = (n: number) => new Date(Date.now() + 7 * 3_600_000 - n * 86_400_000).toISOString().slice(0, 10);
    await pool.query(`update companies set books_locked_until = $1::date`, [back(2)]);
    const locked = await call('chu', 'POST', '/vf-payments', { kind: 'out', method: 'bank', bankRef: 'FT26G30VF01', txnDate: back(3), lines: [{ account: 'ap_vf', ref: 'DOG30', amount: '1000000' }] }, randomUUID());
    expect([locked.status, locked.body.code]).toEqual([409, 'BOOKS_LOCKED']);
    await pool.query(`update companies set books_locked_until = null`);
    // Chủ đại lý chưa mở ca: trả VinFast tiền mặt → phải mở ca (trước: trừ sổ quỹ thẳng, két không đổi).
    const noShift = await call('chu', 'POST', '/vf-payments', { kind: 'out', method: 'cash', lines: [{ account: 'ap_vf', ref: 'DOG30', amount: '1000000' }] }, randomUUID());
    expect(noShift.body.code).toBe('SHIFT_NOT_OPEN');
    expect((await call('chu', 'POST', '/cash/shifts', { openingCash: '0' }, randomUUID())).status).toBe(201);
    const empty = await call('chu', 'POST', '/vf-payments', { kind: 'out', method: 'cash', lines: [{ account: 'ap_vf', ref: 'DOG30', amount: '1000000' }] }, randomUUID());
    expect(empty.body.code).toBe('CASH_NOT_ENOUGH');
  });

  it('G5-6: khóa gửi trùng của chứng từ khác loại → báo trùng khóa, không trả "đã ghi"', async () => {
    const key = randomUUID();
    await new PostingEngine(env.db).post({ id: key, docType: 'GRN', branchId: env.hb.branchId, createdBy: null, stock: [], money: [{ account: 'inventory', amount: new Decimal(1000), dmsRef: 'DOG30B' }, { account: 'ap_vf', partner: 'VinFast', amount: new Decimal(-1000), dmsRef: 'DOG30B' }] });
    const v = await call('quanly', 'POST', '/cash/vouchers', { kind: 'other_in', amount: '1000', method: 'cash', note: 'thu giả' }, key);
    expect([v.status, v.body.code]).toEqual([409, 'IDEMPOTENCY_CONFLICT']);
  });
});
