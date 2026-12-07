/** Đăng nhập + phân quyền theo chi nhánh qua HTTP thật (Nest + Postgres). */
import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { freshDb, TEST_DB_URL } from '../../../test-kit/db.js';
import { hashPassword } from '../services/password.js';

describe.skipIf(!TEST_DB_URL)('đăng nhập, phân quyền', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let base: string;
  let env: Awaited<ReturnType<typeof freshDb>>;

  beforeAll(async () => {
    env = await freshDb();
    pool = env.pool;
    process.env.DATABASE_URL = TEST_DB_URL;
    process.env.AUTH_SECRET = 's'.repeat(40);
    const h = await hashPassword('matkhau-gia-1');
    const u = await pool.query(`insert into users (username, full_name, password_hash, must_change_password) values ('khaidms', 'Người khai giả', $1, true) returning id`, [h]);
    // Người khai DMS chỉ ở Hòa Bình.
    await pool.query(`insert into user_branch_roles select $1, $2, id from roles where code = 'dms_clerk'`, [u.rows[0].id, env.hb.branchId]);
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

  const login = (password: string) =>
    fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'KhaiDMS', password }) });

  it('sai mật khẩu → 401, câu tiếng Việt', async () => {
    const r = await login('sai');
    expect(r.status).toBe(401);
    expect(await r.json()).toEqual({ code: 'AUTH_FAILED', message: 'Sai tên đăng nhập hoặc mật khẩu' });
  });

  it('đăng nhập đúng → token, chi nhánh, phải đổi mật khẩu', async () => {
    const r = await login('matkhau-gia-1');
    const b = (await r.json()) as { token: string; mustChangePassword: boolean; branches: { dealerCode: string; permissions: string[] }[] };
    expect(r.status).toBe(201);
    expect(b.mustChangePassword).toBe(true);
    expect(b.branches.map((x) => x.dealerCode)).toEqual(['N64703']);
    expect(b.branches[0]!.permissions).toContain('dms.import');
  });

  it('chưa đăng nhập → 401; thiếu chi nhánh → 400; sai chi nhánh → 403; đúng → qua', async () => {
    const token = ((await (await login('matkhau-gia-1')).json()) as { token: string }).token;
    const post = (headers: Record<string, string>) => {
      const fd = new FormData();
      fd.append('file', new Blob([new Uint8Array([1, 2, 3])]), 'x.xlsx');
      return fetch(`${base}/dms-imports`, { method: 'POST', headers, body: fd });
    };
    expect((await post({})).status).toBe(401);
    // W20: mật khẩu tạm chưa đổi → chặn mọi việc khác.
    expect(((await (await post({ authorization: `Bearer ${token}`, 'x-branch-id': env.hb.branchId })).json()) as { code: string }).code).toBe('PASSWORD_CHANGE_REQUIRED');
    await env.pool.query(`update users set must_change_password = false`);
    expect((await post({ authorization: `Bearer ${token}` })).status).toBe(400);
    expect((await post({ authorization: `Bearer ${token}`, 'x-branch-id': env.kb.branchId })).status).toBe(403);
    const ok = await post({ authorization: `Bearer ${token}`, 'x-branch-id': env.hb.branchId });
    // Qua được kiểm quyền; file rác thì bị từ chối vì định dạng.
    expect(ok.status).toBe(400);
    expect(((await ok.json()) as { code: string }).code).toBe('DMS_FILE_BAD');
  });

  it('/auth/me cần token', async () => {
    expect((await fetch(`${base}/auth/me`)).status).toBe(401);
  });
});
