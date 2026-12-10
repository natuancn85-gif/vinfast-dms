/** T15C qua HTTP thật: lệnh đọc chạy ngay, lệnh ghi chờ người khác duyệt, chạy lỗi ghi lại, không tự duyệt, sổ lệnh. */
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { freshDb, TEST_DB_URL } from '../../../test-kit/db.js';
import { hashPassword } from '../../platform/index.js';

describe.skipIf(!TEST_DB_URL)('T15C: trợ lý, lệnh nội bộ có duyệt', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let base: string;
  let env: Awaited<ReturnType<typeof freshDb>>;
  const tokens: Record<string, string> = {};

  beforeAll(async () => {
    env = await freshDb();
    pool = env.pool;
    process.env.DATABASE_URL = TEST_DB_URL;
    process.env.AUTH_SECRET = 's'.repeat(40);
    delete process.env.ANTHROPIC_API_KEY;
    const h = await hashPassword('matkhau-gia-1');
    for (const [user, role] of [
      ['ketoangia', 'accountant'],
      ['quanlygia', 'manager'],
      ['tvbhgia', 'sales'],
    ]) {
      const u = await pool.query(`insert into users (username, full_name, password_hash, must_change_password) values ($1, $1, $2, false) returning id`, [user, h]);
      await pool.query(`insert into user_branch_roles select $1, $2, id from roles where code = $3`, [u.rows[0].id, env.hb.branchId, role]);
    }
    await pool.query(`insert into dms_gsm_claims (dms_gsm_no, branch_id, dms_status, amount) values ('GSMGIA09', $1, 'Đã duyệt', 990000)`, [env.hb.branchId]);
    await pool.query(`insert into dms_gsm_claims (dms_gsm_no, branch_id, dms_status, amount) values ('GSMGIA10', $1, 'Đã duyệt', 100000)`, [env.hb.branchId]);
    // Vai trò tự đặt: chỉ được dùng trợ lý, không có quyền sổ VinFast (W12).
    const r = await pool.query(`insert into roles (code, name, permissions) values ('trolygia', 'Trợ lý giả', '{agent.use,docs.view}') returning id`);
    const u = await pool.query(`insert into users (username, full_name, password_hash, must_change_password) values ('trolygia', 'trolygia', $1, false) returning id`, [h]);
    await pool.query(`insert into user_branch_roles values ($1, $2, $3)`, [u.rows[0].id, env.hb.branchId, r.rows[0].id]);
    const { AppModule } = await import('../../../app.module.js');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost') + '/api/v1';
    for (const n of ['ketoangia', 'quanlygia', 'tvbhgia', 'trolygia']) {
      const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: n, password: 'matkhau-gia-1' }) });
      tokens[n] = ((await r.json()) as { token: string }).token;
    }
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

  it('chưa đặt khóa Claude: hỏi AI báo chưa bật, sổ lệnh vẫn chạy', async () => {
    const r = await call('ketoangia', 'POST', '/agent/ask', { question: 'VinFast còn nợ bao nhiêu?' });
    expect([r.status, r.body.code]).toEqual([503, 'AI_NOT_CONFIGURED']);
  });

  it('lệnh đọc chạy ngay; sai loại, sai tham số bị chặn; không có quyền thì không gửi được', async () => {
    expect((await call('ketoangia', 'GET', '/agent/kinds')).body.find((k: any) => k.kind === 'gsm.book').needsApproval).toBe(true);
    const r = await call('ketoangia', 'POST', '/agent/commands', { kind: 'vf.receivables', prompt: 'VinFast còn nợ bao nhiêu?' }, randomUUID());
    expect([r.status, r.body.command.status, r.body.command.result.byDms]).toEqual([201, 'executed', '1090000']);
    expect((await call('ketoangia', 'POST', '/agent/commands', { kind: 'dms.gui-don' }, randomUUID())).body.code).toBe('AGENT_KIND_UNKNOWN');
    expect((await call('ketoangia', 'POST', '/agent/commands', { kind: 'gsm.book', params: { sai: 1 } }, randomUUID())).body.code).toBe('AGENT_PARAMS_INVALID');
    expect((await call('tvbhgia', 'POST', '/agent/commands', { kind: 'alerts.summary' }, randomUUID())).status).toBe(403);
    expect((await call('ketoangia', 'POST', '/agent/commands', { kind: 'approvals.list' }, randomUUID())).status).toBe(403);
  });

  it('lệnh ghi: chờ duyệt, không tự duyệt, người khác duyệt thì chạy; duyệt lại bị chặn', async () => {
    const s = await call('ketoangia', 'POST', '/agent/commands', { kind: 'gsm.book', params: { dmsGsmNo: 'GSMGIA09' } }, randomUUID());
    expect(s.body.command.status).toBe('pending');
    const id = s.body.command.id;
    expect((await call('ketoangia', 'POST', `/agent/commands/${id}/approve`)).body.code).toBe('AGENT_SELF_APPROVE');
    const a = await call('quanlygia', 'POST', `/agent/commands/${id}/approve`);
    expect([a.body.status, a.body.result.duplicate]).toEqual(['executed', false]);
    expect((await pool.query(`select coalesce(sum(amount),0)::text s from money_ledger where account = 'ar_vf_gsm'`)).rows[0].s).toBe('990000');
    // W14: chứng từ đứng tên người duyệt (người có quyền), không phải người xin lệnh.
    expect((await pool.query(`select u.username from documents d join users u on u.id = d.created_by where d.id = $1`, [id])).rows.map((r) => r.username)).toEqual(['quanlygia']);
    expect((await call('quanlygia', 'POST', `/agent/commands/${id}/approve`)).body.code).toBe('AGENT_COMMAND_DECIDED');
  });

  it('chạy lỗi ghi lại lý do; từ chối có lý do; sổ lệnh lọc theo trạng thái', async () => {
    const s = await call('ketoangia', 'POST', '/agent/commands', { kind: 'claims.batch.create', params: {} }, randomUUID());
    const f = await call('quanlygia', 'POST', `/agent/commands/${s.body.command.id}/approve`);
    expect([f.body.status, f.body.error]).toEqual(['failed', expect.stringMatching(/^CLAIM_NOTHING_ELIGIBLE/)]);
    const s2 = await call('quanlygia', 'POST', '/agent/commands', { kind: 'warranty.book', params: { dmsWcNo: 'WCX' } }, randomUUID());
    const rj = await call('ketoangia', 'POST', `/agent/commands/${s2.body.command.id}/reject`, { reason: 'chưa có ĐXBH này' });
    expect([rj.body.status, rj.body.reason]).toEqual(['rejected', 'chưa có ĐXBH này']);
    expect((await call('ketoangia', 'GET', '/agent/commands?status=executed')).body).toHaveLength(2);
    expect((await call('ketoangia', 'GET', '/agent/commands')).body).toHaveLength(4);
  });

  it('W12: không có quyền của việc thì không từ chối được; lệnh kẹt giữa chừng duyệt lại được; Việc của tôi có lệnh chờ', async () => {
    const s = await call('ketoangia', 'POST', '/agent/commands', { kind: 'gsm.book', params: { dmsGsmNo: 'GSMGIA10' } }, randomUUID());
    const id = s.body.command.id;
    expect((await call('quanlygia', 'GET', '/my-work')).body.agentCommands.map((c: any) => c.id)).toContain(id);
    expect((await call('trolygia', 'POST', `/agent/commands/${id}/reject`, { reason: 'không thích' })).status).toBe(403);
    // Máy chủ dừng ngay sau khi ghi "đã bấm duyệt": vừa xong thì báo đang chạy; quá 2 phút thì duyệt lại được, ghi sổ một lần.
    const q = (await pool.query(`select id from users where username = 'quanlygia'`)).rows[0].id;
    await pool.query(`update agent_commands set decided_by = $1, decided_at = now() where id = $2`, [q, id]);
    expect((await call('quanlygia', 'POST', `/agent/commands/${id}/approve`)).body.code).toBe('AGENT_COMMAND_RUNNING');
    await pool.query(`update agent_commands set decided_at = now() - interval '5 minutes' where id = $1`, [id]);
    const a = await call('quanlygia', 'POST', `/agent/commands/${id}/approve`);
    expect([a.body.status, a.body.code, a.body.error]).toEqual(['executed', undefined, null]);
    expect((await pool.query(`select coalesce(sum(amount),0)::text s from money_ledger where account = 'ar_vf_gsm'`)).rows[0].s).toBe('1090000');
  });

  it('W44 vòng 5: gửi lại khóa lệnh của người khác mà không có quyền thì bị chặn, không đọc được kết quả cũ', async () => {
    const key = randomUUID();
    expect((await call('ketoangia', 'POST', '/agent/commands', { kind: 'vf.receivables' }, key)).status).toBe(201);
    const r = await call('trolygia', 'POST', '/agent/commands', { kind: 'vf.receivables' }, key);
    expect(r.status).toBe(403);
    expect(r.body.command).toBeUndefined();
    expect((await call('ketoangia', 'POST', '/agent/commands', { kind: 'vf.receivables' }, key)).body.duplicate).toBe(true);
  });
});
