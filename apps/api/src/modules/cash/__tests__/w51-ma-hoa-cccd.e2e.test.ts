/** W51 vòng 4 (tiêu chí 1.25, NĐ 13/2023): số CCCD mã hóa khi lưu; tìm đúng số, chặn trùng vẫn chạy; dữ liệu cũ tự mã hóa. Dữ liệu giả. */
import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { decryptPii, encryptPii } from '@vin/db';
import { freshDb, TEST_DB_URL } from '../../../test-kit/db.js';
import { hashPassword } from '../../platform/index.js';
import { housekeeping } from '../../platform/services/housekeeping.js';

describe('encryptPii', () => {
  it('cùng số ra cùng chuỗi mã, giải lại đúng; chuỗi cũ không mã hóa giữ nguyên', () => {
    const a = encryptPii('001099000051');
    expect(a.startsWith('enc1:')).toBe(true);
    expect(a).not.toContain('001099000051');
    expect(encryptPii('001099000051')).toBe(a);
    expect(encryptPii('001099000052')).not.toBe(a);
    expect(decryptPii(a)).toBe('001099000051');
    expect(decryptPii('001099000099')).toBe('001099000099');
    expect(() => decryptPii(a.slice(0, -2) + (a.endsWith('A') ? 'BB' : 'AA'))).toThrow();
  });
});

describe.skipIf(!TEST_DB_URL)('W51: CCCD mã hóa trong CSDL', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let base: string;
  let env: Awaited<ReturnType<typeof freshDb>>;
  const tokens: Record<string, string> = {};
  let legacyId = '';

  beforeAll(async () => {
    env = await freshDb();
    pool = env.pool;
    process.env.DATABASE_URL = TEST_DB_URL;
    process.env.AUTH_SECRET = 's'.repeat(40);
    const h = await hashPassword('matkhau-gia-1');
    for (const [user, role, branch] of [
      ['quanly', 'manager', env.hb.branchId],
      ['quanlykb', 'manager', env.kb.branchId],
    ] as const) {
      const u = await pool.query(`insert into users (username, full_name, password_hash, must_change_password) values ($1, $1, $2, false) returning id`, [user, h]);
      await pool.query(`insert into user_branch_roles select $1, $2, id from roles where code = $3`, [u.rows[0].id, branch, role]);
    }
    await pool.query(`update roles set permissions = permissions || '{cash.collect,sales.manage,invoice.view,customer.phone}' where code = 'manager'`);
    // Khách cũ (trước bản mã hóa) lưu CCCD chữ thường: máy chủ bật lên phải mã hóa lại.
    const company = (await pool.query(`select company_id from branches where id = $1`, [env.hb.branchId])).rows[0].company_id;
    legacyId = (await pool.query(`insert into customers (company_id, name, phone, id_no) values ($1, 'Khách Cũ Giả', '0901000052', '001099000052') returning id`, [company])).rows[0].id;
    const { AppModule } = await import('../../../app.module.js');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost') + '/api/v1';
    for (const n of ['quanly', 'quanlykb']) {
      const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: n, password: 'matkhau-gia-1' }) });
      tokens[n] = ((await r.json()) as { token: string }).token;
    }
  });
  afterAll(async () => {
    await app?.close();
    await pool?.end();
  });

  const call = async (user: string, method: string, path: string, body?: unknown, key?: string, branch = user === 'quanlykb' ? env.kb.branchId : env.hb.branchId) => {
    const r = await fetch(`${base}${path}`, {
      method,
      headers: { authorization: `Bearer ${tokens[user]}`, 'x-branch-id': branch, ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(key ? { 'idempotency-key': key } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, body: (await r.json().catch(() => null)) as any };
  };

  it('khách cũ chữ thường đã được mã hóa khi máy chủ bật', async () => {
    const raw = (await pool.query(`select id_no from customers where id = $1`, [legacyId])).rows[0].id_no;
    expect(raw.startsWith('enc1:')).toBe(true);
    expect(decryptPii(raw)).toBe('001099000052');
  });

  it('lưu mã hóa, màn hình đọc chữ thường, tìm đủ 12 số ra khách, trùng số thì chặn', async () => {
    const c = await call('quanly', 'POST', '/customers', { name: 'Khách CCCD Giả', phone: '0901000053', idNo: '001099000053' });
    expect(c.status).toBe(201);
    const raw = (await pool.query(`select id_no from customers where id = $1`, [c.body.id])).rows[0].id_no;
    expect(raw).not.toContain('001099000053');
    expect((await call('quanly', 'GET', `/customers/${c.body.id}`)).body.idNo).toBe('001099000053');
    const found = await call('quanly', 'GET', '/customers', undefined, undefined);
    expect(found.status).toBe(200);
    const search = await call('quanly', 'GET', '/customers?q=001099000053');
    expect(JSON.stringify(search.body)).toContain('Khách CCCD Giả');
    const list = await call('quanly', 'GET', '/customers/list?text=001099000052');
    expect(JSON.stringify(list.body)).toContain('Khách Cũ Giả');
    const dup = await call('quanly', 'POST', '/customers', { name: 'Trùng Giả', phone: '0901000054', idNo: '001099000053' });
    expect(dup.status).toBe(409);
  });

  it('xóa thông tin cá nhân khi khách yêu cầu: cần quyền riêng, ghi lý do, giữ mã khách', async () => {
    const c = await call('quanly', 'POST', '/customers', { name: 'Khách Xin Xóa Giả', phone: '0901000055', idNo: '001099000055', email: 'gia@example.com' });
    expect(c.status).toBe(201);
    expect((await call('quanly', 'POST', `/customers/${c.body.id}/anonymize`, { reason: 'khách yêu cầu' })).status).toBe(403);
    await pool.query(`update roles set permissions = permissions || '{customer.anonymize}' where code = 'manager'`);
    expect((await call('quanly', 'POST', `/customers/${c.body.id}/anonymize`, { reason: 'x' })).body.code).toBe('REASON_REQUIRED');
    const r = await call('quanly', 'POST', `/customers/${c.body.id}/anonymize`, { reason: 'Khách gọi điện yêu cầu' });
    expect(r.status).toBe(201);
    expect(r.body.cleared).toEqual(expect.arrayContaining(['phone', 'idNo', 'email']));
    const row = (await pool.query(`select name, phone, id_no, email, code from customers where id = $1`, [c.body.id])).rows[0];
    expect(row).toMatchObject({ phone: null, id_no: null, email: null });
    expect(row.name).toBe(`Khách đã xóa thông tin (${row.code})`);
    const log = (await pool.query(`select after::text a from audit_log where entity = 'customers' and entity_id = $1 and action = 'anonymize'`, [c.body.id])).rows[0].a;
    expect(log).not.toContain('0901000055');
    // Số điện thoại đã xóa dùng lại được cho khách mới.
    expect((await call('quanly', 'POST', '/customers', { name: 'Khách Mới Giả', phone: '0901000055' })).status).toBe(201);
  });

  it('dọn phiên hết hạn và thiết bị lâu không dùng, không xóa phiên còn dùng', async () => {
    const u = (await pool.query(`select id from users where username = 'quanly'`)).rows[0].id;
    const old = new Date(Date.now() - 400 * 86400_000);
    await pool.query(`insert into user_sessions (user_id, created_at, last_seen_at, refresh_hash) values ($1, $2, $2, 'cu-gia-1'), ($1, now() - interval '13 hours', now() - interval '13 hours', 'cu-gia-2')`, [u, old]);
    await pool.query(`insert into trusted_devices (user_id, secret_hash, pin_hash, password_stamp, created_at) values ($1, 'x', 'y', 'z', $2)`, [u, old]);
    const r = await housekeeping(env.db);
    expect(r.expired).toBeGreaterThanOrEqual(1);
    expect(r.devices).toBe(1);
    expect(r.deleted).toBe(1);
    const left = (await pool.query(`select refresh_hash, revoked_by from user_sessions where refresh_hash = 'cu-gia-2' or revoked_by like 'tự động%'`)).rows;
    expect(left.every((x) => x.refresh_hash === null)).toBe(true);
    // Phiên đang dùng (vừa đăng nhập) vẫn gọi được API.
    expect((await call('quanly', 'GET', '/customers')).status).toBe(200);
  });
});
