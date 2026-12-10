/** W33: phân quyền nhân viên: vai trò tick quyền, luật không vượt quyền, không tự sửa mình, quyền đi kèm, còn chủ đại lý, nhật ký. */
import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { freshDb, TEST_DB_URL } from '../../../test-kit/db.js';
import { hashPassword } from '../index.js';

describe.skipIf(!TEST_DB_URL)('W33: phân quyền nhân viên', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let base: string;
  let env: Awaited<ReturnType<typeof freshDb>>;
  const tokens: Record<string, string> = {};
  const ids: Record<string, string> = {};
  const role: Record<string, string> = {};

  beforeAll(async () => {
    env = await freshDb();
    pool = env.pool;
    process.env.DATABASE_URL = TEST_DB_URL;
    process.env.AUTH_SECRET = 's'.repeat(40);
    for (const r of (await pool.query(`select id, code from roles`)).rows) role[r.code] = r.id;
    // Vai trò "quản lý nhân viên" giả: quản lý + users.manage (chủ cấp).
    role.hr = (await pool.query(`insert into roles (code, name, permissions) select 'gia_hr', 'Quản lý có quyền nhân viên (giả)', permissions || '{users.manage,audit.view}' from roles where code = 'manager' returning id`)).rows[0].id;
    const h = await hashPassword('matkhau-gia-1');
    for (const [user, r] of [
      ['chu', 'owner'],
      ['chu2', 'owner'],
      ['quanly', 'hr'],
      ['quanly2', 'hr'],
      ['banhang', 'sales'],
    ] as const) {
      const u = await pool.query(`insert into users (username, full_name, password_hash, must_change_password) values ($1, $1, $2, false) returning id`, [user, h]);
      ids[user] = u.rows[0].id;
      await pool.query(`insert into user_branch_roles values ($1, $2, $3)`, [u.rows[0].id, env.hb.branchId, role[r]]);
    }
    const { AppModule } = await import('../../../app.module.js');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost') + '/api/v1';
    for (const n of ['chu', 'chu2', 'quanly', 'quanly2', 'banhang']) {
      const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: n, password: 'matkhau-gia-1' }) });
      tokens[n] = ((await r.json()) as { token: string }).token;
    }
  });
  afterAll(async () => {
    await app?.close();
    await pool?.end();
  });

  const call = async (user: string, method: string, path: string, body?: unknown) => {
    const r = await fetch(`${base}${path}`, {
      method,
      headers: { authorization: `Bearer ${tokens[user]}`, 'x-branch-id': env.hb.branchId, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, body: (await r.json().catch(() => null)) as any };
  };

  it('chỉ người có quyền quản lý nhân viên xem được; danh sách có lý do khóa sửa', async () => {
    expect((await call('banhang', 'GET', '/staff/users')).status).toBe(403);
    const list = (await call('quanly', 'GET', '/staff/users')).body;
    const by = Object.fromEntries(list.map((u: any) => [u.username, u]));
    expect(by.quanly.editBlock).toMatch(/chính mình/);
    expect(by.chu.editBlock).toMatch(/chủ đại lý/);
    expect(by.quanly2.editBlock).toMatch(/ngang quyền/);
    expect(by.banhang.editBlock).toBeNull();
  });

  it('không tự sửa mình, không sửa người cao / ngang mình, không gán vai trò cao hơn mình', async () => {
    expect((await call('quanly', 'PUT', `/staff/users/${ids.quanly}/roles`, { roles: [{ branchId: env.hb.branchId, roleId: role.owner }] })).body.code).toBe('STAFF_LOCKED');
    expect((await call('quanly', 'POST', `/staff/users/${ids.chu}/active`, { active: false })).body.code).toBe('STAFF_LOCKED');
    expect((await call('quanly', 'PUT', `/staff/users/${ids.quanly2}/roles`, { roles: [{ branchId: env.hb.branchId, roleId: role.sales }] })).body.code).toBe('STAFF_LOCKED');
    expect((await call('quanly', 'PUT', `/staff/users/${ids.banhang}/roles`, { roles: [{ branchId: env.hb.branchId, roleId: role.owner }] })).body.code).toBe('ROLE_ABOVE_YOU');
    expect((await call('quanly', 'PUT', `/staff/users/${ids.banhang}/roles`, { roles: [{ branchId: env.hb.branchId, roleId: role.hr }] })).body.code).toBe('ROLE_ABOVE_YOU');
    // Gán vai trò thấp hơn: được; chi nhánh mình không quản lý: không được.
    // W42 (R1): mỗi chi nhánh một vai trò.
    expect((await call('quanly', 'PUT', `/staff/users/${ids.banhang}/roles`, { roles: [{ branchId: env.hb.branchId, roleId: role.sales }, { branchId: env.hb.branchId, roleId: role.cashier }] })).body.code).toBe('ONE_ROLE_PER_BRANCH');
    expect((await call('quanly', 'PUT', `/staff/users/${ids.banhang}/roles`, { roles: [{ branchId: env.hb.branchId, roleId: role.cashier }] })).status).toBe(200);
    expect((await call('quanly', 'PUT', `/staff/users/${ids.banhang}/roles`, { roles: [{ branchId: env.kb.branchId, roleId: role.sales }] })).status).toBe(403);
  });

  it('vai trò: tick quyền phải đủ điều kiện, không bật quyền mình không có, không sửa vai trò mình đang giữ', async () => {
    const bad = await call('quanly', 'POST', '/staff/roles', { name: 'Kế toán kho (giả)', permissions: ['pricebook.update'] }); // W42: ô mới gửi thẳng thì phải đủ ô đi kèm
    expect(bad.body.code).toBe('PERMISSION_REQUIRES');
    expect(bad.body.message).toMatch(/Hàng hóa: xem/); // W42: quyền cũ quy đổi sang ô mới, bảng giá cần xem hàng hóa
    expect((await call('quanly', 'POST', '/staff/roles', { name: 'Vượt (giả)', permissions: ['approve.owner', 'approve.manager', 'alerts.view', 'docs.view'] })).body.code).toBe('ROLE_ABOVE_YOU');
    const ok = await call('quanly', 'POST', '/staff/roles', { name: 'Kế toán kho (giả)', permissions: ['price.manage', 'catalog.manage', 'cost.view', 'stock.view'] });
    expect(ok.status).toBe(201);
    expect((await call('quanly', 'PUT', `/staff/roles/${role.hr}`, { name: 'Quản lý', permissions: ['docs.view'] })).body.message).toMatch(/đang giữ/);
    expect((await call('chu', 'PUT', `/staff/roles/${role.owner}`, { name: 'Chủ', permissions: ['docs.view'] })).status).toBe(403);
    // Chủ sửa vai trò Bán hàng: tick thêm thu tiền.
    expect((await call('chu', 'PUT', `/staff/roles/${role.sales}`, { name: 'Bán hàng', permissions: ['sales.manage', 'stock.view', 'docs.view', 'cash.collect'] })).status).toBe(200);
    const roles = (await call('chu', 'GET', '/staff/roles')).body;
    expect(roles.find((r: any) => r.id === role.sales)).toMatchObject({ name: 'Bán hàng', builtIn: true, editBlock: null });
  });

  it('nhân viên mới: mật khẩu tạm, phải đổi khi đăng nhập; khóa tài khoản; còn ít nhất một chủ đại lý; nhật ký', async () => {
    const c = await call('quanly', 'POST', '/staff/users', { username: 'NV.Kho1', fullName: 'Kho Giả', tempPassword: 'tam-gia-123', roles: [{ branchId: env.hb.branchId, roleId: role.dms_clerk }] });
    expect(c.status).toBe(201);
    expect(c.body.username).toBe('nv.kho1');
    expect((await call('quanly', 'POST', '/staff/users', { username: 'nv.kho1', fullName: 'Trùng', tempPassword: 'tam-gia-123', roles: [{ branchId: env.hb.branchId, roleId: role.dms_clerk }] })).body.code).toBe('USERNAME_TAKEN');
    const login = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'nv.kho1', password: 'tam-gia-123' }) });
    expect(((await login.json()) as any).mustChangePassword).toBe(true);
    expect((await call('quanly', 'POST', `/staff/users/${c.body.id}/active`, { active: false })).status).toBe(201);
    expect((await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'nv.kho1', password: 'tam-gia-123' }) })).status).toBe(401);
    // Hai chủ: khóa một được, khóa người còn lại thì bị chặn (chu2 tự khóa mình cũng bị chặn).
    expect((await call('chu', 'POST', `/staff/users/${ids.chu2}/active`, { active: false })).status).toBe(201);
    expect((await call('chu2', 'GET', '/staff/users')).status).toBe(401);
    await pool.query(`update users set active = true where id = $1`, [ids.chu2]);
    expect((await call('chu', 'PUT', `/staff/users/${ids.chu2}/roles`, { roles: [{ branchId: env.hb.branchId, roleId: role.manager }] })).status).toBe(200);
    expect((await call('chu', 'PUT', `/staff/users/${ids.chu}/roles`, { roles: [] })).body.code).toBe('STAFF_LOCKED');
    // chu2 là chủ ở Kim Bôi, chu chỉ quản lý nhân viên ở Kim Bôi: không sửa được chu2 (cao hơn chu ở Kim Bôi).
    await pool.query(`update user_branch_roles set role_id = $1 where user_id = $2`, [role.owner, ids.chu2]);
    await pool.query(`insert into user_branch_roles values ($1, $2, $3)`, [ids.chu2, env.kb.branchId, role.owner]);
    await pool.query(`insert into user_branch_roles values ($1, $2, $3)`, [ids.chu, env.kb.branchId, role.hr]);
    const last = await call('chu', 'PUT', `/staff/users/${ids.chu2}/roles`, { roles: [{ branchId: env.hb.branchId, roleId: role.manager }, { branchId: env.kb.branchId, roleId: role.sales }] });
    expect(last.body.code).toBe('STAFF_LOCKED');
    expect((await pool.query(`select count(*)::int n from user_branch_roles where user_id = $1 and role_id = $2`, [ids.chu2, role.owner])).rows[0].n).toBe(2);
    tokens.chu2 = tokens.chu;
    const log = (await call('chu2', 'GET', '/staff/log')).body;
    expect(log.map((l: any) => l.action)).toEqual(expect.arrayContaining(['staff_create', 'staff_roles', 'staff_lock', 'role_create', 'role_update']));
  });
});
