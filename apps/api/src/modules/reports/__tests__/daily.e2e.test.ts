/** T17: máy chủ báo sống (không cần đăng nhập); báo cuối ngày để so với KiotViet. */
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Decimal, vnDay } from '@vin/shared';
import { freshDb, TEST_DB_URL } from '../../../test-kit/db.js';
import { PostingEngine } from '../../ledger/index.js';
import { hashPassword } from '../../platform/index.js';

describe.skipIf(!TEST_DB_URL)('T17: sức khỏe máy chủ, báo cuối ngày', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let base: string;
  let env: Awaited<ReturnType<typeof freshDb>>;
  let token = '';

  beforeAll(async () => {
    env = await freshDb();
    pool = env.pool;
    process.env.DATABASE_URL = TEST_DB_URL;
    process.env.AUTH_SECRET = 's'.repeat(40);
    const u = await pool.query(`insert into users (username, full_name, password_hash, must_change_password) values ('ketoangia', 'ketoangia', $1, false) returning id`, [await hashPassword('matkhau-gia-1')]);
    await pool.query(`insert into user_branch_roles select $1, $2, id from roles where code = 'accountant'`, [u.rows[0].id, env.hb.branchId]);
    const engine = new PostingEngine(env.db);
    const wh = env.hb.mainWarehouseId;
    await engine.post({ id: randomUUID(), docType: 'OB', branchId: env.hb.branchId, createdBy: null, money: [], stock: [{ warehouseId: wh, itemKind: 'part', productCode: 'PTGIA000001', qty: new Decimal(10), value: new Decimal(500_000) }] });
    await engine.post({
      id: randomUUID(),
      docType: 'BL',
      branchId: env.hb.branchId,
      createdBy: null,
      stock: [{ warehouseId: wh, itemKind: 'part', productCode: 'PTGIA000001', qty: new Decimal(-2), value: new Decimal(-100_000) }],
      money: [
        { account: 'cash', amount: new Decimal(220_000) },
        { account: 'revenue_retail', amount: new Decimal(-200_000) },
        { account: 'vat_output', amount: new Decimal(-20_000) },
        { account: 'cogs', amount: new Decimal(100_000) },
        { account: 'inventory', amount: new Decimal(-100_000) },
      ],
    });
    const { AppModule } = await import('../../../app.module.js');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost') + '/api/v1';
    const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'ketoangia', password: 'matkhau-gia-1' }) });
    token = ((await r.json()) as { token: string }).token;
  });
  afterAll(async () => {
    await app?.close();
    await pool?.end();
  });

  it('health không cần đăng nhập', async () => {
    const r = await fetch(`${base}/health`);
    expect([r.status, ((await r.json()) as any).ok]).toEqual([200, true]);
  });

  it('báo cuối ngày: chứng từ, doanh thu, giá vốn, tồn phụ tùng cuối ngày', async () => {
    const r = await fetch(`${base}/reports/daily?day=${vnDay(new Date())}`, { headers: { authorization: `Bearer ${token}`, 'x-branch-id': env.hb.branchId } });
    const b = (await r.json()) as any;
    expect(b.documents.map((d: any) => [d.docType, d.count])).toEqual([
      ['BL', 1],
      ['OB', 1],
    ]);
    expect([b.revenue.retail, b.revenue.vat, b.cogs, b.partsStockValueEndOfDay]).toEqual(['200000', '20000', '100000', '400000']);
    const old = (await (await fetch(`${base}/reports/daily?day=2020-01-01`, { headers: { authorization: `Bearer ${token}`, 'x-branch-id': env.hb.branchId } })).json()) as any;
    expect([old.documents, old.partsStockValueEndOfDay]).toEqual([[], '0']);
  });
});
