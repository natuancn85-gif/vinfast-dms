/** Kiểm tra QA 14/12/2026 vòng 4: kiểm kho mù, nhận hàng chuyển kho, mở phiên kiểm kê, khách web — dữ liệu giả. */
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

describe.skipIf(!TEST_DB_URL)('QA 14/12 vòng 4: kiểm kho mù, nhận chuyển kho, phiên kiểm kê, khách web', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let base: string;
  let env: Awaited<ReturnType<typeof freshDb>>;
  const tokens: Record<string, string> = {};
  const ids: Record<string, string> = {};
  let wh = '';
  const V = ['RPXQA4AAA00000001', 'RPXQA4AAA00000002', 'RPXQA4AAA00000003'];

  beforeAll(async () => {
    env = await freshDb();
    pool = env.pool;
    process.env.DATABASE_URL = TEST_DB_URL;
    process.env.AUTH_SECRET = 's'.repeat(40);
    const h = await hashPassword('matkhau-gia-1');
    await pool.query(`insert into roles (code, name, permissions) values ('kiem_mu', 'Kiểm mù giả', '{count.view,count.create,count.complete}'), ('ban_web', 'Bán web giả', '{lead.view,lead.update,customer.create}')`);
    for (const [user, role, branches] of [
      ['chu4', 'owner', [env.hb.branchId, env.kb.branchId]],
      ['kiemmu', 'kiem_mu', [env.hb.branchId]],
      ['banweb1', 'ban_web', [env.hb.branchId]],
      ['banweb2', 'ban_web', [env.hb.branchId]],
    ] as const) {
      const u = await pool.query(`insert into users (username, full_name, password_hash, must_change_password) values ($1, $1, $2, false) returning id`, [user, h]);
      ids[user] = u.rows[0].id;
      for (const b of branches) await pool.query(`insert into user_branch_roles select $1, $2, id from roles where code = $3`, [u.rows[0].id, b, role]);
    }
    wh = (await pool.query(`select id from warehouses where branch_id = $1 and kind = 'main'`, [env.hb.branchId])).rows[0].id;
    const company = (await pool.query(`select company_id from branches where id = $1`, [env.hb.branchId])).rows[0].company_id;
    await pool.query(`insert into items (company_id, kind, product_code, name, tracking, source) values ($1, 'part', 'PT-Q4', 'PT-Q4', 'qty', 'manual'), ($1, 'vehicle', 'XE-Q4', 'XE-Q4', 'serial', 'manual')`, [company]);
    await new PostingEngine(env.db).post({
      id: randomUUID(),
      docType: 'OB',
      branchId: env.hb.branchId,
      createdBy: null,
      money: [],
      stock: [
        { warehouseId: wh, itemKind: 'part', productCode: 'PT-Q4', qty: new Decimal(20), value: new Decimal(2_000_000) },
        ...V.map((s) => ({ warehouseId: wh, itemKind: 'vehicle' as const, productCode: 'XE-Q4', serial: s, qty: new Decimal(1), value: new Decimal(20_000_000) })),
      ],
    });
    const { AppModule } = await import('../../../app.module.js');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost') + '/api/v1';
    for (const n of Object.keys(ids)) {
      const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: n, password: 'matkhau-gia-1' }) });
      tokens[n] = ((await r.json()) as { token: string }).token;
    }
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

  it('lỗi 1: kiểm mù quét số khung — chỉ thấy xe mình đã quét, không thấy danh sách xe trên sổ', async () => {
    const c = await call('kiemmu', 'POST', '/inventory/counts', { warehouseId: wh, kind: 'vehicle_scan' }, randomUUID());
    expect(c.status).toBe(201);
    const rec = await call('kiemmu', 'PUT', `/inventory/counts/${c.body.id}/entries`, { serials: [V[0]] });
    expect(rec.body.map((l: any) => l.serial)).toEqual([V[0]]);
    const d = await call('kiemmu', 'GET', `/inventory/counts/${c.body.id}`);
    expect([d.body.blind, d.body.lines.map((l: any) => l.serial)]).toEqual([true, [V[0]]]);
    // Chủ đại lý vẫn thấy đủ.
    const full = await call('chu4', 'GET', `/inventory/counts/${c.body.id}`);
    expect(full.body.lines.length).toBe(3);
    await call('chu4', 'POST', `/inventory/counts/${c.body.id}/decision`, { approve: false, note: 'thử' });
    await pool.query(`update stock_counts set status = 'rejected' where id = $1`, [c.body.id]);
  });

  it('lỗi 3: mở phiên kiểm kê — bấm lại cùng khóa mà đổi loại / kho → 409', async () => {
    const k = randomUUID();
    const a = await call('chu4', 'POST', '/inventory/counts', { warehouseId: wh, kind: 'cycle' }, k);
    expect(a.status).toBe(201);
    const b = await call('chu4', 'POST', '/inventory/counts', { warehouseId: wh, kind: 'vehicle_scan' }, k);
    expect([b.status, b.body.code]).toEqual([409, 'IDEMPOTENCY_CONFLICT']);
    expect((await call('chu4', 'POST', '/inventory/counts', { warehouseId: wh, kind: 'cycle' }, k)).body.id).toBe(a.body.id);
    await pool.query(`update stock_counts set status = 'rejected' where id = $1`, [a.body.id]);
  });

  it('lỗi 2, 6: chuyển kho — Hoàn thành phiếu tạm / nhận hàng bấm lại cùng khóa mà đã sửa → 409', async () => {
    const lines = [{ serial: V[1] }, { serial: V[2] }, { productCode: 'PT-Q4', qty: '5' }];
    const d = await call('chu4', 'POST', '/inventory/transfers', { fromWarehouseId: wh, toWarehouseId: env.kb.mainWarehouseId, lines, draft: true }, randomUUID());
    expect(d.status).toBe(201);
    const k = randomUUID();
    const body = { fromWarehouseId: wh, toWarehouseId: env.kb.mainWarehouseId, lines };
    expect((await call('chu4', 'POST', `/inventory/transfers/${d.body.transfer.id}/complete`, body, k)).status).toBe(201);
    const changed = await call('chu4', 'POST', `/inventory/transfers/${d.body.transfer.id}/complete`, { ...body, lines: lines.slice(0, 2) }, k);
    expect([changed.status, changed.body.code]).toEqual([409, 'IDEMPOTENCY_CONFLICT']);
    // Nhận: lần đầu nhận thiếu 1 xe (máy chủ ghi, mất mạng), quét thêm rồi gửi lại cùng khóa → 409, không báo "đã nhận đủ".
    const rk = randomUUID();
    const r1 = await call('chu4', 'POST', `/inventory/transfers/${d.body.transfer.id}/receive`, { serials: [V[1]], parts: { 'PT-Q4': '5' }, partial: { reason: 'xe thứ hai về sau' } }, rk, env.kb.branchId);
    expect(r1.status).toBe(201);
    const r2 = await call('chu4', 'POST', `/inventory/transfers/${d.body.transfer.id}/receive`, { serials: [V[1], V[2]], parts: { 'PT-Q4': '5' } }, rk, env.kb.branchId);
    expect([r2.status, r2.body.code]).toEqual([409, 'IDEMPOTENCY_CONFLICT']);
    const same = await call('chu4', 'POST', `/inventory/transfers/${d.body.transfer.id}/receive`, { serials: [V[1]], parts: { 'PT-Q4': '5' }, partial: { reason: 'xe thứ hai về sau' } }, rk, env.kb.branchId);
    expect(same.body.duplicate).toBe(true);
    // Phần còn lại nhận tiếp bằng khóa mới.
    expect((await call('chu4', 'POST', `/inventory/transfers/${d.body.transfer.id}/receive`, { serials: [V[2]] }, randomUUID(), env.kb.branchId)).status).toBe(201);
  });

  it('lỗi 8: khách web đã có người nhận — người khác không tự đổi thành khách hàng', async () => {
    const b = await fetch(`${base}/shop/leads`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ branchId: env.hb.branchId, kind: 'consult', name: 'Khách Web Giả', phone: '0904000001', consent: true }) });
    expect(b.status).toBe(201);
    const lead = (await call('banweb1', 'GET', '/online-leads')).body[0];
    expect((await call('banweb1', 'POST', `/online-leads/${lead.id}/claim`)).status).toBe(201);
    const other = await call('banweb2', 'POST', `/online-leads/${lead.id}/convert`);
    expect([other.status, other.body.code]).toEqual([403, 'LEAD_TAKEN']);
    expect((await call('banweb1', 'POST', `/online-leads/${lead.id}/convert`)).body.created).toBe(true);
  });
});
