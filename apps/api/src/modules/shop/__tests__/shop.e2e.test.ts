/** T16 qua HTTP thật: chọn xe đăng web, trang công khai (giá, còn xe), khách để lại thông tin (đồng ý, chống gửi dồn), gọi lại, đổi thành khách. */
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Decimal } from '@vin/shared';
import { freshDb, TEST_DB_URL } from '../../../test-kit/db.js';
import { PostingEngine } from '../../ledger/index.js';
import { hashPassword } from '../../platform/index.js';

describe.skipIf(!TEST_DB_URL)('T16: web bán hàng (bản đầu)', () => {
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
    const h = await hashPassword('matkhau-gia-1');
    for (const [user, role] of [
      ['tvbhgia', 'sales'],
      ['quanlygia', 'manager'],
    ]) {
      const u = await pool.query(`insert into users (username, full_name, password_hash, must_change_password) values ($1, $1, $2, false) returning id`, [user, h]);
      await pool.query(`insert into user_branch_roles select $1, $2, id from roles where code = $3`, [u.rows[0].id, env.hb.branchId, role]);
    }
    const wh = (await pool.query(`select id from warehouses where branch_id = $1 and kind = 'main'`, [env.hb.branchId])).rows[0].id;
    const company = (await pool.query(`select company_id from branches where id = $1`, [env.hb.branchId])).rows[0].company_id;
    for (const [code, price] of [
      ['EH9M_2026_BLK', '30000000'],
      ['EH9X_2026_RED', '40000000'],
      ['EH9Z_2026_WHT', '50000000'],
    ]) {
      const it = await pool.query(`insert into items (company_id, kind, product_code, name, tracking, source) values ($1, 'vehicle', $2, $2, 'serial', 'manual') returning id`, [company, code]);
      await pool.query(`insert into item_prices (item_id, kind, price, effective_from, source) values ($1, 'retail', $2, now() - interval '10 days', 'manual')`, [it.rows[0].id, price]);
    }
    await new PostingEngine(env.db).post({ id: randomUUID(), docType: 'OB', branchId: env.hb.branchId, createdBy: null, money: [], stock: [{ warehouseId: wh, itemKind: 'vehicle', productCode: 'EH9M_2026_BLK', serial: 'RPXV6AAA000000031', qty: new Decimal(1), value: new Decimal(25_000_000) }] });
    const { AppModule } = await import('../../../app.module.js');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost') + '/api/v1';
    for (const n of ['tvbhgia', 'quanlygia']) {
      const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: n, password: 'matkhau-gia-1' }) });
      tokens[n] = ((await r.json()) as { token: string }).token;
    }
  });
  afterAll(async () => {
    await app?.close();
    await pool?.end();
  });

  const call = async (user: string | null, method: string, path: string, body?: unknown, _k?: string, extra: Record<string, string> = {}) => {
    const r = await fetch(`${base}${path}`, {
      method,
      headers: { ...extra, ...(user ? { authorization: `Bearer ${tokens[user]}`, 'x-branch-id': env.hb.branchId } : {}), ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, body: (await r.json().catch(() => null)) as any };
  };
  const lead = (extra: object = {}) => ({ branchId: env.hb.branchId, kind: 'test_ride', name: 'Khách Web Giả', phone: '0900 000 041', productCode: 'EH9M_2026_BLK', consent: true, ...extra });

  it('chọn xe đăng web; trang công khai chỉ thấy xe đã đăng, giá bán lẻ, còn xe / đặt trước, không lộ số khung, giá vốn', async () => {
    expect((await call('tvbhgia', 'PUT', '/shop/listings', { productCode: 'EH9M_2026_BLK', title: 'EH9M', published: true })).status).toBe(403);
    for (const [code, pub, ord] of [
      ['EH9M_2026_BLK', true, 1],
      ['EH9X_2026_RED', true, 2],
      ['EH9Z_2026_WHT', false, 3],
    ] as const) {
      expect((await call('quanlygia', 'PUT', '/shop/listings', { productCode: code, title: `Xe ${code}`, published: pub, sortOrder: ord, imageUrl: 'https://example.com/xe.jpg' })).status).toBe(200);
    }
    expect((await call('quanlygia', 'PUT', '/shop/listings', { productCode: 'KHONGCO', title: 'x', published: true })).body.code).toBe('ITEM_NOT_FOUND');
    expect((await call('quanlygia', 'PUT', '/shop/listings', { productCode: 'EH9Z_2026_WHT', title: 'x', published: true, imageUrl: 'http://khong-an-toan/x.jpg' })).status).toBe(400);
    const br = await call(null, 'GET', '/shop/branches');
    expect(br.body.map((b: any) => b.id)).toContain(env.hb.branchId);
    const v = await call(null, 'GET', `/shop/vehicles?branchId=${env.hb.branchId}`);
    expect(v.body.map((x: any) => [x.productCode, x.price, x.availability])).toEqual([
      ['EH9M_2026_BLK', '30000000', 'in_stock'],
      ['EH9X_2026_RED', '40000000', 'pre_order'],
    ]);
    expect(Object.keys(v.body[0]).sort()).toEqual(['availability', 'description', 'imageUrl', 'kind', 'price', 'productCode', 'title']);
    expect((await call(null, 'GET', '/shop/consent')).body.text).toMatch(/đồng ý/);
  });

  it('khách để lại thông tin: phải đồng ý, số điện thoại đúng; chống gửi dồn; ô ẩn chặn máy tự động', async () => {
    expect((await call(null, 'POST', '/shop/leads', lead({ consent: false }))).status).toBe(400);
    expect((await call(null, 'POST', '/shop/leads', lead({ phone: '111222333444' }))).body.code).toBe('SHOP_PHONE_INVALID');
    for (let i = 0; i < 3; i++) expect((await call(null, 'POST', '/shop/leads', lead({ note: `lần ${i}` }))).status).toBe(201);
    expect((await call(null, 'POST', '/shop/leads', lead())).body.code).toBe('SHOP_TOO_MANY');
    expect((await call(null, 'POST', '/shop/leads', lead({ phone: '0900000042', website: '' }))).status).toBe(201);
    const n = (await pool.query(`select count(*)::int n from online_leads`)).rows[0].n;
    expect((await call(null, 'POST', '/shop/leads', { ...lead({ phone: '0900000043' }), website: 'spam' })).status).toBe(400);
    expect((await pool.query(`select count(*)::int n from online_leads`)).rows[0].n).toBe(n);
    // W43: nhiều khách chung một mạng (wifi cửa hàng, mạng di động): khách thứ 11 vẫn được nhận; quá 40 số khác nhau/giờ thì báo thật là chưa gửi
    const same = { 'x-forwarded-for': '198.51.100.77' };
    for (let i = 0; i < 40; i++) {
      const r = await call(null, 'POST', '/shop/leads', lead({ phone: `09110000${String(i).padStart(2, '0')}` }), undefined, same);
      expect([i, r.status]).toEqual([i, 201]);
    }
    const over = await call(null, 'POST', '/shop/leads', lead({ phone: '0911000099' }), undefined, same);
    expect([over.status, over.body.code]).toEqual([429, 'SHOP_SOURCE_BUSY']);
    expect(over.body.message).not.toMatch(/đã nhận/);
    await pool.query(`delete from online_leads where phone like '09110000%'`); // dọn để các bước sau đếm đúng
  });

  it('khách chưa gọi quá giờ → cảnh báo; nhận khách, gọi, hẹn, đổi thành khách; không mua phải ghi lý do', async () => {
    await pool.query(`update online_leads set created_at = now() - interval '5 hours'`);
    const list = await call('tvbhgia', 'GET', '/online-leads?status=new');
    expect(list.body).toHaveLength(4);
    expect((await pool.query(`select count(*)::int n from alerts where code = 'LEAD_NOT_CONTACTED' and resolved_at is null`)).rows[0].n).toBe(4);
    const id = list.body[0].id;
    expect((await call('tvbhgia', 'POST', `/online-leads/${id}/claim`)).body.assignedTo).toBeTruthy();
    // W23: quản lý nhận lại được khách người khác đang giữ; nhân viên thì không giành được.
    expect((await call('quanlygia', 'POST', `/online-leads/${id}/claim`)).status).toBe(201);
    expect((await call('tvbhgia', 'POST', `/online-leads/${id}/claim`)).body.code).toBe('LEAD_TAKEN');
    // Kiểm tra 13/12 (vòng 13, lỗi 1): khách quản lý đang giữ thì nhân viên khác không đổi trạng thái được.
    expect((await call('tvbhgia', 'POST', `/online-leads/${id}/status`, { status: 'lost', reason: 'thử đóng khách người khác' })).body.code).toBe('LEAD_TAKEN');
    expect((await call('quanlygia', 'POST', `/online-leads/${id}/status`, { status: 'appointment' })).body.code).toBe('LEAD_APPOINTMENT_TIME');
    const ap = await call('quanlygia', 'POST', `/online-leads/${id}/status`, { status: 'appointment', appointmentAt: new Date(Date.now() + 86_400_000).toISOString() });
    expect([ap.body.status, !!ap.body.contactedAt]).toEqual(['appointment', true]);
    expect((await pool.query(`select count(*)::int n from alerts where code = 'LEAD_NOT_CONTACTED' and resolved_at is null`)).rows[0].n).toBe(3);
    // QA 14/12 vòng 4 (lỗi 8): khách quản lý đang giữ thì nhân viên khác không đổi thành khách hàng được (như đổi trạng thái).
    expect((await call('tvbhgia', 'POST', `/online-leads/${id}/convert`)).body.code).toBe('LEAD_TAKEN');
    const c1 = await call('quanlygia', 'POST', `/online-leads/${id}/convert`);
    expect(c1.body.created).toBe(true);
    expect((await call('quanlygia', 'POST', `/online-leads/${id}/convert`)).body).toEqual({ customerId: c1.body.customerId, created: false });
    expect((await call('quanlygia', 'POST', `/online-leads/${id}/status`, { status: 'won' })).body.code).toBe('LEAD_SALE_REQUIRED');
    const other = list.body[1].id;
    expect((await call('tvbhgia', 'POST', `/online-leads/${other}/status`, { status: 'lost' })).body.code).toBe('LEAD_LOST_REASON');
    expect((await call('tvbhgia', 'POST', `/online-leads/${other}/status`, { status: 'lost', reason: 'khách mua chỗ khác' })).body.status).toBe('lost');
    expect((await call('tvbhgia', 'POST', `/online-leads/${other}/status`, { status: 'contacted' })).body.code).toBe('LEAD_CLOSED');
  });
});
