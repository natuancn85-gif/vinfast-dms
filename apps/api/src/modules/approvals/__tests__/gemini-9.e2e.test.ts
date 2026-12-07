/** W17: các điểm thật trong bản kiểm toán thứ chín của Gemini — chạy như người dùng thật qua HTTP. */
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

describe.skipIf(!TEST_DB_URL)('W17: sửa theo kiểm toán Gemini lần 9', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let base: string;
  let env: Awaited<ReturnType<typeof freshDb>>;
  const tokens: Record<string, string> = {};
  let wh = '';
  let company = '';
  let cust = '';
  const VIN_A = 'RLLW16TEST0000001';
  const VIN_STUB = 'RLLW16STUB0000001';
  const start = new Date(Date.now() - 60_000);

  beforeAll(async () => {
    env = await freshDb();
    pool = env.pool;
    process.env.DATABASE_URL = TEST_DB_URL;
    process.env.AUTH_SECRET = 's'.repeat(40);
    const h = await hashPassword('matkhau-gia-1');
    // Vai trò tự đặt: quản lý xưởng có quyền duyệt nhưng không phụ trách quỹ.
    await pool.query(`insert into roles (code, name, permissions) values ('ql_xuong', 'Quản lý xưởng', array['approve.manager','docs.view','workshop.ro.manage','alerts.view','cash.collect'])`);
    // Vai trò tự đặt có quyền duyệt mức chủ nhưng mã vai trò không phải 'owner'.
    await pool.query(`insert into roles (code, name, permissions) values ('pgd', 'Phó giám đốc', array['approve.owner','approve.manager','money.view','cash.collect','alerts.view','alerts.resolve','docs.view','sales.manage'])`);
    for (const [user, role, both] of [
      ['thungan', 'cashier', false],
      ['thungan2', 'cashier', false],
      ['thungan3', 'cashier', false],
      ['qlxuong', 'ql_xuong', false],
      ['qlxuong2', 'ql_xuong', false],
      ['quanly', 'manager', false],
      ['quanly2', 'manager', false],
      ['chu', 'owner', true],
      ['thukho', 'warehouse', false],
      ['covan', 'service_advisor', false],
      ['pgd', 'pgd', false],
      ['ketoan', 'accountant', false],
    ] as const) {
      const u = await pool.query(`insert into users (username, full_name, password_hash, must_change_password) values ($1, $1, $2, false) returning id`, [user, h]);
      for (const b of both ? [env.hb.branchId, env.kb.branchId] : [env.hb.branchId]) await pool.query(`insert into user_branch_roles select $1, $2, id from roles where code = $3`, [u.rows[0].id, b, role]);
    }
    wh = (await pool.query(`select id from warehouses where branch_id = $1 and kind = 'main'`, [env.hb.branchId])).rows[0].id;
    company = (await pool.query(`select company_id from branches where id = $1`, [env.hb.branchId])).rows[0].company_id;
    for (const [kind, code, price, tracking] of [
      ['part', 'PT-A', '200000', 'qty'],
      ['part', 'PT-B', '100000', 'qty'],
      ['labor', 'CV-BAODUONG', '500000', 'qty'],
      ['part', 'PT-KHONGGIA', '', 'qty'],
      ['vehicle', 'XE-TEST', '30000000', 'serial'],
    ]) {
      const it = await pool.query(`insert into items (company_id, kind, product_code, name, tracking, source) values ($1, $2, $3, $3, $4, 'manual') returning id`, [company, kind, code, tracking]);
      if (price) await pool.query(`insert into item_prices (item_id, kind, price, effective_from, source) values ($1, 'retail', $2, now() - interval '1 day', 'manual')`, [it.rows[0].id, price]);
    }
    await new PostingEngine(env.db).post({
      id: randomUUID(),
      docType: 'OB',
      branchId: env.hb.branchId,
      createdBy: null,
      money: [],
      stock: [
        { warehouseId: wh, itemKind: 'part', productCode: 'PT-A', qty: new Decimal(100), value: new Decimal(12_000_000) },
        { warehouseId: wh, itemKind: 'part', productCode: 'PT-B', qty: new Decimal(100), value: new Decimal(6_000_000) },
        { warehouseId: wh, itemKind: 'part', productCode: 'PT-KHONGGIA', qty: new Decimal(10), value: new Decimal(500_000) },
        { warehouseId: wh, itemKind: 'vehicle', productCode: 'XE-TEST', serial: VIN_A, qty: new Decimal(1), value: new Decimal(25_000_000) },
      ],
    });
    const { AppModule } = await import('../../../app.module.js');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost') + '/api/v1';
    for (const n of ['thungan', 'thungan2', 'thungan3', 'qlxuong', 'qlxuong2', 'quanly', 'quanly2', 'chu', 'thukho', 'covan', 'pgd', 'ketoan']) {
      const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: n, password: 'matkhau-gia-1' }) });
      tokens[n] = ((await r.json()) as { token: string }).token;
    }
    for (const u of ['thungan', 'quanly', 'chu']) await call(u, 'POST', '/cash/shifts', { openingCash: '10000000' }, randomUUID());
    cust = (await call('thungan', 'POST', '/customers', { name: 'Khách giả', phone: '0912345678' })).body.id;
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
  const expectedOf = async (user: string) => (await call('quanly', 'GET', '/cash/shifts')).body.find((s: any) => s.cashier === user && s.status === 'open')?.expectedCash;
  const payBank = (ref: string, customerId?: string, branch = env.hb.branchId, user = 'thungan') =>
    call(user, 'POST', '/pos/sales', { warehouseId: wh, customerId, lines: [{ productCode: 'PT-B', qty: '1' }], payments: [{ method: 'bank', amount: '100000', ref }] }, randomUUID(), branch);




  const uid = async (u: string) => (await pool.query(`select id from users where username = $1`, [u])).rows[0].id;


  it('3. Kết ca: bấm lại muộn (quá 10 phút) cùng số đếm vẫn nhận là bấm lại; duyệt ca bấm lại không báo lỗi', async () => {
    const shift = (await pool.query(`select id from cash_shifts where user_id = $1 and status = 'open'`, [await uid('thungan')])).rows[0].id;
    const exp = await expectedOf('thungan');
    const c1 = await call('thungan', 'POST', '/cash/shifts/close', { countedCash: new Decimal(exp).minus(100_000).toFixed(0) });
    expect(c1.body.status).toBe('pending_approval');
    await pool.query(`update cash_shifts set closed_at = now() - interval '40 minutes' where id = $1`, [shift]);
    const again = await call('thungan', 'POST', '/cash/shifts/close', { countedCash: new Decimal(exp).minus(100_000).toFixed(0) });
    expect([again.status, again.body.duplicate]).toEqual([201, true]);
    const other = await call('thungan', 'POST', '/cash/shifts/close', { countedCash: '1' });
    expect([other.body.code, other.body.message]).toEqual(['SHIFT_NOT_OPEN', expect.stringContaining('đã kết lúc')]);
    expect((await call('quanly', 'POST', `/cash/shifts/${shift}/approve`)).body.status).toBe('closed');
    const dup = await call('quanly', 'POST', `/cash/shifts/${shift}/approve`);
    expect([dup.status, dup.body.duplicate]).toEqual([201, true]);
    expect((await pool.query(`select count(*)::int n from documents where id = (select diff_doc_id from cash_shifts where id = $1)`, [shift])).rows[0].n).toBe(1);
    expect((await call('quanly2', 'POST', `/cash/shifts/${shift}/approve`)).body.code).toBe('SHIFT_NOT_PENDING');
  });

  it('4. Lệnh trợ lý chạy dở (lỗi máy chủ): giữ người duyệt, người xin không rút được; kế toán thấy trong "Việc của tôi"', async () => {
    const id = randomUUID();
    await pool.query(
      `insert into agent_commands (id, branch_id, kind, params, status, requested_by, decided_by, decided_at, error)
       values ($1, $2, 'gsm.book', '{"dmsGsmNo":"GSM-W17"}', 'pending', $3, $4, now() - interval '3 minutes', 'Lỗi khi chạy lệnh (mạng / máy chủ): bấm duyệt lại.')`,
      [id, env.hb.branchId, await uid('quanly'), await uid('quanly2')],
    );
    expect((await call('quanly', 'POST', `/agent/commands/${id}/reject`, { reason: 'rút lại' })).body.code).toBe('AGENT_COMMAND_DECIDED');
    const w = (await call('ketoan', 'GET', '/my-work')).body;
    expect(w.agentCommands).toEqual(expect.arrayContaining([expect.objectContaining({ id, retry: true })]));
    // Người không có quyền của loại lệnh (thu ngân) không thấy.
    expect((await call('thungan', 'GET', '/my-work')).body.agentCommands ?? []).toEqual([]);
  });

  it('5. Vai trò tự đặt có quyền duyệt mức chủ (approve.owner) thấy việc vượt ngưỡng trong "Việc của tôi"', async () => {
    const exp = await expectedOf('chu');
    expect((await call('chu', 'POST', '/cash/shifts/close', { countedCash: new Decimal(exp).minus(5_000_000).toFixed(0) })).body.status).toBe('pending_approval');
    const w = (await call('pgd', 'GET', '/my-work')).body;
    expect(w.approvals.some((x: any) => x.level === 'owner')).toBe(true);
    expect((await call('quanly', 'GET', '/my-work')).body.approvals.some((x: any) => x.level === 'owner')).toBe(false);
  });

  it('6. Cảnh báo vàng tạm ẩn tối đa 3 lần (không phải chủ); báo sáng có cảnh báo vàng đang ẩn', async () => {
    const id = (await pool.query(`insert into alerts (branch_id, code, ref_id, message) values ($1, 'BANK_REF_SPLIT', 'FT-W17-SN', 'giả') returning id`, [env.hb.branchId])).rows[0].id;
    for (let i = 0; i < 3; i++) {
      expect((await call('quanly', 'POST', `/alerts/${id}/snooze`, { days: 1, text: `ẩn lần ${i + 1}` })).status).toBe(201);
      await pool.query(`update alerts set snoozed_until = now() - interval '1 minute' where id = $1`, [id]);
    }
    expect((await call('quanly', 'POST', `/alerts/${id}/snooze`, { days: 1, text: 'ẩn lần 4' })).body.code).toBe('ALERT_SNOOZE_AGAIN');
    expect((await call('chu', 'POST', `/alerts/${id}/snooze`, { days: 2, text: 'chủ cho ẩn' })).status).toBe(201);
    const { alertStats } = await import('../../alerts/index.js');
    const s = await alertStats(env.db, env.hb.branchId, new Date());
    expect(s.snoozedYellowCount).toBeGreaterThanOrEqual(1);
    expect(s.snoozedYellow.some((a: any) => a.id === id)).toBe(true);
  });

  it('7. Tên khách đăng ký trên web (chưa thành khách hàng) cũng được che trước khi gửi AI', async () => {
    await pool.query(`insert into online_leads (branch_id, kind, name, phone, consent_at) values ($1, 'consult', 'Lê Thị Webtest', '0912000777', now())`, [env.hb.branchId]);
    const { namesIn } = await import('../../agent/services/ai.service.js');
    expect(await namesIn(env.db, env.hb.branchId, 'khách LÊ THỊ WEBTEST xin tư vấn')).toEqual(['Lê Thị Webtest']);
  });

  it('8. Khóa gửi trùng của người khác không trả phiếu xin duyệt của họ', async () => {
    const key = randomUUID();
    expect((await call('thungan', 'POST', '/approvals/requests', { kind: 'expense', amount: '600000', summary: 'xin chi mua nước' }, key)).status).toBe(201);
    expect((await call('thungan2', 'POST', '/approvals/requests', { kind: 'expense', amount: '600000', summary: 'xin chi' }, key)).status).toBe(409);
    expect((await call('thungan', 'POST', '/approvals/requests', { kind: 'expense', amount: '600000', summary: 'xin chi mua nước' }, key)).status).toBe(201);
  });

  it('10. Ngày không có trên lịch: báo lỗi nhập (400), không phải lỗi hệ thống', async () => {
    expect((await call('quanly', 'GET', '/cash/shifts?day=2026-04-31')).body.code).toBe('VALIDATION_FAILED');
    const r = await call('quanly', 'GET', '/cash/book?from=2026-02-30&to=2026-02-31');
    expect([r.status, r.body.code]).toEqual([400, 'VALIDATION_FAILED']);
  });
});
