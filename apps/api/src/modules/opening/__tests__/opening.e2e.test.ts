/** T07 qua HTTP thật: file KiotViet giả (hàng hóa, khách hàng) xem trước → ghi; xe từ file Kho XMĐ; tiền đầu kỳ; ngày bắt đầu dùng. */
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

const FIX = join(import.meta.dirname, '../../../../../../packages/dms/fixtures');

async function xlsx(rows: unknown[][]) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('KiotViet');
  for (const r of rows) ws.addRow(r);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

describe.skipIf(!TEST_DB_URL)('T07: dữ liệu đầu kỳ', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let base: string;
  let env: Awaited<ReturnType<typeof freshDb>>;
  let token = '';
  let wh = '';

  beforeAll(async () => {
    env = await freshDb();
    pool = env.pool;
    process.env.DATABASE_URL = TEST_DB_URL;
    process.env.AUTH_SECRET = 's'.repeat(40);
    const u = await pool.query(`insert into users (username, full_name, password_hash, must_change_password) values ('chugia', 'chugia', $1, false) returning id`, [await hashPassword('matkhau-gia-1')]);
    await pool.query(`insert into user_branch_roles select $1, $2, id from roles where code = 'owner'`, [u.rows[0].id, env.hb.branchId]);
    wh = (await pool.query(`select id from warehouses where branch_id = $1 and kind = 'main'`, [env.hb.branchId])).rows[0].id;
    const { AppModule } = await import('../../../app.module.js');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost') + '/api/v1';
    const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'chugia', password: 'matkhau-gia-1' }) });
    token = ((await r.json()) as { token: string }).token;
  });
  afterAll(async () => {
    await app?.close();
    await pool?.end();
  });

  const call = async (method: string, path: string, body?: unknown, key?: string) => {
    const r = await fetch(`${base}${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, 'x-branch-id': env.hb.branchId, ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(key ? { 'idempotency-key': key } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, body: (await r.json().catch(() => null)) as any };
  };
  const upload = async (path: string, buf: Buffer, name: string) => {
    const fd = new FormData();
    fd.append('file', new Blob([buf]), name);
    const r = await fetch(`${base}${path}`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'x-branch-id': env.hb.branchId }, body: fd });
    return { status: r.status, body: (await r.json()) as any };
  };
  const acct = async (a: string) => (await pool.query(`select coalesce(sum(amount),0)::text s from money_ledger where account = $1`, [a])).rows[0].s;

  it('phụ tùng KiotViet: báo dòng lỗi, sửa file rồi ghi; tạo mã mới, giá bán, tồn theo giá vốn; không ghi 2 lần', async () => {
    const head = ['Danh sách hàng hóa'];
    const cols = ['Mã hàng', 'Tên hàng', 'Nhóm hàng(3 Cấp)', 'Giá bán', 'Giá vốn', 'Tồn kho', 'Cột lạ'];
    const bad = await xlsx([head, cols, ['ptgia-01', 'Phụ tùng giả 1', 'Phụ tùng', 120000, 80000, 5, 'x'], ['PTGIA-02', 'Mũ giả', 'Hàng ngoài', '150.000', '100.000', -1, '']]);
    const p1 = await upload(`/opening/parts?warehouseId=${wh}`, bad, 'HangHoa_gia.xlsx');
    expect([p1.status, p1.body.errors.length, p1.body.summary.unknownColumns]).toEqual([201, 1, ['Cột lạ']]);
    expect((await call('POST', `/opening/${p1.body.id}/post`, undefined, randomUUID())).body.code).toBe('OPENING_HAS_ERRORS');
    const good = await xlsx([head, cols, ['ptgia-01', 'Phụ tùng giả 1', 'Phụ tùng', 120000, 80000, 5, 'x'], ['PTGIA-02', 'Mũ giả', 'Hàng ngoài', '150.000', '100.000', 2, ''], ['PTGIA-03', 'Hết hàng', 'Phụ kiện', 0, 0, 0, '']]);
    const p2 = await upload(`/opening/parts?warehouseId=${wh}`, good, 'HangHoa_gia.xlsx');
    expect(p2.body.summary).toMatchObject({ lines: 3, withStock: 2, value: '600000', newItems: 3 });
    const key = randomUUID();
    const r = await call('POST', `/opening/${p2.body.id}/post`, undefined, key);
    expect([r.status, r.body.docNo.slice(0, 3), r.body.created]).toEqual([201, 'OB-', 3]);
    expect((await call('POST', `/opening/${p2.body.id}/post`, undefined, key)).body.duplicate).toBe(true);
    expect([await acct('inventory'), await acct('opening_balance')]).toEqual(['600000', '-600000']);
    const it = (await pool.query(`select product_code, kind::text from items order by 1`)).rows;
    expect(it).toEqual([
      { product_code: 'PTGIA-01', kind: 'part' },
      { product_code: 'PTGIA-02', kind: 'external' },
      { product_code: 'PTGIA-03', kind: 'accessory' },
    ]);
    const p3 = await upload(`/opening/parts?warehouseId=${wh}`, good, 'HangHoa_gia.xlsx');
    expect((await call('POST', `/opening/${p3.body.id}/post`, undefined, randomUUID())).body.code).toBe('OPENING_ALREADY_POSTED');
    expect((await upload(`/opening/parts?warehouseId=${wh}`, await xlsx([['Tên hàng', 'Giá vốn']]), 'x.xlsx')).body.code).toBe('OPENING_COLUMNS_MISSING');
    expect((await upload(`/opening/parts?warehouseId=${wh}`, await xlsx([['Một', 'Hai']]), 'x.xlsx')).body.code).toBe('OPENING_FILE_INVALID');
  });

  it('khách hàng KiotViet: SĐT chuẩn hóa, nợ đầu kỳ, khách trả trước', async () => {
    const f = await xlsx([
      ['Mã khách hàng', 'Tên khách hàng', 'Điện thoại', 'Địa chỉ', 'Nợ cần thu hiện tại'],
      ['KH01', 'Khách Giả Một', '+84 900 000 011', 'Thôn Giả', 250000],
      ['KH02', 'Khách Giả Hai', '0900000012', '', -50000],
      ['KH03', 'Khách Giả Ba', '024 3333', '', 0],
    ]);
    const p = await upload('/opening/customers', f, 'KhachHang_gia.xlsx');
    expect(p.body.summary).toMatchObject({ customers: 3, debtTotal: '200000', withDebt: 1 });
    const r = await call('POST', `/opening/${p.body.id}/post`, undefined, randomUUID());
    expect(r.body.created).toBe(3);
    expect([await acct('ar_customer'), await acct('customer_deposit')]).toEqual(['250000', '-50000']); // Có = đại lý đang giữ tiền khách
    const phones = (await pool.query(`select phone from customers order by phone nulls first`)).rows.map((x) => x.phone);
    expect(phones).toEqual([null, '0900000011', '0900000012']);
  });

  it('xe: lấy từ file Kho Xe máy điện DMS, giá vốn theo DO hoặc gõ tay', async () => {
    expect((await call('POST', '/opening/vehicles', { warehouseId: wh })).body.code).toBe('OPENING_NO_DMS_STOCK');
    const fd = new FormData();
    fd.append('file', new Blob([readFileSync(join(FIX, 'warehouse_scooters_N64703_GIA.xlsx'))]), 'warehouse_scooters_N64703_GIA.xlsx');
    expect((await fetch(`${base}/dms-imports`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'x-branch-id': env.hb.branchId }, body: fd })).status).toBe(201);
    const vins = (await pool.query(`select vin from dms_warehouse_scooters order by vin`)).rows.map((r) => r.vin as string);
    const p1 = await call('POST', '/opening/vehicles', { warehouseId: wh });
    expect(p1.body.errors.length).toBe(vins.length);
    // W23: giá vốn gõ thiếu số (25.000.00 → 25.000đ) bị báo, không nhận.
    const low = await call('POST', '/opening/vehicles', { warehouseId: wh, costs: vins.map((vin) => ({ vin, cost: '25000' })) });
    expect(low.body.errors.length).toBe(vins.length);
    expect(low.body.errors[0].message).toContain('quá thấp');
    const p2 = await call('POST', '/opening/vehicles', { warehouseId: wh, costs: vins.map((vin) => ({ vin, cost: '25000000' })) });
    expect(p2.body.summary.vehicles).toBe(vins.length);
    await call('POST', `/opening/${p2.body.id}/post`, undefined, randomUUID());
    const st = (await call('GET', '/opening')).body;
    expect([st.parts, st.customers, st.cash, st.vehiclesMissing]).toEqual([true, true, false, 0]);
  });

  it('tiền đầu kỳ; ngày bắt đầu dùng PM; hủy chứng từ đầu kỳ thì nhập lại được', async () => {
    const p = await call('POST', '/opening/cash', { cash: '3000000', bank: '0' });
    const key = randomUUID();
    await call('POST', `/opening/${p.body.id}/post`, undefined, key);
    expect(await acct('cash')).toBe('3000000');
    const live = await call('POST', '/opening/go-live', { date: '2026-12-15' });
    expect(new Date(live.body.dmsAlertsFrom).toISOString()).toBe('2026-12-14T17:00:00.000Z');
    expect((await call('POST', `/opening/${p.body.id}/cancel`, { reason: 'x' }, randomUUID())).body.code).toBe('VALIDATION_FAILED');
    const ck = randomUUID();
    const c = await call('POST', `/opening/${p.body.id}/cancel`, { reason: 'gõ sai số' }, ck);
    expect([c.status, c.body.duplicate]).toEqual([201, false]);
    expect((await call('POST', `/opening/${p.body.id}/cancel`, { reason: 'gõ sai số' }, ck)).body.duplicate).toBe(true);
    expect(await acct('cash')).toBe('0');
    const st = (await call('GET', '/opening')).body;
    expect([st.cash, st.imports.find((i: { id: string }) => i.id === p.body.id).cancelled]).toEqual([false, true]);
    expect((await call('POST', `/opening/${p.body.id}/cancel`, { reason: 'lần nữa' }, randomUUID())).body.code).toBe('DOC_ALREADY_CANCELLED');
    const again = await call('POST', '/opening/cash', { cash: '2500000', bank: '1000000' });
    expect((await call('POST', `/opening/${again.body.id}/post`, undefined, randomUUID())).status).toBe(201);
    expect([await acct('cash'), await acct('bank')]).toEqual(['2500000', '1000000']);
  });

  it('W23: hủy đầu kỳ phụ tùng rồi nhập lại với giá bán mới → giá bán mới được dùng', async () => {
    const head = ['Danh sách hàng hóa'];
    const cols = ['Mã hàng', 'Tên hàng', 'Nhóm hàng(3 Cấp)', 'Giá bán', 'Giá vốn', 'Tồn kho'];
    const priceOf = async () => (await pool.query(`select p.price from item_prices p join items i on i.id = p.item_id where i.product_code = 'PTGIA-01' and p.kind = 'retail' order by p.effective_from desc, p.created_at desc limit 1`)).rows[0]?.price;
    expect(await priceOf()).toBe('120000');
    const posted = (await call('GET', '/opening')).body.imports.find((i: { kind: string; cancelled: boolean; docId?: string; posted?: boolean }) => i.kind === 'parts' && !i.cancelled && (i.docId || i.posted));
    expect((await call('POST', `/opening/${posted.id}/cancel`, { reason: 'sai giá bán' }, randomUUID())).status).toBe(201);
    const b = await upload(`/opening/parts?warehouseId=${wh}`, await xlsx([head, cols, ['PTGIA-01', 'Phụ tùng giả 1', 'Phụ tùng', 95000, 80000, 5]]), 'HangHoa_lai.xlsx');
    expect((await call('POST', `/opening/${b.body.id}/post`, undefined, randomUUID())).status).toBe(201);
    expect(await priceOf()).toBe('95000');
  });

  it('kiểm tra 13/12 (vòng 5, lỗi 1): hủy đầu kỳ khách rồi nhập lại → nợ được ghi lại, không bị bỏ qua', async () => {
    const before = [await acct('ar_customer'), await acct('customer_deposit')];
    const posted = (await call('GET', '/opening')).body.imports.find((i: { kind: string; cancelled: boolean; docId?: string; posted?: boolean }) => i.kind === 'customers' && !i.cancelled && (i.docId || i.posted));
    expect((await call('POST', `/opening/${posted.id}/cancel`, { reason: 'file khách sai' }, randomUUID())).status).toBe(201);
    expect([await acct('ar_customer'), await acct('customer_deposit')]).toEqual(['0', '0']);
    const f = await xlsx([
      ['Mã khách hàng', 'Tên khách hàng', 'Điện thoại', 'Địa chỉ', 'Nợ cần thu hiện tại'],
      ['KH01', 'Khách Giả Một', '0900000011', 'Thôn Giả', 250000],
      ['KH02', 'Khách Giả Hai', '0900000012', '', -50000],
    ]);
    const p = await upload('/opening/customers', f, 'KhachHang_gia_lai.xlsx');
    const r = await call('POST', `/opening/${p.body.id}/post`, undefined, randomUUID());
    expect(r.status).toBe(201);
    expect([await acct('ar_customer'), await acct('customer_deposit')]).toEqual(before);
  });
});
