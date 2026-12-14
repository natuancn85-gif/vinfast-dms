/** W45 (tiếp): sửa các lỗi của vòng kiểm tra 4 và 5 ngày 13/12/2026 — mỗi điểm một kiểm thử, dữ liệu giả. */
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import type { ExecutionContext, INestApplication } from '@nestjs/common';
import type pg from 'pg';
import { of } from 'rxjs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MaxBodyInterceptor } from '../../../common/max-body.interceptor.js';
import { clientIp } from '../../../common/request-context.js';
import { freshDb, TEST_DB_URL } from '../../../test-kit/db.js';
import { askQuota, resetAskQuota } from '../../agent/services/ai.service.js';
import { hashPassword } from '../../platform/index.js';

describe('W45 vòng 5: luật thuần', () => {
  it('lỗi 3: máy trong mạng nội bộ gọi thẳng không được tin header; chỉ tin chính máy này và TRUSTED_PROXIES', () => {
    const old = process.env.TRUSTED_PROXIES;
    delete process.env.TRUSTED_PROXIES;
    const h = { 'x-forwarded-for': '5.6.7.8' };
    expect(clientIp({ socket: { remoteAddress: '192.168.1.50' }, headers: h })).toBe('192.168.1.50');
    expect(clientIp({ socket: { remoteAddress: '::ffff:10.0.0.9' }, headers: h })).toBe('::ffff:10.0.0.9');
    expect(clientIp({ socket: { remoteAddress: '172.18.0.2' }, headers: h })).toBe('172.18.0.2');
    expect(clientIp({ socket: { remoteAddress: '127.0.0.1' }, headers: h })).toBe('5.6.7.8');
    process.env.TRUSTED_PROXIES = '172., 10.0.0.9';
    expect(clientIp({ socket: { remoteAddress: '172.18.0.2' }, headers: h })).toBe('5.6.7.8');
    expect(clientIp({ socket: { remoteAddress: '::ffff:10.0.0.9' }, headers: h })).toBe('5.6.7.8');
    expect(clientIp({ socket: { remoteAddress: '10.0.0.90' }, headers: h })).toBe('10.0.0.90');
    if (old === undefined) delete process.env.TRUSTED_PROXIES;
    else process.env.TRUSTED_PROXIES = old;
  });

  it('lỗi 9: trợ lý có trần lượt hỏi mỗi người mỗi giờ, hết giờ thì hỏi lại được', () => {
    resetAskQuota();
    process.env.AGENT_ASK_PER_HOUR = '2';
    const t = 1_800_000_000_000;
    askQuota('u1', 'b1', t);
    askQuota('u1', 'b1', t + 1000);
    expect(() => askQuota('u1', 'b1', t + 2000)).toThrow(/quá nhiều/);
    expect(() => askQuota('u2', 'b1', t + 2000)).not.toThrow();
    expect(() => askQuota('u1', 'b1', t + 3_600_001)).not.toThrow();
    delete process.env.AGENT_ASK_PER_HOUR;
    resetAskQuota();
  });

  it('lỗi 8: lần gửi file quá lớn hoặc thiếu độ dài bị chặn trước khi đọc', () => {
    const run = (len?: string) =>
      new MaxBodyInterceptor(1000).intercept({ switchToHttp: () => ({ getRequest: () => ({ headers: len === undefined ? {} : { 'content-length': len } }) }) } as unknown as ExecutionContext, { handle: () => of('ok') });
    expect(() => run('1001')).toThrow(/quá lớn/);
    expect(() => run()).toThrow(/thiếu độ dài/);
    expect(() => run('1000')).not.toThrow();
  });
});

describe.skipIf(!TEST_DB_URL)('W45: sửa theo vòng kiểm tra 4 và 5', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let base: string;
  let env: Awaited<ReturnType<typeof freshDb>>;
  const tokens: Record<string, string> = {};
  let cust = '';
  let itemId = '';

  beforeAll(async () => {
    env = await freshDb();
    pool = env.pool;
    process.env.DATABASE_URL = TEST_DB_URL;
    process.env.AUTH_SECRET = 's'.repeat(40);
    const h = await hashPassword('matkhau-gia-1');
    for (const [user, role, both] of [
      ['thungan', 'cashier', false],
      ['covan', 'service_advisor', false],
      ['quanly', 'manager', true],
      ['chu', 'owner', true],
      ['ketoan1', 'accountant', false],
      ['ketoan2', 'accountant', false],
    ] as const) {
      const u = await pool.query(`insert into users (username, full_name, password_hash, must_change_password) values ($1, $1, $2, false) returning id`, [user, h]);
      for (const b of both ? [env.hb.branchId, env.kb.branchId] : [env.hb.branchId]) await pool.query(`insert into user_branch_roles select $1, $2, id from roles where code = $3`, [u.rows[0].id, b, role]);
    }
    await pool.query(`update roles set permissions = permissions || '{workshop.parts.issue,workshop.ro.manage,workshop.tech,cash.collect}' where code = 'manager'`);
    const company = (await pool.query(`select company_id from branches where id = $1`, [env.hb.branchId])).rows[0].company_id;
    itemId = (await pool.query(`insert into items (company_id, kind, product_code, name, tracking, source) values ($1, 'part', 'PT-V45', 'PT-V45', 'qty', 'manual') returning id`, [company])).rows[0].id;
    await pool.query(`insert into item_prices (item_id, kind, price, effective_from, source) values ($1, 'retail', 200000, now() - interval '40 days', 'manual'), ($1, 'wholesale', 120000, now() - interval '40 days', 'manual')`, [itemId]);
    const { AppModule } = await import('../../../app.module.js');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost') + '/api/v1';
    for (const n of ['thungan', 'covan', 'quanly', 'chu', 'ketoan1', 'ketoan2']) {
      const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: n, password: 'matkhau-gia-1' }) });
      tokens[n] = ((await r.json()) as { token: string }).token;
    }
    cust = (await call('quanly', 'POST', '/customers', { name: 'Khách giả vòng bốn', phone: '0912345670' })).body.id;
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

  it('vòng 4 lỗi 1: lịch sử giá không trả giá nhập cho người không được xem giá nhập', async () => {
    const kinds = async (u: string) => ((await call(u, 'GET', `/catalog/items/${itemId}/prices`)).body as { kind: string }[]).map((x) => x.kind).sort();
    expect(await kinds('thungan')).toEqual(['retail']);
    expect(await kinds('chu')).toEqual(['retail', 'wholesale']);
  });

  it('vòng 4 lỗi 2 và 9: công việc gõ mã tự do phải có quản lý duyệt; khóa trùng lệnh của chi nhánh khác bị chặn', async () => {
    const body = { vin: 'RLLV45TEST0000001', customerId: cust, lines: [{ lineType: 'labor', productCode: 'CV-LA-GIA', qty: '1', unitPrice: '50000' }] };
    const a = await call('covan', 'POST', '/workshop/repair-orders', body, randomUUID());
    expect([a.status, a.body.code]).toEqual([403, 'RO_PRICE_NEEDS_APPROVAL']);
    const key = randomUUID();
    const ok = await call('quanly', 'POST', '/workshop/repair-orders', body, key);
    expect([ok.status, ok.body?.code, ok.body?.message]).toEqual([201, undefined, undefined]);
    expect((await call('quanly', 'POST', '/workshop/repair-orders', body, key)).body.duplicate).toBe(true);
    const other = await call('quanly', 'POST', '/workshop/repair-orders', body, key, env.kb.branchId);
    expect([other.status, other.body.code]).toEqual([409, 'IDEMPOTENCY_CONFLICT']);
  });

  it('vòng 4 lỗi 3: bảng giá thấp đang tắt, quản lý bật lại hoặc kéo dài hạn thì bị chặn; chủ đại lý bật được', async () => {
    const b = await call('chu', 'POST', '/catalog/price-books', { name: 'Bảng giá thấp giả', active: false, branchIds: [env.hb.branchId] });
    expect(b.status).toBe(201);
    expect((await call('chu', 'POST', `/catalog/price-books/${b.body.id}/prices`, { lines: [{ productCode: 'PT-V45', price: '100000' }] })).status).toBe(201);
    const on = await call('quanly', 'PATCH', `/catalog/price-books/${b.body.id}`, { active: true });
    expect([on.status, on.body.code]).toEqual([403, 'PRICE_DROP_NEEDS_OWNER']);
    expect((await call('quanly', 'PATCH', `/catalog/price-books/${b.body.id}`, { note: 'chỉ đổi ghi chú' })).status).toBe(200);
    expect((await call('chu', 'PATCH', `/catalog/price-books/${b.body.id}`, { active: true, validTo: '2027-01-31' })).status).toBe(200);
    const longer = await call('quanly', 'PATCH', `/catalog/price-books/${b.body.id}`, { validTo: '2027-12-31' });
    expect([longer.status, longer.body.code]).toEqual([403, 'PRICE_DROP_NEEDS_OWNER']);
  });

  it('vòng 5 lỗi 4: gửi lại khóa lệnh trợ lý của người khác không đọc được kết quả của họ', async () => {
    const key = randomUUID();
    const mine = await call('ketoan1', 'POST', '/agent/commands', { kind: 'vf.receivables', prompt: 'VinFast còn nợ bao nhiêu?' }, key);
    expect(mine.status).toBe(201);
    expect((await call('ketoan1', 'POST', '/agent/commands', { kind: 'vf.receivables' }, key)).body.duplicate).toBe(true);
    const peek = await call('ketoan2', 'POST', '/agent/commands', { kind: 'vf.receivables' }, key);
    expect([peek.status, peek.body.code]).toEqual([409, 'IDEMPOTENCY_CONFLICT']);
  });
});
