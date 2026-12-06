/** T03 qua HTTP thật: thả file phụ tùng DMS → danh mục + giá; đặt giá tay; thêm hàng ngoài; phân quyền. */
import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { freshDb, TEST_DB_URL } from '../../../test-kit/db.js';
import { hashPassword } from '../../platform/index.js';

const FIX = join(import.meta.dirname, '../../../../../../packages/dms/fixtures');

describe.skipIf(!TEST_DB_URL)('T03: danh mục hàng hóa, bảng giá', () => {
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
      ['chugia', 'owner'],
      ['banhanggia', 'sales'],
    ]) {
      const u = await pool.query(`insert into users (username, full_name, password_hash, must_change_password) values ($1, 'Người giả', $2, false) returning id`, [user, h]);
      for (const b of [env.hb.branchId, env.kb.branchId]) {
        await pool.query(`insert into user_branch_roles select $1, $2, id from roles where code = $3`, [u.rows[0].id, b, role]);
      }
    }
    const { AppModule } = await import('../../../app.module.js');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost') + '/api/v1';
    for (const u of ['chugia', 'banhanggia']) {
      const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: u, password: 'matkhau-gia-1' }) });
      tokens[u] = ((await r.json()) as { token: string }).token;
    }
  });
  afterAll(async () => {
    await app?.close();
    await pool?.end();
  });

  const call = (user: string, method: string, path: string, body?: unknown, branch = env.hb.branchId) =>
    fetch(`${base}${path}`, {
      method,
      headers: { authorization: `Bearer ${tokens[user]}`, 'x-branch-id': branch, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  const drop = async (screen: string) => {
    const f = `${screen}_N64703_GIA.xlsx`;
    const fd = new FormData();
    fd.append('file', new Blob([readFileSync(join(FIX, f))]), f);
    const r = await fetch(`${base}/dms-imports`, { method: 'POST', headers: { authorization: `Bearer ${tokens.chugia}`, 'x-branch-id': env.hb.branchId }, body: fd });
    expect(r.status).toBe(201);
    return r.json() as Promise<{ screen: string; errorRows: unknown[] }>;
  };
  const priceRows = async () => Number((await pool.query(`select count(*) n from item_prices`)).rows[0].n);
  type Item = { id: string; productCode: string; kind: string; retailPrice: string | null; tracking: string };

  it('thả file Quản lý tồn kho (hậu mãi) → tự có mã, tên, loại, giá bán lẻ', async () => {
    const s = await drop('as_parts_stock');
    expect(s.screen).toBe('as_parts_stock');
    expect(s.errorRows).toEqual([]);
    const items = (await (await call('banhanggia', 'GET', '/catalog/items?q=ptgia')).json()) as Item[];
    expect(items.map((i) => [i.productCode, i.kind, i.tracking, i.retailPrice])).toEqual([
      ['PTGIA000001', 'part', 'qty', '120000'],
      ['PTGIA000002', 'part', 'qty', '45000'],
      ['PTGIA000003', 'battery', 'serial', '3900000'],
    ]);
    expect((await pool.query(`select count(*)::int n from dms_parts_stock`)).rows[0].n).toBe(3);
  });

  it('giá đặt tay thắng giá DMS cũ; file Min/Max cùng giá không thêm dòng giá', async () => {
    const it1 = (await (await call('banhanggia', 'GET', '/catalog/items/lookup/ptgia000001')).json()) as Item;
    const r = await call('chugia', 'POST', `/catalog/items/${it1.id}/prices`, { price: '125000', note: 'làm tròn' });
    expect(r.status).toBe(201);
    const before = await priceRows();
    const s = await drop('report_minmax');
    expect(s.screen).toBe('report_minmax');
    expect(await priceRows()).toBe(before);
    const again = (await (await call('banhanggia', 'GET', '/catalog/items/lookup/PTGIA000001')).json()) as Item;
    expect(again.retailPrice).toBe('125000');
    const hist = (await (await call('banhanggia', 'GET', `/catalog/items/${it1.id}/prices`)).json()) as { price: string; source: string }[];
    expect(hist.map((h) => [h.price, h.source])).toEqual([
      ['125000', 'manual'],
      ['120000', 'dms'],
    ]);
  });

  it('giá riêng chi nhánh chỉ chi nhánh đó thấy', async () => {
    const it2 = (await (await call('banhanggia', 'GET', '/catalog/items/lookup/PTGIA000002')).json()) as Item;
    expect((await call('chugia', 'POST', `/catalog/items/${it2.id}/prices`, { price: '50000', branchOnly: true }, env.kb.branchId)).status).toBe(201);
    const kb = (await (await call('banhanggia', 'GET', '/catalog/items/lookup/PTGIA000002', undefined, env.kb.branchId)).json()) as Item;
    const hb = (await (await call('banhanggia', 'GET', '/catalog/items/lookup/PTGIA000002')).json()) as Item;
    expect([kb.retailPrice, hb.retailPrice]).toEqual(['50000', '45000']);
  });

  it('thêm hàng ngoài, quét mã vạch; trùng mã, lùi ngày, thiếu quyền bị chặn', async () => {
    const body = { kind: 'external', productCode: 'NGOAI-MU-01', name: 'Mũ bảo hiểm giả', uom: 'Cái', barcodes: ['8930000000017'], vatRate: 10 };
    const r = await call('chugia', 'POST', '/catalog/items', body);
    expect(r.status).toBe(201);
    const created = (await r.json()) as { id: string };
    expect((await call('chugia', 'POST', `/catalog/items/${created.id}/prices`, { price: '150000' })).status).toBe(201);
    const scan = (await (await call('banhanggia', 'GET', '/catalog/items/lookup/8930000000017')).json()) as Item;
    expect([scan.productCode, scan.retailPrice]).toEqual(['NGOAI-MU-01', '150000']);

    const dup = await call('chugia', 'POST', '/catalog/items', { ...body, productCode: 'ngoai-mu-01', barcodes: [] });
    expect([dup.status, ((await dup.json()) as { code: string }).code]).toEqual([409, 'ITEM_CODE_TAKEN']);
    const bc = await call('chugia', 'POST', '/catalog/items', { ...body, productCode: 'NGOAI-MU-02' });
    expect(((await bc.json()) as { code: string }).code).toBe('ITEM_BARCODE_TAKEN');
    const back = await call('chugia', 'POST', `/catalog/items/${created.id}/prices`, { price: '1', effectiveFrom: '2026-01-01T00:00:00+07:00' });
    expect(((await back.json()) as { code: string }).code).toBe('PRICE_BACKDATED');
    const bad = await call('chugia', 'POST', `/catalog/items/${created.id}/prices`, { price: '1.5' });
    expect(await bad.json()).toEqual({ code: 'VALIDATION_FAILED', message: 'Giá là số đồng, không dấu chấm, không số lẻ' });
    expect((await call('banhanggia', 'POST', '/catalog/items', { ...body, productCode: 'X1', barcodes: [] })).status).toBe(403);
    expect((await call('banhanggia', 'POST', `/catalog/items/${created.id}/prices`, { price: '1' })).status).toBe(403);

    const off = await call('chugia', 'PATCH', `/catalog/items/${created.id}`, { active: false });
    expect(off.status).toBe(200);
    const list = (await (await call('banhanggia', 'GET', '/catalog/items?kind=external')).json()) as Item[];
    expect(list).toEqual([]);
    const audits = (await pool.query(`select action from audit_log where entity = 'items' order by at`)).rows.map((x) => x.action);
    expect(audits).toEqual(['set_price', 'set_price', 'create', 'set_price', 'update']);
  });

  it('đơn giao hàng sáng → xe vào danh mục, giá bán buôn VinFast', async () => {
    await drop('delivery_orders');
    const xe = (await (await call('banhanggia', 'GET', '/catalog/items?kind=vehicle')).json()) as Item[];
    expect(xe.map((i) => [i.productCode, i.tracking, i.retailPrice])).toEqual([['EH9M_2026_BLK', 'serial', null]]);
    const w = (await pool.query(`select price from item_prices where kind = 'wholesale'`)).rows;
    expect(w).toEqual([{ price: '28500000' }]);
  });
});
