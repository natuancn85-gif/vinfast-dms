/** T14 qua HTTP thật: Bảng lệch (thứ tự, nhóm), giao việc, tạm ẩn, đóng tay, Việc của tôi theo vai trò, hộp duyệt theo mức, báo sáng. */
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { freshDb, TEST_DB_URL } from '../../../test-kit/db.js';
import { hashPassword } from '../../platform/index.js';

describe.skipIf(!TEST_DB_URL)('T14: Bảng lệch, việc của tôi, báo sáng', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let base: string;
  let env: Awaited<ReturnType<typeof freshDb>>;
  const tokens: Record<string, string> = {};
  const uid: Record<string, string> = {};
  const al: Record<string, string> = {};

  beforeAll(async () => {
    env = await freshDb();
    pool = env.pool;
    process.env.DATABASE_URL = TEST_DB_URL;
    process.env.AUTH_SECRET = 's'.repeat(40);
    const h = await hashPassword('matkhau-gia-1');
    const b = env.hb.branchId;
    for (const [user, role] of [
      ['chugia', 'owner'],
      ['quanlygia', 'manager'],
      ['thukhogia', 'warehouse'],
    ]) {
      const u = await pool.query(`insert into users (username, full_name, password_hash, must_change_password) values ($1, $1, $2, false) returning id`, [user, h]);
      uid[user] = u.rows[0].id;
      await pool.query(`insert into user_branch_roles select $1, $2, id from roles where code = $3`, [u.rows[0].id, b, role]);
    }
    for (const [code, ago] of [
      ['VEH_DMS_NOT_IN_STOCK', 3],
      ['WTY_NO_CLAIM', 1],
      ['PO_LATE', 5],
      ['MA_LA_GIA', 0],
    ] as const) {
      const r = await pool.query(`insert into alerts (code, branch_id, dms_ref, message, created_at) values ($1, $2, $3, $4, now() - ($5 || ' days')::interval) returning id`, [code, b, `REF-${code}`, `Nội dung giả ${code}`, String(ago)]);
      al[code] = r.rows[0].id;
    }
    // Việc chờ duyệt: ca lệch 50.000đ (quản lý), ưu đãi xe 6.000.000đ (vượt mức quản lý → chủ đại lý).
    await pool.query(`insert into cash_shifts (id, branch_id, user_id, status, opening_cash, opened_at, closed_at, expected_cash, counted_cash, diff) values ($1, $2, $3, 'pending_approval', 0, now() - interval '1 day', now(), 100000, 50000, -50000)`, [randomUUID(), b, uid.quanlygia]);
    const company = (await pool.query(`select company_id from branches where id = $1`, [b])).rows[0].company_id;
    const cus = (await pool.query(`insert into customers (company_id, name) values ($1, 'Khách Giả') returning id`, [company])).rows[0].id;
    await pool.query(
      `insert into vehicle_sales (id, branch_id, customer_id, product_code, model, battery_service, price_date, list_price, discount, total, vat_rate, needs_approval)
       values ($1, $2, $3, 'EH9M_2026_BLK', 'EH9M_2026', 'Thuê 1 Pin', current_date, 30000000, 6000000, 24000000, 10, true)`,
      [randomUUID(), b, cus],
    );
    const { AppModule } = await import('../../../app.module.js');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost') + '/api/v1';
    for (const n of Object.keys(uid)) {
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

  it('Bảng lệch: đỏ trước, lâu trước; mã lạ vào nhóm Khác; tổng theo nhóm', async () => {
    const r = await call('quanlygia', 'GET', '/alerts');
    expect(r.body.items.map((a: any) => [a.code, a.severity, a.area])).toEqual([
      ['VEH_DMS_NOT_IN_STOCK', 'red', 'stock'],
      ['WTY_NO_CLAIM', 'red', 'warranty'],
      ['PO_LATE', 'yellow', 'purchasing'],
      ['MA_LA_GIA', 'yellow', 'other'],
    ]);
    expect([r.body.summary.red, r.body.summary.yellow]).toEqual([2, 2]);
    expect((await call('quanlygia', 'GET', '/alerts?area=stock')).body.items).toHaveLength(1);
    expect((await call('quanlygia', 'GET', '/alerts/catalog')).body.codes.WTY_NO_CLAIM.owners).toContain('service_advisor');
  });

  it('Việc của tôi theo vai trò; giao việc; thủ kho không đóng được', async () => {
    let w = await call('thukhogia', 'GET', '/my-work');
    expect([w.body.alerts.map((a: any) => a.code), w.body.approvals]).toEqual([['VEH_DMS_NOT_IN_STOCK', 'PO_LATE'], []]);
    expect((await call('thukhogia', 'POST', `/alerts/${al.WTY_NO_CLAIM}/assign`, { userId: uid.thukhogia })).status).toBe(403);
    const a = await call('quanlygia', 'POST', `/alerts/${al.WTY_NO_CLAIM}/assign`, { userId: uid.thukhogia, text: 'Quét phụ tùng cũ giúp' });
    expect(a.body.alert.assignedTo).toBe(uid.thukhogia);
    expect(a.body.alert.assignee).toBe('thukhogia');
    expect(a.body.notes[0].assignee).toBe('thukhogia');
    const people = await call('quanlygia', 'GET', '/alerts/assignees');
    expect(people.body.map((x: any) => x.username)).toContain('thukhogia');
    expect(Object.keys(people.body[0]).sort()).toEqual(['fullName', 'id', 'roles', 'username']);
    expect((await call('thukhogia', 'GET', '/alerts/assignees')).status).toBe(403);
    w = await call('thukhogia', 'GET', '/my-work');
    expect(w.body.alerts.map((x: any) => x.code)).toEqual(['VEH_DMS_NOT_IN_STOCK', 'WTY_NO_CLAIM', 'PO_LATE']);
    const n = await call('thukhogia', 'POST', `/alerts/${al.WTY_NO_CLAIM}/note`, { text: 'Đã tìm thấy, chiều quét' });
    expect(n.body.notes.map((x: any) => [x.kind, x.by])).toEqual([
      ['assign', 'quanlygia'],
      ['note', 'thukhogia'],
    ]);
    expect((await call('thukhogia', 'POST', `/alerts/${al.WTY_NO_CLAIM}/resolve`, { text: 'xong' })).status).toBe(403);
  });

  it('tạm ẩn có giới hạn, đóng tay báo sẽ mở lại nếu còn lệch', async () => {
    expect((await call('quanlygia', 'POST', `/alerts/${al.VEH_DMS_NOT_IN_STOCK}/snooze`, { days: 5, text: 'chờ VinFast' })).body.code).toBe('ALERT_SNOOZE_DAYS');
    expect((await call('quanlygia', 'POST', `/alerts/${al.PO_LATE}/snooze`, { days: 5, text: 'VinFast hẹn thứ Sáu' })).status).toBe(201);
    expect((await call('quanlygia', 'GET', '/alerts')).body.items.map((a: any) => a.code)).not.toContain('PO_LATE');
    expect((await call('quanlygia', 'GET', '/alerts?snoozed=1')).body.items.map((a: any) => a.code)).toContain('PO_LATE');
    const r = await call('quanlygia', 'POST', `/alerts/${al.VEH_DMS_NOT_IN_STOCK}/resolve`, { text: 'xe đã bán, DMS chậm' });
    expect([r.body.willReopen, !!r.body.alert.resolvedAt]).toEqual([true, true]);
    expect((await call('quanlygia', 'POST', `/alerts/${al.MA_LA_GIA}/resolve`, { text: 'đã xem' })).body.willReopen).toBe(false);
    expect((await call('quanlygia', 'GET', '/alerts?status=resolved')).body.items).toHaveLength(2);
    expect((await call('quanlygia', 'POST', `/alerts/${al.MA_LA_GIA}/note`, { text: 'thêm' })).body.code).toBe('ALERT_RESOLVED');
  });

  it('hộp duyệt theo mức: quản lý thấy phần của quản lý, chủ đại lý thấy hết; báo sáng', async () => {
    const all = await call('quanlygia', 'GET', '/approvals');
    expect(all.body.map((x: any) => [x.kind, x.level]).sort()).toEqual([
      ['shift_cash_diff', 'manager'],
      ['vehicle_discount', 'owner'],
    ]);
    expect((await call('quanlygia', 'GET', '/my-work')).body.approvals.map((x: any) => x.kind)).toEqual(['shift_cash_diff']);
    expect((await call('chugia', 'GET', '/my-work')).body.approvals).toHaveLength(2);
    expect((await call('thukhogia', 'GET', '/approvals')).status).toBe(403);
    const m = await call('chugia', 'GET', '/reports/morning');
    expect(m.status).toBe(200);
    expect([m.body.alerts.open.red, m.body.approvals.count, m.body.vinfast.weOwe]).toEqual([1, 2, '0']);
    expect(m.body.text.split('\n')[0]).toMatch(/^Báo sáng \d{2}\/\d{2}\/\d{4}$/);
    expect(m.body.text).toContain('Chờ duyệt: 2 việc.');
    // W12: cảnh báo đỏ tự kiểm bị đóng tay trong 24 giờ hiện trên báo sáng, kèm người đóng và lý do.
    expect(m.body.alerts.handClosedRed.map((a: any) => [a.code, a.by, a.note])).toEqual([['VEH_DMS_NOT_IN_STOCK', 'quanlygia', 'xe đã bán, DMS chậm']]);
    expect(m.body.text).toContain('Cảnh báo đỏ bị đóng tay (chưa chắc đã hết lệch): 1.');
  });
});
