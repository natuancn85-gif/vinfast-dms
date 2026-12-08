/** W27: bán đồ lấy cả Kho phụ tùng và Kho quà tặng; một hóa đơn trả vào nhiều tài khoản; màn Hóa đơn tìm theo mọi thông tin. */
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

describe.skipIf(!TEST_DB_URL)('W27: bán hàng gộp và màn Hóa đơn', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let base: string;
  let env: Awaited<ReturnType<typeof freshDb>>;
  const tokens: Record<string, string> = {};
  let wh = '';
  let showroom = '';
  let cust = '';
  let companyId = '';
  const VIN = 'RPXW27AAA00000001';
  const VIN2 = 'RPXW27AAA00000002';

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
    for (const [code, name, price] of [['PT-W27', 'Gương giả W27', '150000'], ['MU-QUA-26', 'Mũ quà giả', '100000']]) {
      const it = code === 'PT-W27' ? await pool.query(`insert into items (company_id, kind, product_code, name, tracking, source) values ($1, 'part', $2, $3, 'qty', 'manual') returning id`, [company, code, name]) : await pool.query(`select id from items where product_code = $1`, [code]);
      await pool.query(`insert into item_prices (item_id, kind, price, effective_from, source) values ($1, 'retail', $2, now() - interval '1 day', 'manual')`, [it.rows[0].id, price]);
    }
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
        { warehouseId: wh, itemKind: 'part', productCode: 'PT-W27', qty: new Decimal(10), value: new Decimal(1_000_000) },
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
    cust = (await call('banhang', 'POST', '/customers', { name: 'Khách Giả W27', phone: '0900002701', idNo: '001099000027' })).body.id;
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

  it('bán đồ: một hóa đơn lấy hàng ở Kho phụ tùng và Kho quà tặng, trả tiền mặt + 2 tài khoản; xem lại chi tiết', async () => {
    await call('quanly', 'POST', '/inventory/tidy', {}, randomUUID());
    const a = await call('chu', 'POST', '/bank-accounts', { bankName: 'Ngân hàng Giả A', accountNo: '0001112227', accountName: 'Cua hang gia', isDefault: true });
    const b = await call('chu', 'POST', '/bank-accounts', { bankName: 'Ngân hàng Giả B', accountNo: '9998887727', accountName: 'Cua hang gia' });
    await call('quanly', 'POST', '/cash/shifts', { openingCash: '0' }, randomUUID());
    const r = await call('quanly', 'POST', '/pos/sales', {
      warehouseId: wh,
      customerId: cust,
      lines: [{ productCode: 'PT-W27', qty: '2' }, { productCode: 'MU-QUA-26', qty: '1' }],
      payments: [{ method: 'cash', amount: '100000' }, { method: 'bank', amount: '150000', ref: 'FT27GIAA01', bankAccountId: a.body.id }, { method: 'bank', amount: '50000', ref: 'FT27GIAB01', bankAccountId: b.body.id }],
    }, randomUUID());
    expect(r.status).toBe(201);
    const id = r.body.sale?.id ?? r.body.id;
    const moved = (await pool.query(`select sl.product_code p, w.kind, sum(sl.qty)::int q from stock_ledger sl join warehouses w on w.id = sl.warehouse_id where sl.doc_id = (select doc_id from retail_sales where id = $1) group by 1, 2 order by 1`, [id])).rows;
    expect(moved).toEqual([{ p: 'MU-QUA-26', kind: 'gift', q: -1 }, { p: 'PT-W27', kind: 'main', q: -2 }]);
    const d = (await call('banhang', 'GET', `/pos/sales/${id}`)).body;
    expect([d.lines.length, d.payments.length, d.total]).toEqual([2, 3, '400000']);
    // Khách lẻ (không chọn khách), trả đủ: bán được.
    const owe = await call('quanly', 'POST', '/pos/sales', { warehouseId: wh, lines: [{ productCode: 'PT-W27', qty: '1' }], payments: [{ method: 'cash', amount: '150000' }] }, randomUUID());
    expect(owe.status).toBe(201);
  });

  it('hóa đơn: gộp xe, đồ; tìm theo khách, CCCD, số khung, hàng, mã giao dịch, số tiền; lọc loại, hình thức, tài khoản, còn nợ', async () => {
    const dto = { customerId: cust, productCode: 'ESMFGIA1GNW', model: 'Feliz 2025', color: 'Xanh lá (Marble Green)', batteryService: 'Thuê pin', vin: VIN };
    const v = await call('quanly', 'POST', '/vehicle-sales', { ...dto, payments: [{ method: 'cash', amount: '2000000' }] }, randomUUID());
    expect(v.status).toBe(201);
    const find = async (qs: string) => (await call('quanly', 'GET', `/reports/invoices?${qs}`)).body;
    const all = await find('');
    expect(all.rows.map((x: any) => x.kind).sort()).toEqual(['goods', 'goods', 'vehicle']);
    expect(all.summary.count).toBe(3);
    const kinds = async (qs: string) => (await find(qs)).rows.map((x: any) => x.kind).sort();
    expect(await kinds('q=Khách Giả W27')).toEqual(['goods', 'vehicle']);
    expect(await kinds('q=001099000027')).toEqual(['goods', 'vehicle']);
    expect(await kinds('q=0900002701')).toEqual(['goods', 'vehicle']);
    expect(await kinds(`q=${VIN.slice(-6)}`)).toEqual(['vehicle']);
    expect(await kinds('q=MAYGIA0001')).toEqual(['vehicle']);
    expect(await kinds('q=Gương giả')).toEqual(['goods', 'goods']);
    expect(await kinds('q=FT27GIAB01')).toEqual(['goods']);
    expect(await kinds('q=400.000')).toEqual(['goods']);
    expect(await kinds('product=MU-QUA')).toEqual(['goods']);
    expect(await kinds('vehicle=RPXW27')).toEqual(['vehicle']);
    expect(await kinds('bankRef=FT27GIAA')).toEqual(['goods']);
    expect(await kinds('kind=vehicle')).toEqual(['vehicle']);
    expect(await kinds('method=bank')).toEqual(['goods']);
    expect(await kinds('method=debt')).toEqual(['goods', 'vehicle']); // khách quen được nợ: đồ 400.000 mới trả 300.000
    expect((await find('method=debt')).rows.find((x: any) => x.kind === 'goods').accounts).toBe('Ngân hàng Giả A 0001112227, Ngân hàng Giả B 9998887727');
    const acc = (await call('chu', 'GET', '/bank-accounts')).body.find((x: any) => x.bankName === 'Ngân hàng Giả B');
    expect(await kinds(`bankAccountId=${acc.id}`)).toEqual(['goods']);
    expect(await kinds('q=khongcoai')).toEqual([]);
    const row = all.rows.find((x: any) => x.kind === 'goods' && x.total === '400000');
    expect([row.customerName, row.cash, row.bank]).toEqual(['Khách Giả W27', '100000', '200000']);
    expect((await call('banhang', 'GET', '/reports/invoices')).status).toBe(200);
  });
});
