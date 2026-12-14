/**
 * W41 — Cài đặt (theo tài liệu phân quyền & lịch sử thao tác KiotViet): Lịch sử thao tác (ghi đủ người, chi nhánh, IP; lọc; chỉ ghi thêm),
 * thiết bị đăng nhập (đăng xuất, thu hồi), khung giờ truy cập, cờ xem khách của nhân viên khác, khóa sổ.
 */
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { accessHoursText, Decimal, vnDay } from '@vin/shared';
import { freshDb, TEST_DB_URL } from '../../../test-kit/db.js';
import { PostingEngine } from '../../ledger/services/posting-engine.js';
import { inAccessHours } from '../services/access-hours.js';
import { hashPassword } from '../index.js';

describe('W41: khung giờ truy cập (luật thuần)', () => {
  // 2026-12-08 là Thứ ba. 03:00 UTC = 10:00 giờ VN.
  const at = (iso: string) => new Date(iso);
  it('trống = toàn thời gian; đúng ngày, đúng giờ mới được', () => {
    expect(inAccessHours(null, at('2026-12-08T03:00:00Z'))).toBe(true);
    expect(inAccessHours([{ day: 2, from: '08:00', to: '17:00' }], at('2026-12-08T03:00:00Z'))).toBe(true);
    expect(inAccessHours([{ day: 2, from: '08:00', to: '17:00' }], at('2026-12-08T10:00:00Z'))).toBe(false); // 17:00 VN
    expect(inAccessHours([{ day: 3, from: '08:00', to: '17:00' }], at('2026-12-08T03:00:00Z'))).toBe(false);
  });
  it('khung qua nửa đêm tính sang sáng hôm sau', () => {
    const night = [{ day: 1, from: '22:00', to: '06:00' }]; // Thứ hai 22:00 → Thứ ba 06:00
    expect(inAccessHours(night, at('2026-12-07T16:00:00Z'))).toBe(true); // Thứ hai 23:00 VN
    expect(inAccessHours(night, at('2026-12-07T21:00:00Z'))).toBe(true); // Thứ ba 04:00 VN
    expect(inAccessHours(night, at('2026-12-08T00:00:00Z'))).toBe(false); // Thứ ba 07:00 VN
  });
  it('câu khung giờ gộp ngày cùng giờ', () => {
    expect(accessHoursText(null)).toBe('Toàn thời gian');
    expect(accessHoursText([1, 2, 3, 4, 5, 6].map((day) => ({ day, from: '07:30', to: '18:00' })))).toBe('T2–T7 07:30–18:00');
    expect(accessHoursText([0, 1, 3].map((day) => ({ day, from: '08:00', to: '12:00' })))).toBe('T2, T4, CN 08:00–12:00');
  });
});

describe.skipIf(!TEST_DB_URL)('W41: Cài đặt: lịch sử thao tác, thiết bị, khung giờ, cờ dữ liệu, khóa sổ', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let base: string;
  let env: Awaited<ReturnType<typeof freshDb>>;
  const tokens: Record<string, string> = {};
  const ids: Record<string, string> = {};
  const role: Record<string, string> = {};

  const login = async (n: string, ua = 'Mozilla/5.0 (Windows NT 10.0) Chrome/130.0') => {
    const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': ua, 'x-forwarded-for': '203.0.113.7' }, body: JSON.stringify({ username: n, password: 'matkhau-gia-1' }) });
    return { status: r.status, body: (await r.json()) as { token: string; code?: string } };
  };
  const call = async (user: string, method: string, path: string, body?: unknown, token = tokens[user]) => {
    const r = await fetch(`${base}${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, 'x-branch-id': env.hb.branchId, 'x-forwarded-for': '203.0.113.9', ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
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
    role.hr = (await pool.query(`insert into roles (code, name, permissions) select 'gia_hr41', 'Quản lý nhân viên (giả)', permissions || '{users.manage,audit.view}' from roles where code = 'manager' returning id`)).rows[0].id;
    const h = await hashPassword('matkhau-gia-1');
    for (const [user, r] of [
      ['chu41', 'owner'],
      ['chu41b', 'owner'],
      ['ql41', 'hr'],
      ['bh41', 'sales'],
      ['bh41b', 'sales'],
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
    for (const n of Object.keys(ids)) tokens[n] = (await login(n)).body.token;
  });
  afterAll(async () => {
    await app?.close();
    await pool?.end();
  });

  it('đăng nhập: ghi phiên (thiết bị) và một dòng lịch sử có IP', async () => {
    const s = (await pool.query(`select ip, user_agent from user_sessions where user_id = $1`, [ids.bh41])).rows;
    expect(s.length).toBe(1);
    expect(s[0].ip).toBe('203.0.113.7');
    const h = await call('chu41', 'GET', `/settings/history?users=${ids.bh41}&ops=login`);
    expect(h.status).toBe(200);
    expect(h.body.rows.length).toBe(1);
    expect(h.body.rows[0]).toMatchObject({ username: 'bh41', featureLabel: 'Hệ thống (đăng nhập, đăng xuất)', opLabel: 'Đăng nhập', ip: '203.0.113.7', device: 'Chrome / Windows' });
  });

  it('thao tác ghi đủ người, chi nhánh đang làm việc, IP; lọc theo tính năng, thao tác', async () => {
    const c = await call('bh41', 'POST', '/customers', { name: 'Khách giả W41' });
    expect(c.status).toBe(201);
    const h = await call('chu41', 'GET', `/settings/history?features=customers&ops=create`);
    const row = h.body.rows.find((r: { username: string }) => r.username === 'bh41');
    expect(row).toMatchObject({ featureLabel: 'Khách hàng', opLabel: 'Thêm mới', ip: '203.0.113.9' });
    expect(row.branchName).toBeTruthy();
    expect(row.detail).toContain('Khách giả W41');
    // Tìm chữ không dấu.
    expect((await call('chu41', 'GET', `/settings/history?q=khach gia w41`)).body.rows.length).toBeGreaterThan(0);
  });

  it('lịch sử chỉ ghi thêm: không sửa, không xóa được (kể cả quyền CSDL)', async () => {
    await expect(pool.query(`update audit_log set actor = 'x'`)).rejects.toThrow(/chỉ ghi thêm/);
    await expect(pool.query(`delete from audit_log`)).rejects.toThrow(/chỉ ghi thêm/);
  });

  it('chỉ xem lịch sử chi nhánh mình; không quyền thì bị chặn; xuất file ghi lịch sử', async () => {
    expect((await call('bh41', 'GET', '/settings/history')).status).toBe(403);
    expect((await call('ql41', 'GET', `/settings/history?branches=${env.kb.branchId}`)).status).toBe(403);
    const ok = await call('ql41', 'GET', '/settings/history');
    expect(ok.status).toBe(200);
    const ex = await call('ql41', 'POST', '/settings/history/export', {});
    expect(ex.status).toBe(201);
    const n = (await pool.query(`select count(*)::int n from audit_log where action = 'history_export' and user_id = $1 and branch_id = $2`, [ids.ql41, env.hb.branchId])).rows[0].n;
    expect(n).toBe(1);
  });

  it('đổi quyền vai trò: chi tiết ghi rõ bật / tắt quyền nào', async () => {
    const r = await call('chu41', 'POST', '/staff/roles', { name: 'Thủ quỹ giả', description: 'Giữ két', permissions: ['docs.view', 'money.view'] });
    expect(r.status).toBe(201);
    expect((await call('chu41', 'PUT', `/staff/roles/${r.body.id}`, { name: 'Thủ quỹ giả', permissions: ['docs.view'] })).status).toBe(200);
    const list = (await call('chu41', 'GET', '/staff/roles')).body as { id: string; description: string }[];
    expect(list.find((x) => x.id === r.body.id)?.description).toBe('Giữ két');
    const h = await call('chu41', 'GET', '/settings/history?features=roles&ops=update');
    expect(h.body.rows[0].detail).toContain('Tắt quyền: Xem tổng quan bán hàng, Sổ quỹ: xem phiếu thu chi'); // W42: ghi theo ô tick mới
  });

  it('thiết bị đăng nhập: quản lý đăng xuất từ xa → token hết hiệu lực ngay; tự đăng xuất cũng vậy', async () => {
    const list = await call('ql41', 'GET', `/staff/users/${ids.bh41b}/sessions`);
    expect(list.body.length).toBe(1);
    expect((await call('bh41b', 'GET', '/auth/me')).status).toBe(200);
    expect((await call('ql41', 'POST', `/staff/users/${ids.bh41b}/sessions/revoke`, { sessionId: list.body[0].id })).status).toBe(201);
    expect((await call('bh41b', 'GET', '/auth/me')).status).toBe(401);
    // Đăng nhập lại rồi tự đăng xuất.
    tokens.bh41b = (await login('bh41b')).body.token;
    expect((await call('bh41b', 'POST', '/auth/logout')).status).toBe(201);
    expect((await call('bh41b', 'GET', '/auth/me')).status).toBe(401);
    tokens.bh41b = (await login('bh41b')).body.token;
    // Không quản lý người dùng thì không xem / thu hồi thiết bị của người khác.
    expect((await call('bh41', 'GET', `/staff/users/${ids.bh41b}/sessions`)).status).toBe(403);
  });

  it('khung giờ truy cập: ngoài giờ không đăng nhập được, phiên đang mở bị đẩy ra; chủ đại lý không bị giới hạn', async () => {
    const vnNow = new Date(Date.now() + 7 * 3600_000);
    const otherDay = (vnNow.getUTCDay() + 3) % 7;
    const bad = await call('ql41', 'PUT', `/staff/users/${ids.bh41b}/scope`, { viewOthersTrans: true, viewOthersCustomers: true, accessHours: [{ day: otherDay, from: '08:00', to: '17:00' }] });
    expect(bad.status).toBe(200);
    expect((await call('bh41b', 'GET', '/auth/me')).status).toBe(401);
    const l = await login('bh41b');
    expect(l.status).toBe(403);
    expect(l.body.code).toBe('OUTSIDE_ACCESS_HOURS');
    // Mở lại toàn thời gian.
    expect((await call('ql41', 'PUT', `/staff/users/${ids.bh41b}/scope`, { viewOthersTrans: true, viewOthersCustomers: true, accessHours: null })).status).toBe(200);
    expect((await login('bh41b')).status).toBe(201);
    // Chủ đại lý: không đặt khung giờ.
    const own = await call('chu41', 'PUT', `/staff/users/${ids.chu41b}/scope`, { viewOthersTrans: true, viewOthersCustomers: true, accessHours: [{ day: otherDay, from: '08:00', to: '09:00' }] });
    expect(own.status).toBe(400);
    // Giờ sai dạng bị chặn.
    expect((await call('ql41', 'PUT', `/staff/users/${ids.bh41b}/scope`, { viewOthersTrans: true, viewOthersCustomers: true, accessHours: [{ day: 1, from: '8h', to: '17:00' }] })).status).toBe(400);
  });

  it('tắt cờ "xem khách nhân viên khác": chỉ thấy khách mình phụ trách hoặc chưa ai phụ trách', async () => {
    const other = await call('bh41b', 'POST', '/customers', { name: 'Khách của bh41b giả' });
    await pool.query(`update customers set owner_user_id = $1 where id = $2`, [ids.bh41b, other.body.id]);
    const free = await call('chu41', 'POST', '/customers', { name: 'Khách chưa phụ trách giả' });
    await pool.query(`update customers set owner_user_id = null where id = $1`, [free.body.id]);
    const names = async () => ((await call('bh41', 'GET', '/customers/list')).body as { name: string }[]).map((x) => x.name);
    expect(await names()).toContain('Khách của bh41b giả');
    expect((await call('ql41', 'PUT', `/staff/users/${ids.bh41}/scope`, { viewOthersTrans: true, viewOthersCustomers: false, accessHours: null })).status).toBe(200);
    const after = await names();
    expect(after).not.toContain('Khách của bh41b giả');
    expect(after).toContain('Khách chưa phụ trách giả');
    expect((await call('bh41', 'GET', `/customers/${other.body.id}`)).status).toBe(404);
    expect(((await call('bh41', 'GET', `/customers?q=${encodeURIComponent('bh41b')}`)).body as unknown[]).length).toBe(0);
    // Người quản lý vẫn thấy.
    expect((await call('ql41', 'GET', `/customers/${other.body.id}`)).status).toBe(200);
    // Lịch sử ghi trước → sau.
    const h = await call('chu41', 'GET', '/settings/history?features=users');
    expect(h.body.rows.some((r: { detail: string }) => r.detail.includes('Xem khách hàng nhân viên khác phụ trách: Có -> Không'))).toBe(true);
  });

  it('khóa sổ: không hủy chứng từ ngày đã khóa (kể cả chủ đại lý); mở lại phải có lý do', async () => {
    const { DB } = await import('../../../db.provider.js');
    const db = app.get(DB);
    const old = new Date(Date.now() - 3 * 86400_000);
    const D = (n: number) => new Decimal(n);
    const plan = () => ({ stock: [], money: [{ account: 'cash', amount: D(1000) }, { account: 'other_income', amount: D(-1000) }] });
    const doc = await new PostingEngine(db, () => old).post({ id: randomUUID(), docType: 'PT', branchId: env.hb.branchId, createdBy: ids.chu41, ...plan() });
    const yesterday = vnDay(new Date(Date.now() - 86400_000));
    // Không khóa được ngày hôm nay / tương lai; người không quản lý công ty không khóa được.
    expect((await call('chu41', 'PUT', '/settings/book-lock', { lockedUntil: vnDay(new Date()) })).status).toBe(400);
    expect((await call('ql41', 'PUT', '/settings/book-lock', { lockedUntil: yesterday })).status).toBe(403);
    expect((await call('chu41', 'PUT', '/settings/book-lock', { lockedUntil: yesterday })).status).toBe(200);
    expect((await call('bh41', 'GET', '/settings/book-lock')).body.lockedUntil).toBe(yesterday);
    const engine = new PostingEngine(db);
    await expect(engine.cancel({ id: randomUUID(), docId: doc.doc.id, reason: 'thử', by: ids.chu41 })).rejects.toMatchObject({ code: 'BOOKS_LOCKED' });
    // Chứng từ hôm nay vẫn ghi được.
    await expect(engine.post({ id: randomUUID(), docType: 'PT', branchId: env.hb.branchId, createdBy: ids.chu41, ...plan() })).resolves.toBeTruthy();
    // Mở lại kỳ đã khóa cần lý do.
    expect((await call('chu41', 'PUT', '/settings/book-lock', { lockedUntil: null })).status).toBe(400);
    expect((await call('chu41', 'PUT', '/settings/book-lock', { lockedUntil: null, reason: 'Sửa sai phiếu cũ' })).status).toBe(200);
    await expect(engine.cancel({ id: randomUUID(), docId: doc.doc.id, reason: 'thử', by: ids.chu41 })).resolves.toBeTruthy();
    const h = await call('chu41', 'GET', '/settings/history?features=org');
    expect(h.body.rows.map((r: { detail: string }) => r.detail).join('\n')).toContain('Khóa sổ');
  });

  it('W45 (kiểm tra vòng 3, lỗi 10): chủ đại lý không thấy chi nhánh, nhân viên, lịch sử của công ty khác trên cùng máy chủ', async () => {
    const co = (await pool.query(`insert into companies (tax_code, name) values ('0000000045', 'Công ty giả khác') returning id`)).rows[0].id;
    const br = (await pool.query(`insert into branches (company_id, dms_dealer_code, name) values ($1, 'NGIA45', 'Chi nhánh công ty khác') returning id`, [co])).rows[0].id;
    const u = (await pool.query(`insert into users (username, full_name, password_hash, must_change_password) values ('nguoikhac45', 'Người công ty khác', 'x', false) returning id`)).rows[0].id;
    await pool.query(`insert into user_branch_roles select $1, $2, id from roles where code = 'sales'`, [u, br]);
    await pool.query(`insert into audit_log (actor, action, entity, entity_id, user_id, branch_id, after) values ('nguoikhac45', 'create', 'customers', null, $1, $2, '{"name":"khach cong ty khac 45"}')`, [u, br]);
    await pool.query(`insert into audit_log (actor, action, entity, entity_id, user_id, after) values ('nguoikhac45', 'login', 'users', $1::text, $1::uuid, '{}')`, [u]);
    const meta = (await call('chu41', 'GET', '/settings/history/meta')).body;
    expect(meta.branches.map((b: { id: string }) => b.id)).not.toContain(br);
    expect(meta.users.map((x: { username: string }) => x.username)).not.toContain('nguoikhac45');
    const h = await call('chu41', 'GET', '/settings/history?limit=5000');
    expect(h.body.rows.length).toBeGreaterThan(0);
    expect(JSON.stringify(h.body.rows)).not.toContain('nguoikhac45');
    expect((await call('chu41', 'GET', `/settings/history?branches=${br}`)).status).toBe(403);
  });
});
