/** W40 — thử tải 100 lần: chuyển hàng sang chi nhánh khác thì giá trị tồn trong sổ tiền cũng sang chi nhánh nhận (khớp sổ kho), hủy thì về lại. */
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

describe.skipIf(!TEST_DB_URL)('W40: thử tải — giá trị tồn khi chuyển chi nhánh', () => {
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
    const u = await pool.query(`insert into users (username, full_name, password_hash, must_change_password) values ('quanly', 'quanly', $1, false) returning id`, [await hashPassword('matkhau-thu-tai')]);
    await pool.query(`insert into user_branch_roles select $1, $2, id from roles where code = 'manager'`, [u.rows[0].id, env.hb.branchId]);
    const company = (await pool.query(`select company_id from branches where id = $1`, [env.hb.branchId])).rows[0].company_id;
    await pool.query(`insert into items (company_id, kind, product_code, name, tracking, source, uom) values ($1, 'part', 'PT-TT-1', 'PT-TT-1', 'qty', 'manual', 'Cái')`, [company]);
    await new PostingEngine(env.db).post({
      id: randomUUID(),
      docType: 'OB',
      branchId: env.hb.branchId,
      createdBy: null,
      money: [
        { account: 'inventory', amount: new Decimal(1_000_000) },
        { account: 'opening_balance', amount: new Decimal(-1_000_000) },
      ],
      stock: [{ warehouseId: env.hb.mainWarehouseId, itemKind: 'part', productCode: 'PT-TT-1', qty: new Decimal(10), value: new Decimal(1_000_000) }],
    });
    const { AppModule } = await import('../../../app.module.js');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost') + '/api/v1';
    const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'quanly', password: 'matkhau-thu-tai' }) });
    token = ((await r.json()) as { token: string }).token;
  });
  afterAll(async () => {
    await app?.close();
    await pool?.end();
  });

  const both = async () =>
    (
      await pool.query(`select b.id, coalesce((select sum(amount) from money_ledger m where m.branch_id = b.id and m.account = 'inventory'), 0)::text so_tien,
        coalesce((select sum(value) from stock_ledger s where s.branch_id = b.id), 0)::text so_kho from branches b where b.id in ($1, $2) order by b.id`, [env.hb.branchId, env.kb.branchId])
    ).rows;

  it('chuyển 3 cái sang chi nhánh khác: sổ tiền theo hàng, đảo chứng từ thì về lại', async () => {
    const r = await fetch(`${base}/inventory/transfers`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'x-branch-id': env.hb.branchId, 'content-type': 'application/json', 'idempotency-key': randomUUID() },
      body: JSON.stringify({ fromWarehouseId: env.hb.mainWarehouseId, toBranchId: env.kb.branchId, lines: [{ productCode: 'PT-TT-1', qty: '3' }] }),
    });
    expect(r.status).toBe(201);
    const t = (await r.json()) as { id: string };
    for (const x of await both()) expect(x.so_tien).toBe(x.so_kho);
    const kb = (await both()).find((x) => x.id === env.kb.branchId)!;
    expect(kb.so_tien).toBe('300000');
    // đảo chứng từ xuất (bộ ghi sổ): giá trị về lại chi nhánh gửi
    const ship = (await pool.query(`select ship_doc_id from transfers order by created_at desc limit 1`, [])).rows[0].ship_doc_id;
    await new PostingEngine(env.db).cancel({ id: randomUUID(), docId: ship, reason: 'thử đảo', by: null });
    expect((await both()).find((x) => x.id === env.kb.branchId)!.so_tien).toBe('0');
    for (const x of await both()) expect(x.so_tien).toBe(x.so_kho);
  });
});
