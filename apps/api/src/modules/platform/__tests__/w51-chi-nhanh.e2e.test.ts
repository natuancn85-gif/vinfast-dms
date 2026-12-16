/**
 * W51 (anh dặn 16/12): thêm, sửa, ngừng hoạt động chi nhánh trong app (Cài đặt → Chi nhánh). Chỉ quyền branch.update (chủ đại lý cấp).
 */
import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { branchDto } from '@vin/shared';
import { freshDb, TEST_DB_URL } from '../../../test-kit/db.js';
import { hashPassword } from '../index.js';

describe('W51: kiểm dữ liệu chi nhánh (luật thuần)', () => {
  it('mã đại lý tự viết hoa, 4–12 chữ số; tên ít nhất 2 ký tự', () => {
    expect(branchDto.parse({ dealerCode: ' n64799 ', name: ' Lạc Sơn ', hasWorkshop: true })).toMatchObject({ dealerCode: 'N64799', name: 'Lạc Sơn' });
    expect(branchDto.safeParse({ dealerCode: 'N6', name: 'Lạc Sơn', hasWorkshop: true }).success).toBe(false);
    expect(branchDto.safeParse({ dealerCode: 'N64-799', name: 'Lạc Sơn', hasWorkshop: true }).success).toBe(false);
    expect(branchDto.safeParse({ dealerCode: 'N64799', name: 'L', hasWorkshop: false }).success).toBe(false);
    expect(branchDto.safeParse({ dealerCode: 'N64799', name: 'Lạc Sơn', hasWorkshop: false, cashHandoverMethod: 'ket' }).success).toBe(false);
  });
});

describe.skipIf(!TEST_DB_URL)('W51: quản lý chi nhánh trong app', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let base: string;
  let env: Awaited<ReturnType<typeof freshDb>>;
  const tokens: Record<string, string> = {};
  const ids: Record<string, string> = {};
  let newId = '';

  const call = async (user: string, method: string, path: string, body?: unknown, branchId = env.hb.branchId) => {
    const r = await fetch(`${base}${path}`, {
      method,
      headers: { authorization: `Bearer ${tokens[user]}`, 'x-branch-id': branchId, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const t = await r.text();
    return { status: r.status, body: t ? JSON.parse(t) : null };
  };
  const me = async (user: string) => (await call(user, 'GET', '/auth/me')).body.branches as { branchId: string; name: string }[];

  beforeAll(async () => {
    env = await freshDb();
    pool = env.pool;
    process.env.DATABASE_URL = TEST_DB_URL;
    process.env.AUTH_SECRET = 's'.repeat(40);
    const role: Record<string, string> = {};
    for (const r of (await pool.query(`select id, code from roles`)).rows) role[r.code] = r.id;
    const h = await hashPassword('matkhau-gia-1');
    for (const [user, r, b] of [
      ['chu51', 'owner', env.hb.branchId],
      ['chu51b', 'owner', env.kb.branchId],
      ['ql51', 'manager', env.hb.branchId],
    ] as const) {
      const u = await pool.query(`insert into users (username, full_name, password_hash, must_change_password) values ($1, $1, $2, false) returning id`, [user, h]);
      ids[user] = u.rows[0].id;
      await pool.query(`insert into user_branch_roles values ($1, $2, $3)`, [u.rows[0].id, b, role[r]]);
    }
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
  });
  afterAll(async () => {
    await app?.close();
    await pool?.end();
  });

  it('không có quyền "Chi nhánh, kho" (quản lý thường) thì không xem, không thêm được', async () => {
    expect((await call('ql51', 'GET', '/settings/branches')).status).toBe(403);
    expect((await call('ql51', 'POST', '/settings/branches', { dealerCode: 'N64799', name: 'Lạc Sơn', hasWorkshop: true })).status).toBe(403);
  });

  it('chủ đại lý xem được mọi chi nhánh của công ty', async () => {
    const r = await call('chu51', 'GET', '/settings/branches');
    expect(r.status).toBe(200);
    const codes = r.body.map((b: { dealerCode: string }) => b.dealerCode);
    expect(codes).toEqual(expect.arrayContaining(['N64703', 'N64702']));
    expect(r.body.find((b: { current: boolean }) => b.current).dealerCode).toBe('N64703');
  });

  it('thêm chi nhánh: đủ kho chung, người tạo và chủ đại lý khác chọn được ngay, ghi lịch sử', async () => {
    const r = await call('chu51', 'POST', '/settings/branches', { dealerCode: 'n64799', name: 'Lạc Sơn', hasWorkshop: false });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ dealerCode: 'N64799', name: 'Lạc Sơn', hasWorkshop: false, active: true, cashHandoverMethod: 'cash' });
    newId = r.body.id;
    const wh = async (b: string) => (await pool.query(`select kind::text, name from warehouses where branch_id = $1 order by name`, [b])).rows;
    expect(await wh(newId)).toEqual(await wh(env.hb.branchId));
    expect((await me('chu51')).map((b) => b.branchId)).toContain(newId);
    expect((await me('chu51b')).map((b) => b.branchId)).toContain(newId);
    expect((await me('ql51')).map((b) => b.branchId)).not.toContain(newId);
    // Làm việc được ở chi nhánh mới.
    expect((await call('chu51', 'GET', '/settings/branches', undefined, newId)).status).toBe(200);
    const a = (await pool.query(`select actor from audit_log where action = 'branch_create' and entity_id = $1`, [newId])).rows;
    expect(a).toEqual([{ actor: 'chu51' }]);
  });

  it('trùng mã đại lý, trùng tên, sai mã thì báo lỗi rõ', async () => {
    const dup = await call('chu51', 'POST', '/settings/branches', { dealerCode: 'N64702', name: 'Tên khác', hasWorkshop: false });
    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe('BRANCH_CODE_TAKEN');
    const dupName = await call('chu51', 'POST', '/settings/branches', { dealerCode: 'N64798', name: 'lạc sơn', hasWorkshop: false });
    expect(dupName.status).toBe(409);
    expect(dupName.body.code).toBe('BRANCH_NAME_TAKEN');
    expect((await call('chu51', 'POST', '/settings/branches', { dealerCode: 'N6', name: 'Tân Lạc', hasWorkshop: false })).status).toBe(400);
  });

  it('sửa tên, mã đại lý (chưa nhận file DMS), xưởng, nộp tiền cuối ca', async () => {
    const r = await call('chu51', 'PUT', `/settings/branches/${newId}`, { dealerCode: 'N64798', name: 'Lạc Sơn 2', hasWorkshop: true, cashHandoverMethod: 'bank' });
    expect(r.status).toBe(200);
    const row = (await pool.query(`select dms_dealer_code, name, has_workshop, cash_handover_method from branches where id = $1`, [newId])).rows[0];
    expect(row).toEqual({ dms_dealer_code: 'N64798', name: 'Lạc Sơn 2', has_workshop: true, cash_handover_method: 'bank' });
    // Trùng mã chi nhánh khác.
    expect((await call('chu51', 'PUT', `/settings/branches/${newId}`, { dealerCode: 'N64702', name: 'Lạc Sơn 2', hasWorkshop: true })).body.code).toBe('BRANCH_CODE_TAKEN');
    // Chi nhánh đã nhận file DMS: không đổi mã được.
    const hasDms = (await pool.query(`select 1 from dms_import_batches where branch_id = $1 limit 1`, [env.hb.branchId])).rows.length;
    if (hasDms) {
      const lock = await call('chu51', 'PUT', `/settings/branches/${env.hb.branchId}`, { dealerCode: 'N64797', name: 'Hòa Bình', hasWorkshop: true });
      expect(lock.body.code).toBe('BRANCH_CODE_LOCKED');
    }
  });

  it('chi nhánh công ty khác: không thấy, không sửa được', async () => {
    const co = (await pool.query(`insert into companies (tax_code, name) values ('0999999999', 'Công ty giả khác') returning id`)).rows[0].id;
    const other = (await pool.query(`insert into branches (company_id, dms_dealer_code, name) values ($1, 'N00001', 'Chi nhánh ngoài') returning id`, [co])).rows[0].id;
    expect((await call('chu51', 'GET', '/settings/branches')).body.map((b: { id: string }) => b.id)).not.toContain(other);
    expect((await call('chu51', 'PUT', `/settings/branches/${other}`, { dealerCode: 'N00001', name: 'Đổi', hasWorkshop: false })).status).toBe(404);
    expect((await call('chu51', 'PUT', `/settings/branches/${other}/active`, { active: false })).status).toBe(404);
  });

  it('ngừng hoạt động: không ngừng chi nhánh đang làm việc; ngừng rồi không ai chọn được; mở lại được', async () => {
    const self = await call('chu51', 'PUT', `/settings/branches/${env.hb.branchId}/active`, { active: false });
    expect(self.status).toBe(409);
    expect(self.body.code).toBe('BRANCH_IN_USE');
    const off = await call('chu51', 'PUT', `/settings/branches/${newId}/active`, { active: false });
    expect(off.status).toBe(200);
    expect((await me('chu51')).map((b) => b.branchId)).not.toContain(newId);
    expect((await call('chu51', 'GET', '/settings/branches', undefined, newId)).status).toBe(403);
    expect((await call('chu51', 'GET', '/settings/branches')).body.find((b: { id: string }) => b.id === newId).active).toBe(false);
    const on = await call('chu51', 'PUT', `/settings/branches/${newId}/active`, { active: true });
    expect(on.status).toBe(200);
    expect((await me('chu51')).map((b) => b.branchId)).toContain(newId);
    const acts = (await pool.query(`select action from audit_log where entity_id = $1 and action like 'branch_%' order by at`, [newId])).rows.map((r) => r.action);
    expect(acts).toEqual(['branch_create', 'branch_update', 'branch_deactivate', 'branch_activate']);
  });

  it('chi nhánh còn hàng tồn thì chưa ngừng được', async () => {
    const stocked = (await pool.query(`select branch_id from stock_ledger group by branch_id, warehouse_id, product_code, coalesce(serial, '') having sum(qty) <> 0 limit 1`)).rows[0]?.branch_id as string | undefined;
    if (!stocked) {
      // Seed không có tồn: ghi tạm một dòng tồn cho Kim Bôi qua chứng từ giả.
      const doc = (await pool.query(`insert into documents (id, branch_id, doc_type, doc_no, txn_time, created_by, payload) values (gen_random_uuid(), $1, 'GRN', 'GRN-W51-GIA', now(), $2, '{}') returning id`, [env.kb.branchId, ids.chu51])).rows[0].id;
      await pool.query(`insert into stock_ledger (doc_id, line_no, branch_id, warehouse_id, item_kind, product_code, qty, value, txn_time) values ($1, 1, $2, $3, 'part', 'PT-GIA-W51', 1, 1000, now())`, [doc, env.kb.branchId, env.kb.mainWarehouseId]);
    }
    const target = stocked && stocked !== env.hb.branchId ? stocked : env.kb.branchId;
    const r = await call('chu51', 'PUT', `/settings/branches/${target}/active`, { active: false });
    expect(r.status).toBe(409);
    expect(r.body.code).toBe('BRANCH_NOT_EMPTY');
    expect(r.body.message).toMatch(/hàng tồn kho/);
  });
});
