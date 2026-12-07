/** T06 qua HTTP thật: gợi ý đặt, phiếu đặt, file đặt cho DMS, tự ghép PO khi file POSO về, cảnh báo. */
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import ExcelJS from 'exceljs';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { freshDb, TEST_DB_URL } from '../../../test-kit/db.js';
import { hashPassword } from '../../platform/index.js';
import { syncPurchasing } from '../index.js';

const FIX = join(import.meta.dirname, '../../../../../../packages/dms/fixtures');
const PO = 'N64703PO26120101';

describe.skipIf(!TEST_DB_URL)('T06: đặt hàng', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let base: string;
  let env: Awaited<ReturnType<typeof freshDb>>;
  let token = '';
  let mainWh = '';

  beforeAll(async () => {
    env = await freshDb();
    pool = env.pool;
    process.env.DATABASE_URL = TEST_DB_URL;
    process.env.AUTH_SECRET = 's'.repeat(40);
    const u = await pool.query(`insert into users (username, full_name, password_hash, must_change_password) values ('thukhogia', 'Thủ kho giả', $1, false) returning id`, [await hashPassword('matkhau-gia-1')]);
    await pool.query(`insert into user_branch_roles select $1, $2, id from roles where code = 'owner'`, [u.rows[0].id, env.hb.branchId]);
    mainWh = (await pool.query(`select id from warehouses where branch_id = $1 and kind = 'main'`, [env.hb.branchId])).rows[0].id;
    const { AppModule } = await import('../../../app.module.js');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost') + '/api/v1';
    token = ((await (await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'thukhogia', password: 'matkhau-gia-1' }) })).json()) as { token: string }).token;
    for (const s of ['as_parts_stock', 'report_minmax', 'delivery_orders']) await drop(s);
  });
  afterAll(async () => {
    await app?.close();
    await pool?.end();
  });

  const drop = async (screen: string) => {
    const f = `${screen}_N64703_GIA.xlsx`;
    const fd = new FormData();
    fd.append('file', new Blob([readFileSync(join(FIX, f))]), f);
    const r = await fetch(`${base}/dms-imports`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'x-branch-id': env.hb.branchId }, body: fd });
    expect(r.status).toBe(201);
  };
  const call = async (method: string, path: string, body?: unknown, key?: string) => {
    const r = await fetch(`${base}${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, 'x-branch-id': env.hb.branchId, ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(key ? { 'idempotency-key': key } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const ct = r.headers.get('content-type') ?? '';
    return { status: r.status, body: ct.includes('json') ? ((await r.json()) as any) : Buffer.from(await r.arrayBuffer()) };
  };
  const alerts = async (code: string) => (await pool.query(`select coalesce(dms_ref, ref_id::text) r from alerts where code = $1 and resolved_at is null order by 1`, [code])).rows.map((x) => x.r);

  it('Gợi ý đặt: số DMS làm mặc định, số PM từ tồn thật để so', async () => {
    // Tồn thật: 5 cái mã 1 (DMS Min/Max: cần đặt 0, 6, 4).
    expect((await call('POST', '/receiving/manual', { warehouseId: mainWh, supplier: 'Tồn đầu giả', lines: [{ productCode: 'PTGIA000001', qty: '5', unitCost: '1000' }] }, randomUUID())).status).toBe(201);
    const s = (await call('GET', '/purchasing/suggestions')).body;
    expect(s.map((x: any) => [x.productCode, x.dmsSuggested, x.pmSuggested, x.qty, x.differs])).toEqual([
      ['PTGIA000003', 4, 6, 4, true],
      ['PTGIA000002', 6, 6, 6, false],
    ]);
  });

  it('lập phiếu: Khẩn phải có Số LSC; xe không đặt qua file', async () => {
    const lines = [{ productCode: 'PTGIA000001', qty: 6 }];
    expect((await call('POST', '/purchasing/orders', { orderType: 'urgent', lines }, randomUUID())).body).toEqual({ code: 'VALIDATION_FAILED', message: 'Đơn Khẩn phải ghi Số LSC tham chiếu' });
    expect((await call('POST', '/purchasing/orders', { lines: [{ productCode: 'EH9M_2026_BLK', qty: 1 }] }, randomUUID())).body.code).toBe('PURCHASE_VEHICLE');
  });

  it('Tạo file đặt đúng mẫu Nhập dữ liệu Excel; file POSO về → tự ghép PO, báo xác nhận thiếu', async () => {
    const id = randomUUID();
    const c = await call('POST', '/purchasing/orders', { desiredDate: '2026-12-10', lines: [{ productCode: 'PTGIA000001', qty: 6 }, { productCode: 'PTGIA000002', qty: 4, suggestedQty: 6 }, { productCode: 'PTGIA000003', qty: 2 }] }, id);
    expect(c.status).toBe(201);
    const f = await call('POST', `/purchasing/orders/${id}/file`);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(f.body as Buffer);
    const rows = (wb.worksheets[0]!.getSheetValues() as unknown[][]).filter(Boolean).map((r) => r.slice(1));
    expect(rows).toEqual([
      ['Mã sản phẩm', 'Số lượng'],
      ['PTGIA000001', 6],
      ['PTGIA000002', 4],
      ['PTGIA000003', 2],
    ]);
    // File POSO giả tạo PO lúc 06/12/2026 08:00: đặt lúc ra file trước đó một chút.
    await pool.query(`update purchase_orders set exported_at = '2026-12-06T07:30:00+07:00' where id = $1`, [id]);
    await drop('poso');
    const o = (await call('GET', '/purchasing/orders')).body.find((x: any) => x.id === id);
    expect([o.status, o.dmsPoNo]).toEqual(['matched', PO]);
    expect(o.tracking.map((l: any) => [l.productCode, l.ordered, l.confirmed])).toEqual([
      ['PTGIA000001', 6, 6],
      ['PTGIA000002', 4, 3],
      ['PTGIA000003', 2, 2],
    ]);
    expect(await alerts('PO_SHORT_CONFIRMED')).toEqual([PO]);
  });

  it('ra file 2 ngày chưa thấy PO trên DMS → nhắc; hủy phiếu → hết nhắc', async () => {
    const id = randomUUID();
    await call('POST', '/purchasing/orders', { lines: [{ productCode: 'PTGIA000003', qty: 9 }] }, id);
    await call('POST', `/purchasing/orders/${id}/file`);
    await pool.query(`update purchase_orders set exported_at = now() - interval '3 days' where id = $1`, [id]);
    await env.db.transaction((tx) => syncPurchasing(tx, env.hb.branchId, new Date()));
    expect(await alerts('PR_NO_PO')).toEqual([id]);
    expect((await call('POST', `/purchasing/orders/${id}/cancel`, { reason: 'đặt nhầm' })).status).toBe(201);
    expect(await alerts('PR_NO_PO')).toEqual([]);
  });

  it('Gợi ý đặt xe: tồn, đang về (DO chưa nhận)', async () => {
    const v = (await call('GET', '/purchasing/vehicle-suggestions')).body;
    expect(v).toEqual([{ productCode: 'EH9M_2026_BLK', sold4w: 0, sold8w: 0, inStock: 0, incoming: 3 }]);
  });
});
