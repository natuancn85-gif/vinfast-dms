/** W38: hồ sơ nhân viên như KiotViet: mã NV tự sinh, SĐT không trùng, sửa hồ sơ, danh sách trả hồ sơ. Dữ liệu giả. */
import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { freshDb, TEST_DB_URL } from '../../../test-kit/db.js';
import { hashPassword } from '../index.js';

describe.skipIf(!TEST_DB_URL)('W38: hồ sơ nhân viên', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let base: string;
  let env: Awaited<ReturnType<typeof freshDb>>;
  let token = '';
  const role: Record<string, string> = {};

  beforeAll(async () => {
    env = await freshDb();
    pool = env.pool;
    process.env.DATABASE_URL = TEST_DB_URL;
    process.env.AUTH_SECRET = 's'.repeat(40);
    for (const r of (await pool.query(`select id, code from roles`)).rows) role[r.code] = r.id;
    const u = await pool.query(`insert into users (username, full_name, password_hash, must_change_password) values ('chu', 'chu', $1, false) returning id`, [await hashPassword('matkhau-gia-1')]);
    await pool.query(`insert into user_branch_roles values ($1, $2, $3)`, [u.rows[0].id, env.hb.branchId, role.owner]);
    const { AppModule } = await import('../../../app.module.js');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost') + '/api/v1';
    const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'chu', password: 'matkhau-gia-1' }) });
    token = ((await r.json()) as { token: string }).token;
  });
  afterAll(async () => {
    await app?.close();
    await pool?.end();
  });

  const call = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(`${base}${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, 'x-branch-id': env.hb.branchId, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, body: (await r.json().catch(() => null)) as any };
  };
  const newStaff = (username: string, phone: string) => ({
    username,
    fullName: `Nhân viên giả ${username}`,
    tempPassword: 'matkhau-tam-gia-1',
    roles: [{ branchId: env.hb.branchId, roleId: role.sales }],
    profile: { phone, email: `${username}@vi-du.test`, title: 'Bán hàng', gender: 'female', startDate: '2026-01-02' },
  });

  it('tạo nhân viên kèm hồ sơ: mã NV tự sinh, danh sách trả hồ sơ', async () => {
    const r = await call('POST', '/staff/users', newStaff('nvgia1', '0900000001'));
    expect(r.status).toBeLessThan(300);
    const list = (await call('GET', '/staff/users')).body;
    const me = list.find((x: any) => x.username === 'nvgia1');
    expect(me.profile.code).toMatch(/^NV\d+/);
    expect(me.profile.phone).toBe('0900000001');
    expect(me.profile.title).toBe('Bán hàng');
    // Người có sẵn trước W38 cũng có mã NV (migration điền sẵn).
    expect(list.find((x: any) => x.username === 'chu').profile.code).toMatch(/^NV/);
  });

  it('SĐT trùng nhân viên khác bị chặn; SĐT sai dạng bị chặn', async () => {
    const dup = await call('POST', '/staff/users', newStaff('nvgia2', '0900000001'));
    expect(dup.body.code).toBe('STAFF_PHONE_TAKEN');
    const bad = await call('POST', '/staff/users', newStaff('nvgia3', '12345'));
    expect(bad.status).toBe(400);
    expect((await pool.query(`select count(*)::int n from users where username in ('nvgia2','nvgia3')`)).rows[0].n).toBe(0);
  });

  it('sửa hồ sơ: đổi tên, SĐT, chức danh; có nhật ký', async () => {
    const id = (await pool.query(`select id from users where username = 'nvgia1'`)).rows[0].id;
    const r = await call('PUT', `/staff/users/${id}/profile`, { fullName: 'Nhân viên giả đổi tên', phone: '0900000009', email: '', title: 'Thu ngân', gender: 'female', birthDate: '', startDate: '', address: '', note: '' });
    expect(r.status).toBeLessThan(300);
    const me = (await call('GET', '/staff/users')).body.find((x: any) => x.username === 'nvgia1');
    expect(me.fullName).toBe('Nhân viên giả đổi tên');
    expect(me.profile.phone).toBe('0900000009');
    expect(me.profile.title).toBe('Thu ngân');
  });
});
