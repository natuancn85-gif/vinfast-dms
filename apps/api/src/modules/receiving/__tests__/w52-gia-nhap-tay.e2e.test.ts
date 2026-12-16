/**
 * W52 (anh dặn 16/12/2026): "toàn bộ tính năng trong app đều tự nhập vào được, không up lên app mới chạy; việc up chỉ là đối chiếu
 * và báo lên để phát hiện điểm sai". Nhập xe: gõ giá nhập tay từng xe; xe nhận tạm gõ giá sau ở phiếu nhập; file DO về chỉ đối chiếu.
 */
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { freshDb, TEST_DB_URL } from '../../../test-kit/db.js';
import { PostingEngine } from '../../ledger/index.js';
import { hashPassword } from '../../platform/index.js';
import { doMatcher } from '../index.js';

const FIX = join(import.meta.dirname, '../../../../../../packages/dms/fixtures');
const V1 = 'RPXV6AAA000000001'; // có trên DO giả
const TAY = 'RPXV6AAA000000071'; // chưa có trên DMS, gõ giá tay
const TAM = 'RPXV6AAA000000072'; // chưa có trên DMS, chưa có giá (nhận tạm)
const CODE = 'EH9M_2026_BLK';

describe.skipIf(!TEST_DB_URL)('W52: nhập xe gõ giá tay, file DO chỉ đối chiếu', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let base: string;
  let env: Awaited<ReturnType<typeof freshDb>>;
  let whId = '';
  const tokens: Record<string, string> = {};

  beforeAll(async () => {
    env = await freshDb();
    pool = env.pool;
    process.env.DATABASE_URL = TEST_DB_URL;
    process.env.AUTH_SECRET = 's'.repeat(40);
    const h = await hashPassword('matkhau-gia-1');
    const u = await pool.query(`insert into users (username, full_name, password_hash, must_change_password) values ('thukhogia', 'Thủ kho giả', $1, false) returning id`, [h]);
    await pool.query(`insert into user_branch_roles select $1, $2, id from roles where code = 'warehouse'`, [u.rows[0].id, env.hb.branchId]);
    const o = await pool.query(`insert into users (username, full_name, password_hash, must_change_password) values ('chugia', 'Chủ giả', $1, false) returning id`, [h]);
    await pool.query(`insert into user_branch_roles select $1, $2, id from roles where code = 'owner'`, [o.rows[0].id, env.hb.branchId]);
    whId = env.hb.mainWarehouseId;
    const { AppModule } = await import('../../../app.module.js');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost') + '/api/v1';
    for (const n of ['thukhogia', 'chugia']) {
      const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: n, password: 'matkhau-gia-1' }) });
      tokens[n] = ((await r.json()) as { token: string }).token;
    }
    // File DO giả (để có mã xe và xe V1 trên DO).
    for (const s of ['delivery_orders', 'warehouse_scooters']) {
      const f = `${s}_N64703_GIA.xlsx`;
      const fd = new FormData();
      fd.append('file', new Blob([readFileSync(join(FIX, f))]), f);
      const r = await fetch(`${base}/dms-imports`, { method: 'POST', headers: { authorization: `Bearer ${tokens.chugia}`, 'x-branch-id': env.hb.branchId }, body: fd });
      expect(r.status).toBe(201);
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
    return { status: r.status, body: (await r.json()) as any };
  };
  const alerts = async (code: string) => (await pool.query(`select dms_ref from alerts where code = $1 and resolved_at is null order by dms_ref`, [code])).rows.map((r) => r.dms_ref);
  const resync = () => env.db.transaction((tx) => doMatcher(new PostingEngine(env.db))({ screen: 'delivery_orders', branchId: env.hb.branchId, batchId: randomUUID(), tx, now: new Date() }));
  const apVf = async () => (await pool.query(`select coalesce(sum(amount),0)::text s from money_ledger where account = 'ap_vf'`)).rows[0].s;
  const valueOf = async (vin: string) => (await pool.query(`select sum(value)::text v from stock_ledger where serial = $1`, [vin])).rows[0].v;
  const line = async (vin: string) => (await pool.query(`select id, stub, stub_resolved_at, unit_cost::text from receipt_lines where serial = $1`, [vin])).rows[0];

  it('xe chưa có trên DMS mà gõ giá: vào kho đúng giá, nợ VinFast, không "nhận tạm"', async () => {
    const r = await call('thukhogia', 'POST', '/receiving/vehicles', { warehouseId: whId, vehicles: [{ vin: TAY, productCode: CODE, unitCost: '28500000' }] }, randomUUID());
    expect(r.status).toBe(201);
    expect(await valueOf(TAY)).toBe('28500000');
    expect(await apVf()).toBe('-28500000');
    expect((await line(TAY)).stub).toBe(false);
    expect(await alerts('VEH_STUB_PENDING')).toEqual([]);
  });

  it('giá gõ sai dạng (dấu chấm, số lẻ) thì báo', async () => {
    const r = await call('thukhogia', 'POST', '/receiving/vehicles', { warehouseId: whId, vehicles: [{ vin: TAM, productCode: CODE, unitCost: '28.500.000' }] }, randomUUID());
    expect(r.status).toBe(400);
  });

  it('xe chưa có giá: nhận tạm → gõ giá ở phiếu nhập (không cần file DO) → hết nhận tạm; gõ lần hai thì báo', async () => {
    expect((await call('thukhogia', 'POST', '/receiving/vehicles', { warehouseId: whId, vehicles: [{ vin: TAM, productCode: CODE }] }, randomUUID())).status).toBe(201);
    expect(await alerts('VEH_STUB_PENDING')).toEqual([TAM]);
    const before = await apVf();
    const l = await line(TAM);
    const listed = (await call('chugia', 'GET', '/receiving/receipts')).body.flatMap((x: any) => x.lines).find((x: any) => x.serial === TAM);
    expect([listed.id, listed.stub]).toEqual([l.id, true]);
    expect((await call('thukhogia', 'POST', `/receiving/lines/${l.id}/cost`, { unitCost: '0' }, randomUUID())).status).toBe(400);
    const key = randomUUID();
    const ok = await call('thukhogia', 'POST', `/receiving/lines/${l.id}/cost`, { unitCost: '29000000' }, key);
    expect(ok.status).toBe(201);
    expect(ok.body.docNo).toMatch(/^GRV-/);
    expect((await call('thukhogia', 'POST', `/receiving/lines/${l.id}/cost`, { unitCost: '29000000' }, key)).body.duplicate).toBe(true);
    expect(await valueOf(TAM)).toBe('29000000');
    expect(await apVf()).toBe(String(Number(before) - 29000000));
    expect(await alerts('VEH_STUB_PENDING')).toEqual([]);
    expect((await call('chugia', 'GET', '/receiving/receipts')).body.flatMap((x: any) => x.lines).find((x: any) => x.serial === TAM).stub).toBe(false);
    expect((await call('thukhogia', 'POST', `/receiving/lines/${l.id}/cost`, { unitCost: '1' }, randomUUID())).body.code).toBe('VEH_COST_ALREADY_SET');
  });

  it('xe có trên DO mà gõ giá khác DO: ghi theo giá gõ, báo lệch để kiểm (PM không tự sửa giá)', async () => {
    const doPrice = (await pool.query(`select wholesale_price::text p from dms_delivery_order_lines where vin = $1`, [V1])).rows[0].p as string;
    const typed = String(Number(doPrice) + 500000);
    expect((await call('thukhogia', 'POST', '/receiving/vehicles', { warehouseId: whId, vehicles: [{ vin: V1, unitCost: typed }] }, randomUUID())).status).toBe(201);
    expect(await valueOf(V1)).toBe(typed);
    expect(await alerts('VEH_COST_DIFF')).toEqual([V1]);
  });

  it('file DO về sau có xe đã gõ giá tay: chỉ đối chiếu; khác giá thì báo, cùng giá thì không', async () => {
    await pool.query(
      `insert into dms_delivery_order_lines (branch_id, dms_do_no, line_key, category, product_code, qty_delivered, vin, wholesale_price, pgi_at)
       values ($1, '6000000071', '${CODE}|${TAY}|1', 'Xe máy điện', '${CODE}', 1, $2, 28000000, now()),
              ($1, '6000000072', '${CODE}|${TAM}|1', 'Xe máy điện', '${CODE}', 1, $3, 29000000, now())`,
      [env.hb.branchId, TAY, TAM],
    );
    const ap = await apVf();
    await resync();
    expect(await valueOf(TAY)).toBe('28500000');
    expect(await valueOf(TAM)).toBe('29000000');
    expect(await apVf()).toBe(ap);
    expect(await alerts('VEH_COST_DIFF')).toEqual([V1, TAY]);
  });
});
