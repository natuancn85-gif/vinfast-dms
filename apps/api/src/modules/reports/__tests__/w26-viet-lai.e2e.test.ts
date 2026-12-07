/** W26: 3 kho mỗi chi nhánh (xe, phụ tùng, quà), nhiều tài khoản ngân hàng, Tổng quan, màn Khách hàng. */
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

describe.skipIf(!TEST_DB_URL)('W26: viết lại theo bản mô tả của anh', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let base: string;
  let env: Awaited<ReturnType<typeof freshDb>>;
  const tokens: Record<string, string> = {};
  let wh = '';
  let showroom = '';
  let cust = '';
  let companyId = '';
  const VIN = 'RPXW26AAA00000001';
  const VIN2 = 'RPXW26AAA00000002';

  beforeAll(async () => {
    env = await freshDb();
    pool = env.pool;
    process.env.DATABASE_URL = TEST_DB_URL;
    process.env.AUTH_SECRET = 's'.repeat(40);
    const h = await hashPassword('matkhau-gia-1');
    for (const [user, role] of [
      ['banhang', 'sales'],
      ['quanly', 'manager'],
      ['chu', 'owner'],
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
    await pool.query(`insert into items (company_id, kind, product_code, name, tracking, source, is_gift) values ($1, 'external', 'MU-QUA-26', 'Mũ quà giả', 'qty', 'manual', true)`, [company]);
    await new PostingEngine(env.db).post({
      id: randomUUID(),
      docType: 'OB',
      branchId: env.hb.branchId,
      createdBy: null,
      money: [],
      stock: [
        { warehouseId: wh, itemKind: 'vehicle', productCode: 'ESMFGIA1GNW', serial: VIN, qty: new Decimal(1), value: new Decimal(25_000_000) },
        { warehouseId: showroom, itemKind: 'vehicle', productCode: 'ESMFGIA1BAU', serial: VIN2, qty: new Decimal(1), value: new Decimal(25_000_000) },
        { warehouseId: wh, itemKind: 'external', productCode: 'MU-QUA-26', qty: new Decimal(5), value: new Decimal(500_000) },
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
    for (const n of ['banhang', 'quanly', 'chu']) {
      const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: n, password: 'matkhau-gia-1' }) });
      tokens[n] = ((await r.json()) as { token: string }).token;
    }
    cust = (await call('banhang', 'POST', '/customers', { name: 'Khách Giả W26', phone: '0900002601' })).body.id;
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

  it('kho: mỗi chi nhánh có Kho xe, Kho phụ tùng, Kho quà tặng; xếp xe và quà về đúng kho bằng phiếu chuyển', async () => {
    const ws = (await call('quanly', 'GET', '/inventory/warehouses')).body.filter((w: any) => w.mine);
    expect(ws.map((w: any) => w.name).sort()).toEqual(expect.arrayContaining(['Kho phụ tùng', 'Kho quà tặng', 'Kho xe']));
    const key = randomUUID();
    const r = await call('quanly', 'POST', '/inventory/tidy', {}, key);
    expect(r.body.moved.map((m: any) => [m.what, m.count])).toEqual([['xe', 1], ['quà tặng', 1]]);
    expect((await call('quanly', 'POST', '/inventory/tidy', {}, key)).status).toBe(201);
    const at = (await pool.query(`select w.kind from stock_ledger sl join warehouses w on w.id = sl.warehouse_id where sl.serial = $1 group by w.kind having sum(sl.qty) > 0`, [VIN])).rows;
    expect(at).toEqual([{ kind: 'showroom' }]);
    const gift = (await pool.query(`select w.kind, sum(sl.qty)::int q from stock_ledger sl join warehouses w on w.id = sl.warehouse_id where sl.product_code = 'MU-QUA-26' group by w.kind having sum(sl.qty) <> 0`)).rows;
    expect(gift).toEqual([{ kind: 'gift', q: 5 }]);
    // Tìm quà kèm tồn Kho quà tặng (màn bán xe); thẻ kho: nhập 5 ở Kho phụ tùng rồi chuyển đi → tồn 0.
    const found = (await call('banhang', 'GET', '/catalog/items?gift=1&onHand=gift&q=MU-QUA')).body;
    expect(found.map((x: { productCode: string; onHand: string }) => [x.productCode, Number(x.onHand)])).toEqual([['MU-QUA-26', 5]]);
    const card = (await call('quanly', 'GET', `/inventory/stock-card?warehouseId=${wh}&productCode=MU-QUA-26`)).body;
    expect(card.map((x: { qty: string; balance: string }) => [Number(x.qty), Number(x.balance)])).toEqual([[5, 5], [-5, 0]]);
  });

  it('tài khoản ngân hàng: chủ thêm nhiều tài khoản; thu chuyển khoản ghi đúng tài khoản; tài khoản lạ bị chặn', async () => {
    const a = await call('chu', 'POST', '/bank-accounts', { bankName: 'Ngân hàng Giả A', accountNo: '0001112223', accountName: 'Cua hang gia', isDefault: true });
    const b = await call('chu', 'POST', '/bank-accounts', { bankName: 'Ngân hàng Giả B', accountNo: '9998887776', accountName: 'Cua hang gia' });
    expect([a.status, b.status, a.body.accountName]).toEqual([201, 201, 'CUA HANG GIA']);
    expect((await call('banhang', 'POST', '/bank-accounts', { bankName: 'X', accountNo: '12345', accountName: 'X' })).status).toBe(403);
    expect((await call('banhang', 'GET', '/bank-accounts')).body.map((x: any) => x.bankName)).toEqual(['Ngân hàng Giả A', 'Ngân hàng Giả B']);
    await call('quanly', 'POST', '/cash/shifts', { openingCash: '0' }, randomUUID());
    const dto = { customerId: cust, productCode: 'ESMFGIA1GNW', model: 'Feliz 2025', color: 'Xanh lá (Marble Green)', batteryService: 'Thuê pin', vin: VIN };
    const bad = await call('quanly', 'POST', '/vehicle-sales', { ...dto, payments: [{ method: 'bank', amount: '1000000', ref: 'FT26GIA0001', bankAccountId: randomUUID() }] }, randomUUID());
    expect(bad.body.code).toBe('BANK_ACCOUNT_INVALID');
    const ok = await call('quanly', 'POST', '/vehicle-sales', { ...dto, payments: [{ method: 'cash', amount: '2000000' }, { method: 'bank', amount: '5000000', ref: 'FT26GIA0002', bankAccountId: b.body.id }] }, randomUUID());
    expect(ok.status).toBe(201);
    const rows = (await pool.query(`select method, amount::text a, bank_account_id from payments where ref_id = $1 order by method::text`, [ok.body.sale.id])).rows;
    expect(rows).toEqual([{ method: 'bank', a: '5000000', bank_account_id: b.body.id }, { method: 'cash', a: '2000000', bank_account_id: null }]);
    const sum = (await call('quanly', 'GET', '/bank-accounts/summary')).body;
    expect(sum.find((x: any) => x.id === b.body.id).balance).toBe('5000000');
  });

  it('tổng quan: số xe, doanh thu theo chi nhánh, nhân viên bán, loại xe; khách hàng: danh sách và lịch sử mua', async () => {
    const d = (await call('quanly', 'GET', '/reports/dashboard')).body;
    expect([d.kpis.vehiclesOrdered, d.kpis.vehicleRevenue, d.kpis.bankIn, d.kpis.cashIn]).toEqual([1, '30000000', '5000000', '2000000']);
    expect(d.bySeller.map((x: any) => [x.name, x.vehicles])).toEqual([['quanly', 1]]);
    expect(d.byModel.map((x: any) => [x.model, x.count])).toEqual([['Feliz 2025', 1]]);
    expect(d.byBranch.find((x: any) => x.id === env.hb.branchId).vehicles).toBe(1);
    expect((await call('banhang', 'GET', '/reports/dashboard')).status).toBe(403);
    await call('banhang', 'PATCH', `/customers/${cust}`, { groupName: 'Khách quen' });
    const list = (await call('banhang', 'GET', '/customers/list?q=2601')).body;
    expect(list.map((x: any) => [x.name, x.vehicles, x.spent, x.groupName])).toEqual([['Khách Giả W26', 1, '30000000', 'Khách quen']]);
    expect((await call('banhang', 'GET', '/customers/groups')).body).toEqual([{ name: 'Khách quen', count: 1 }]);
    const h = (await call('banhang', 'GET', `/customers/${cust}/history`)).body;
    expect(h.map((x: any) => [x.kind, x.amount])).toEqual([['vehicle', '30000000']]);
  });
});
