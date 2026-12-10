/**
 * T15C nối AI qua HTTP thật, Claude thay bằng bản giả có kịch bản: AI gọi lệnh đọc (chạy ngay), lệnh ghi (chỉ vào
 * hàng chờ duyệt), mọi thứ gửi ra ngoài đã che SĐT / CCCD; người hỏi không tự duyệt lệnh AI tạo.
 */
import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { freshDb, TEST_DB_URL } from '../../../test-kit/db.js';
import { hashPassword } from '../../platform/index.js';
import { CLAUDE } from '../controllers/agent.controller.js';
import type { ClaudeClient } from '../services/ai.service.js';

type Params = Parameters<ClaudeClient['create']>[0];
const msg = (stop: string, content: unknown[]) => ({ id: 'msg_gia', type: 'message', role: 'assistant', model: 'claude-opus-5-5', stop_reason: stop, stop_sequence: null, content, usage: {} }) as never;

describe.skipIf(!TEST_DB_URL)('T15C: trợ lý AI (Claude giả)', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let base: string;
  let env: Awaited<ReturnType<typeof freshDb>>;
  const tokens: Record<string, string> = {};
  const sent: Params[] = [];
  let script: ((p: Params) => unknown)[] = [];
  const fake: ClaudeClient = {
    create: async (p) => {
      sent.push(JSON.parse(JSON.stringify(p)));
      const step = script.shift();
      if (!step) throw new Error('hết kịch bản');
      return step(p) as never;
    },
  };

  beforeAll(async () => {
    env = await freshDb();
    pool = env.pool;
    process.env.DATABASE_URL = TEST_DB_URL;
    process.env.AUTH_SECRET = 's'.repeat(40);
    const h = await hashPassword('matkhau-gia-1');
    for (const [user, role] of [
      ['ketoangia', 'accountant'],
      ['quanlygia', 'manager'],
    ]) {
      const u = await pool.query(`insert into users (username, full_name, password_hash, must_change_password) values ($1, $1, $2, false) returning id`, [user, h]);
      await pool.query(`insert into user_branch_roles select $1, $2, id from roles where code = $3`, [u.rows[0].id, env.hb.branchId, role]);
    }
    await pool.query(`insert into dms_gsm_claims (dms_gsm_no, branch_id, dms_status, amount) values ('GSMGIA09', $1, 'Đã duyệt', 990000)`, [env.hb.branchId]);
    const { AppModule } = await import('../../../app.module.js');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(CLAUDE).useValue(fake).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost') + '/api/v1';
    for (const n of ['ketoangia', 'quanlygia']) {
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

  it('AI đọc số liệu (chạy ngay), đề xuất ghi GSM (chỉ chờ duyệt); không gửi SĐT / CCCD ra ngoài', async () => {
    sent.length = 0;
    script = [
      () => msg('tool_use', [{ type: 'tool_use', id: 'tu1', name: 'vf_receivables', input: {} }]),
      () => msg('tool_use', [{ type: 'text', text: 'Em ghi sổ GSM.' }, { type: 'tool_use', id: 'tu2', name: 'gsm_book', input: { dmsGsmNo: 'GSMGIA09' } }]),
      () => msg('end_turn', [{ type: 'text', text: 'VinFast còn nợ 990.000 ₫. Đã tạo lệnh chờ duyệt ghi sổ GSM.' }]),
    ];
    const r = await call('ketoangia', 'POST', '/agent/ask', {
      question: 'VinFast còn nợ bao nhiêu? Ghi sổ GSM GSMGIA09 giúp. Khách gọi 0912345678, CCCD 001090000001.',
      history: [{ role: 'user', text: 'Hôm qua khách 0987000111 hỏi' }, { role: 'assistant', text: 'Dạ.' }],
    });
    expect(r.status).toBe(201);
    expect(r.body.answer).toMatch(/990.000/);
    expect(r.body.commands.map((c: any) => [c.kind, c.status])).toEqual([
      ['vf.receivables', 'executed'],
      ['gsm.book', 'pending'],
    ]);
    // Chưa ghi sổ gì: lệnh ghi còn chờ.
    expect((await pool.query(`select count(*)::int n from money_ledger where account = 'ar_vf_gsm'`)).rows[0].n).toBe(0);
    // Gửi ra ngoài: đã che, có kết quả công cụ, có nhắc chờ duyệt.
    const all = JSON.stringify(sent);
    expect(all).not.toMatch(/0912345678|001090000001|0987000111/);
    expect(all).toMatch(/\[SĐT đã che\]/);
    expect(all).toMatch(/\[CCCD đã che\]/);
    expect(all).toMatch(/cho_duyet/);
    expect(sent[0]!.model).toBe('claude-opus-5-5');
    expect(sent[2]!.messages.at(-1)!.role).toBe('user');
    // Người hỏi không tự duyệt lệnh AI tạo; người khác duyệt thì chạy.
    const id = r.body.commands[1].id;
    expect((await call('ketoangia', 'POST', `/agent/commands/${id}/approve`)).body.code).toBe('AGENT_SELF_APPROVE');
    expect((await call('quanlygia', 'POST', `/agent/commands/${id}/approve`)).body.status).toBe('executed');
    const cmd = await pool.query(`select source, prompt from agent_commands where id = $1`, [id]);
    expect(cmd.rows[0].source).toBe('ai');
    expect(cmd.rows[0].prompt).not.toMatch(/0912345678/);
  });

  it('AI gọi công cụ lạ / thiếu quyền: báo lỗi cho AI, không vỡ; AI từ chối thì trả câu mặc định', async () => {
    script = [
      () => msg('tool_use', [{ type: 'tool_use', id: 'a', name: 'dms_gui_don', input: {} }, { type: 'tool_use', id: 'b', name: 'approvals_list', input: {} }]),
      (p) => {
        const res = (p.messages.at(-1)!.content as any[]).map((x) => [x.tool_use_id, x.is_error]);
        expect(res).toEqual([
          ['a', true],
          ['b', true],
        ]);
        return msg('end_turn', [{ type: 'text', text: 'Anh/chị không có quyền xem việc chờ duyệt.' }]);
      },
    ];
    expect((await call('ketoangia', 'POST', '/agent/ask', { question: 'Có gì chờ duyệt?' })).body.answer).toMatch(/không có quyền/);
    script = [() => msg('refusal', [])];
    expect((await call('ketoangia', 'POST', '/agent/ask', { question: 'Câu lạ' })).body.answer).toMatch(/không trả lời/);
  });

  it('W44 vòng 6: Claude dừng giữa chừng (pause_turn) đủ 8 vòng → vẫn có câu báo, không trả lời trống', async () => {
    script = Array.from({ length: 8 }, () => () => msg('pause_turn', [{ type: 'text', text: '' }]));
    const r = await call('ketoangia', 'POST', '/agent/ask', { question: 'Tổng hợp mọi thứ giúp em' });
    expect(r.status).toBe(201);
    expect(r.body.answer).toContain('quá nhiều bước');
  });
});
