/** W25: khách chỉ cần tên + SĐT (thêm ô tùy chọn), chọn xe theo dòng xe + màu + số khung trong kho, giá = giá gốc − chương trình VinFast − cửa hàng giảm. */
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

describe.skipIf(!TEST_DB_URL)('W25: bán xe theo dòng xe, màu, chương trình VinFast', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let base: string;
  let env: Awaited<ReturnType<typeof freshDb>>;
  const tokens: Record<string, string> = {};
  let wh = '';
  let showroom = '';
  let cust = '';
  let companyId = '';
  const VIN = 'RPXW25AAA00000001';
  const VIN2 = 'RPXW25AAA00000002';

  beforeAll(async () => {
    env = await freshDb();
    pool = env.pool;
    process.env.DATABASE_URL = TEST_DB_URL;
    process.env.AUTH_SECRET = 's'.repeat(40);
    const h = await hashPassword('matkhau-gia-1');
    for (const [user, role] of [
      ['banhang', 'sales'],
      ['quanly', 'manager'],
    ] as const) {
      const u = await pool.query(`insert into users (username, full_name, password_hash, must_change_password) values ($1, $1, $2, false) returning id`, [user, h]);
      await pool.query(`insert into user_branch_roles select $1, $2, id from roles where code = $3`, [u.rows[0].id, env.hb.branchId, role]);
    }
    wh = (await pool.query(`select id from warehouses where branch_id = $1 and kind = 'main'`, [env.hb.branchId])).rows[0].id;
    showroom = (await pool.query(`select id from warehouses where branch_id = $1 and kind = 'showroom'`, [env.hb.branchId])).rows[0].id;
    const company = (await pool.query(`select company_id from branches where id = $1`, [env.hb.branchId])).rows[0].company_id;
    // Mã xe giả kiểu DMS: Mã sản phẩm + Tên phiên bản (không ghi tay dòng xe, màu).
    for (const [code, name] of [
      ['ESMFGIA1GNW', 'FELIZ_2025_HT_Marble_Green_GNW'],
      ['ESMFGIA1BAU', 'FELIZ_2025_VFHT_Black_Solid_(new)_BAU'],
    ]) {
      const it = await pool.query(`insert into items (company_id, kind, product_code, name, dms_name, tracking, source) values ($1, 'vehicle', $2, $3, $3, 'serial', 'dms') returning id`, [company, code, name]);
      await pool.query(`insert into item_prices (item_id, kind, price, effective_from, source) values ($1, 'retail', '30000000', now() - interval '1 day', 'manual')`, [it.rows[0].id]);
    }
    companyId = company;
    await new PostingEngine(env.db).post({
      id: randomUUID(),
      docType: 'OB',
      branchId: env.hb.branchId,
      createdBy: null,
      money: [],
      stock: [
        { warehouseId: showroom, itemKind: 'vehicle', productCode: 'ESMFGIA1GNW', serial: VIN, qty: new Decimal(1), value: new Decimal(25_000_000) },
        { warehouseId: showroom, itemKind: 'vehicle', productCode: 'ESMFGIA1BAU', serial: VIN2, qty: new Decimal(1), value: new Decimal(25_000_000) },
      ],
    });
    // Màu trên thẻ xe là chữ DMS ("Marble Green"); đơn ghi nhãn dễ hiểu "Xanh lá (Marble Green)": vẫn ghép được.
    await pool.query(`insert into serial_units (company_id, serial, kind, product_code, engine_no, color) values ($1, $2, 'vehicle', 'ESMFGIA1GNW', 'MAYGIA0001', 'Marble Green'), ($1, $3, 'vehicle', 'ESMFGIA1BAU', 'MAYGIA0002', 'Black Solid')`, [company, VIN, VIN2]);
    await pool.query(
      `insert into claim_policies (company_id, code, name, model_prefix, amount, valid_from, valid_to) values ($1, 'CT-FELIZ', 'Giảm Feliz tháng này', 'ESMF', 2000000, current_date - 10, current_date + 10), ($1, 'CT-EVO', 'Giảm Evo', 'EVO', 1000000, current_date - 10, null), ($1, 'CT-CU', 'Hết hạn', null, 500000, current_date - 60, current_date - 30)`,
      [company],
    );
    const { AppModule } = await import('../../../app.module.js');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost') + '/api/v1';
    for (const n of ['banhang', 'quanly']) {
      const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: n, password: 'matkhau-gia-1' }) });
      tokens[n] = ((await r.json()) as { token: string }).token;
    }
    cust = (await call('banhang', 'POST', '/customers', { name: 'Khách Giả W25', phone: '0900002501' })).body.id;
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
    return { status: r.status, body: (await r.json().catch(() => null)) as any };
  };

  it('khách: chỉ tên là lưu được; ô tùy chọn để trống bỏ qua; bổ sung sau; SĐT trùng bị chặn', async () => {
    const a = await call('banhang', 'POST', '/customers', { name: 'Chỉ Có Tên', email: '', note: '' });
    expect(a.status).toBe(201);
    expect([a.body.phone, a.body.email, a.body.note]).toEqual([null, null, null]);
    const b = await call('banhang', 'POST', '/customers', { name: 'Khách Đủ Ô', phone: '0900002502', subPhone: '0900002503', email: 'gia@example.com', customerType: 'Tổ chức', companyName: 'Công ty Giả', taxCode: '0100000000', province: 'Tỉnh Giả', ward: 'Xã Giả', source: 'Facebook', note: 'hỏi xe Feliz' });
    expect(b.body).toMatchObject({ subPhone: '0900002503', customerType: 'Tổ chức', source: 'Facebook', ward: 'Xã Giả' });
    const up = await call('banhang', 'PATCH', `/customers/${a.body.id}`, { phone: '0900002504', note: 'bổ sung sau', email: '' });
    expect(up.body).toMatchObject({ phone: '0900002504', note: 'bổ sung sau', email: null, name: 'Chỉ Có Tên' });
    expect((await call('banhang', 'PATCH', `/customers/${a.body.id}`, { phone: '0900002502' })).body.code).toBe('CUSTOMER_PHONE_TAKEN');
    expect((await call('banhang', 'PATCH', `/customers/${a.body.id}`, { email: 'khong-phai-email' })).status).toBe(400);
  });

  it('xe trong kho: lọc theo mã xe (dòng xe + màu), có số máy; chương trình VinFast theo mã xe và ngày', async () => {
    const all = (await call('banhang', 'GET', '/vehicle-sales/stock')).body;
    expect(all.map((x: any) => x.vin).sort()).toEqual([VIN, VIN2]);
    const green = (await call('banhang', 'GET', '/vehicle-sales/stock?productCode=ESMFGIA1GNW')).body;
    expect(green).toEqual([{ vin: VIN, productCode: 'ESMFGIA1GNW', engineNo: 'MAYGIA0001', color: 'Marble Green', batterySerial: null, warehouse: expect.any(String) }]);
    const progs = (await call('banhang', 'GET', '/vehicle-sales/vf-programs?productCode=ESMFGIA1GNW')).body;
    expect(progs.map((x: any) => [x.code, x.amount])).toEqual([['CT-FELIZ', '2000000']]);
    // W44 vòng 5 (Gemini): ngày không có trên lịch → lấy hôm nay, không lỗi hệ thống.
    for (const bad of ['2026-02-30', '2026-13-01']) {
      const r = await call('banhang', 'GET', `/vehicle-sales/vf-programs?productCode=ESMFGIA1GNW&date=${bad}`);
      expect(r.status).toBe(200);
      expect(r.body.map((x: any) => x.code)).toEqual(['CT-FELIZ']);
    }
  });

  it('giá = giá gốc − chương trình VinFast − cửa hàng giảm; chọn số khung lúc chốt; DMS khai giá gốc; claim đúng chương trình', async () => {
    const dto = { customerId: cust, productCode: 'ESMFGIA1GNW', model: 'Feliz 2025', color: 'Xanh lá (Marble Green)', batteryService: 'Thuê pin' };
    expect((await call('banhang', 'POST', '/vehicle-sales', { ...dto, vfProgramCode: 'CT-EVO' }, randomUUID())).body.code).toBe('VF_PROGRAM_WRONG_MODEL');
    expect((await call('banhang', 'POST', '/vehicle-sales', { ...dto, vfProgramCode: 'CT-CU' }, randomUUID())).body.code).toBe('VF_PROGRAM_EXPIRED');
    const r = await call('banhang', 'POST', '/vehicle-sales', { ...dto, vfProgramCode: 'CT-FELIZ', discount: '500000', vin: VIN }, randomUUID());
    expect(r.status).toBe(201);
    expect(r.body.sale).toMatchObject({ listPrice: '30000000', vfDiscount: '2000000', discount: '500000', total: '27500000', vin: VIN, status: 'vin_matched', needsApproval: false });
    const copy = (await call('banhang', 'GET', `/vehicle-sales/${r.body.sale.id}/dms-copy`)).body;
    const money = copy.steps[2];
    expect(money.title).toContain('Giảm Feliz tháng này');
    // W26: khai giá bán xe cố định, chưa trừ giảm VinFast lẫn giảm cửa hàng.
    expect(money.fields.find((f: any) => f.key === 'totalAmount').value).toBe('30000000');
    expect(money.fields.find((f: any) => f.key === 'dealerDiscount')).toBeUndefined();
    // Xe đã chọn không còn trong danh sách bán được.
    expect((await call('banhang', 'GET', '/vehicle-sales/stock?productCode=ESMFGIA1GNW')).body).toEqual([]);
    const pol = (await pool.query(`select vf_policy_id from vehicle_sales where id = $1`, [r.body.sale.id])).rows[0].vf_policy_id;
    expect(pol).toBe((await pool.query(`select id from claim_policies where company_id = $1 and code = 'CT-FELIZ'`, [companyId])).rows[0].id);
  });

  it('khác mã xe (màu khác) thì không ghép được số khung', async () => {
    const r = await call('banhang', 'POST', '/vehicle-sales', { customerId: cust, productCode: 'ESMFGIA1GNW', model: 'Feliz 2025', color: 'Xanh lá (Marble Green)', batteryService: 'Thuê pin', vin: VIN2 }, randomUUID());
    expect(r.body.code).toBe('VIN_WRONG_MODEL');
  });
});
