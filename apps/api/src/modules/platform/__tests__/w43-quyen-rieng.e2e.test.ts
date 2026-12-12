/**
 * W43 (anh dặn): ngoài vai trò, tick thêm quyền riêng cho từng nhân viên (VD thu ngân thêm "xem hàng hóa").
 * Quyền thực = quyền vai trò + quyền riêng; không cấp được quyền mình không có; ô bắt buộc tự kèm; lịch sử ghi trước / sau.
 */
import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { freshDb, TEST_DB_URL } from '../../../test-kit/db.js';
import { hashPassword } from '../index.js';

describe.skipIf(!TEST_DB_URL)('W43: quyền riêng ngoài vai trò', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let base: string;
  let env: Awaited<ReturnType<typeof freshDb>>;
  const tokens: Record<string, string> = {};
  const ids: Record<string, string> = {};
  const role: Record<string, string> = {};
  const call = async (user: string, method: string, path: string, body?: unknown) => {
    const r = await fetch(`${base}${path}`, {
      method,
      headers: { authorization: `Bearer ${tokens[user]}`, 'x-branch-id': env.hb.branchId, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const t = await r.text();
    return { status: r.status, body: t ? JSON.parse(t) : null };
  };

  beforeAll(async () => {
    env = await freshDb();
    pool = env.pool;
    process.env.DATABASE_URL = TEST_DB_URL;
    process.env.AUTH_SECRET = 's'.repeat(40);
    for (const r of (await pool.query(`select id, code from roles`)).rows) role[r.code] = r.id;
    // Người quản lý nhân viên (không phải chủ): có quản lý người dùng nhưng KHÔNG có giá vốn.
    role.hr = (await pool.query(`insert into roles (code, name, permissions) values ('gia_hr43', 'Quản lý NV (giả)', '{user.view,user.update,audit.view,product.view,customer.view}') returning id`)).rows[0].id;
    role.xem = (await pool.query(`insert into roles (code, name, permissions) values ('gia_xem43', 'Chỉ xem khách (giả)', '{customer.view}') returning id`)).rows[0].id;
    const h = await hashPassword('matkhau-gia-1');
    for (const [u, r] of [
      ['chu43', 'owner'],
      ['hr43', 'hr'],
      ['tn43', 'cashier'],
      ['nv43', 'xem'],
    ] as const) {
      const x = await pool.query(`insert into users (username, full_name, password_hash, must_change_password) values ($1, $1, $2, false) returning id`, [u, h]);
      ids[u] = x.rows[0].id;
      await pool.query(`insert into user_branch_roles (user_id, branch_id, role_id) values ($1, $2, $3)`, [ids[u], env.hb.branchId, role[r]]);
    }
    const { AppModule } = await import('../../../app.module.js');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost') + '/api/v1';
    for (const u of ['chu43', 'hr43', 'tn43']) {
      const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: u, password: 'matkhau-gia-1' }) });
      tokens[u] = ((await r.json()) as { token: string }).token;
    }
  }, 120_000);
  afterAll(async () => {
    await app?.close();
    await pool?.end();
  });

  it('thu ngân chưa có "xem hàng hóa" → chủ tick thêm riêng → xem được; bỏ tick → hết', async () => {
    expect((await call('tn43', 'GET', '/catalog/products')).status).toBe(403);
    const put = await call('chu43', 'PUT', `/staff/users/${ids.tn43}/roles`, { roles: [{ branchId: env.hb.branchId, roleId: role.cashier, extra: ['product.view'] }] });
    expect(put.status).toBe(200);
    expect((await call('tn43', 'GET', '/catalog/products')).status).toBe(200);
    const me = (await call('tn43', 'GET', '/auth/me')).body;
    expect(JSON.stringify(me)).toContain('product.view');
    const list = (await call('chu43', 'GET', '/staff/users')).body as { id: string; roles: { extra: string[] }[] }[];
    expect(list.find((x) => x.id === ids.tn43)!.roles[0]!.extra).toEqual(['product.view']);
    // Vai trò khác của người khác không bị ảnh hưởng: quyền riêng chỉ của người này.
    const other = (await pool.query(`select count(*)::int n from user_branch_roles where role_id = $1 and extra_permissions <> '{}'`, [role.cashier])).rows[0].n;
    expect(other).toBe(1);
    await call('chu43', 'PUT', `/staff/users/${ids.tn43}/roles`, { roles: [{ branchId: env.hb.branchId, roleId: role.cashier, extra: [] }] });
    expect((await call('tn43', 'GET', '/catalog/products')).status).toBe(403);
  });

  it('ô bắt buộc tự kèm (tick "sửa hàng hóa" thì kèm "xem hàng hóa")', async () => {
    await call('chu43', 'PUT', `/staff/users/${ids.tn43}/roles`, { roles: [{ branchId: env.hb.branchId, roleId: role.cashier, extra: ['product.update'] }] });
    const r = (await pool.query(`select extra_permissions from user_branch_roles where user_id = $1`, [ids.tn43])).rows[0].extra_permissions as string[];
    expect(r).toContain('product.update');
    expect(r).toContain('product.view');
  });

  it('không cấp được quyền mình không có, quyền chỉ chủ, mã quyền lạ', async () => {
    // Quản lý NV cấp được quyền mình có (xem hàng hóa) cho người thấp hơn, nhưng không cấp được giá vốn.
    const ok = await call('hr43', 'PUT', `/staff/users/${ids.nv43}/roles`, { roles: [{ branchId: env.hb.branchId, roleId: role.xem, extra: ['product.view'] }] });
    expect(ok.status).toBe(200);
    const a = await call('hr43', 'PUT', `/staff/users/${ids.nv43}/roles`, { roles: [{ branchId: env.hb.branchId, roleId: role.xem, extra: ['product.cost'] }] });
    expect([a.status, a.body.code]).toEqual([403, 'ROLE_ABOVE_YOU']);
    const o = await call('chu43', 'PUT', `/staff/users/${ids.nv43}/roles`, { roles: [{ branchId: env.hb.branchId, roleId: role.xem, extra: ['user.view'] }] });
    expect(o.status).toBe(200); // chủ đại lý cấp được cả quyền chỉ chủ
    const b = await call('chu43', 'PUT', `/staff/users/${ids.tn43}/roles`, { roles: [{ branchId: env.hb.branchId, roleId: role.cashier, extra: ['khong.co'] }] });
    expect(b.status).toBe(400);
  });

  it('lịch sử: sửa hồ sơ ghi rõ trước khi sửa / sau khi sửa; dòng có bảng từng trường', async () => {
    await call('chu43', 'PUT', `/staff/users/${ids.tn43}/profile`, { fullName: 'tn43', title: 'Thu ngân ca sáng' });
    await call('chu43', 'PUT', `/staff/users/${ids.tn43}/profile`, { fullName: 'tn43', title: 'Thu ngân ca chiều' });
    const h = (await call('chu43', 'GET', '/settings/history?q=ca%20chi')).body as { rows: { op: string; changes: { field: string; before: string; after: string }[] }[] };
    const row = h.rows[0]!;
    expect(row.op).toBe('update');
    expect(row.changes).toContainEqual({ field: 'Chức danh', before: 'Thu ngân ca sáng', after: 'Thu ngân ca chiều' });
  });

  it('lịch sử thao tác ghi quyền riêng trước / sau', async () => {
    const r = (await pool.query(`select before, after from audit_log where action = 'staff_roles' and entity_id = $1 order by at desc limit 1`, [ids.tn43])).rows[0];
    expect(JSON.stringify(r.after)).toContain('product.update');
  });
});
