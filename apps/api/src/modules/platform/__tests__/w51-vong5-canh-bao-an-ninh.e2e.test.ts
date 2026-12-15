/** W51 vòng 5 (tiêu chí 1.24): báo chủ khi đăng nhập máy lạ, bị khóa vì sai nhiều lần, đổi quyền nhân viên. Dữ liệu giả. */
import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { freshDb, TEST_DB_URL } from '../../../test-kit/db.js';
import { hashPassword } from '../index.js';
import { deviceLabel } from '../services/security-alerts.js';

const UA_A = 'Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/131.0 Safari/537.36';
const UA_B = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile Safari/604.1';

describe('deviceLabel', () => {
  it('tên ngắn của máy', () => {
    expect(deviceLabel(UA_A)).toBe('Chrome trên Windows');
    expect(deviceLabel(UA_B)).toBe('Safari trên iPhone');
    expect(deviceLabel(null)).toBe('không rõ');
  });
});

describe.skipIf(!TEST_DB_URL)('W51 vòng 5: cảnh báo an ninh', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let base: string;
  let env: Awaited<ReturnType<typeof freshDb>>;
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    env = await freshDb();
    pool = env.pool;
    process.env.DATABASE_URL = TEST_DB_URL;
    process.env.AUTH_SECRET = 's'.repeat(40);
    const h = await hashPassword('matkhau-gia-1');
    for (const [user, role] of [
      ['chugia', 'owner'],
      ['thungangia', 'cashier'],
    ] as const) {
      const u = await pool.query(`insert into users (username, full_name, password_hash, must_change_password) values ($1, $1, $2, false) returning id`, [user, h]);
      ids[user] = u.rows[0].id;
      await pool.query(`insert into user_branch_roles select $1, $2, id from roles where code = $3`, [u.rows[0].id, env.hb.branchId, role]);
    }
    const { AppModule } = await import('../../../app.module.js');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost') + '/api/v1';
  });
  afterAll(async () => {
    await app?.close();
    await pool?.end();
  });

  const login = async (username: string, password: string, ua: string) => {
    const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': ua }, body: JSON.stringify({ username, password }) });
    return { status: r.status, body: (await r.json()) as { token?: string } };
  };
  const open = async (code: string) => (await pool.query(`select message from alerts where code = $1 and resolved_at is null and branch_id = $2`, [code, env.hb.branchId])).rows.map((r) => r.message as string);

  it('lần đầu đăng nhập không báo; cùng máy không báo; máy khác thì báo chủ', async () => {
    expect((await login('thungangia', 'matkhau-gia-1', UA_A)).status).toBe(201);
    expect((await login('thungangia', 'matkhau-gia-1', UA_A)).status).toBe(201);
    expect(await open('SEC_NEW_DEVICE')).toEqual([]);
    expect((await login('thungangia', 'matkhau-gia-1', UA_B)).status).toBe(201);
    const m = await open('SEC_NEW_DEVICE');
    expect(m).toHaveLength(1);
    expect(m[0]).toContain('Safari trên iPhone');
  });

  it('sai mật khẩu tới mức bị khóa thì báo một lần', async () => {
    for (let i = 0; i < 7; i++) await login('thungangia', 'sai-mat-khau', UA_A);
    const m = await open('SEC_LOGIN_LOCKED');
    expect(m).toHaveLength(1);
    expect(m[0]).toContain('thungangia');
  });

  it('đổi vai trò, sửa quyền vai trò thì báo', async () => {
    const t = (await login('chugia', 'matkhau-gia-1', UA_A)).body.token!;
    const call = (method: string, path: string, body: unknown) =>
      fetch(`${base}${path}`, { method, headers: { authorization: `Bearer ${t}`, 'x-branch-id': env.hb.branchId, 'content-type': 'application/json', 'user-agent': UA_A }, body: JSON.stringify(body) });
    const role = (await pool.query(`select id, permissions from roles where code = 'cashier'`)).rows[0];
    const r1 = await call('PUT', `/staff/users/${ids.thungangia}/roles`, { roles: [{ branchId: env.hb.branchId, roleId: role.id, extra: ['customer.phone'] }] });
    expect(r1.status).toBe(200);
    const r2 = await call('PUT', `/staff/roles/${role.id}`, { name: 'Thu ngân', permissions: [...role.permissions, 'customer.anonymize'] });
    expect(r2.status).toBe(200);
    const m = await open('SEC_ROLE_CHANGED');
    expect(m.some((x) => x.includes('thungangia'))).toBe(true);
    expect(m.some((x) => x.includes('vai trò «Thu ngân»'))).toBe(true);
  });
});
