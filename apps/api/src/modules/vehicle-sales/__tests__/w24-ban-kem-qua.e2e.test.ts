/** W24: đơn bán xe có hàng bán kèm, quà tặng (trừ kho), tài liệu kèm, chọn xe theo số khung + số máy. */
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

describe.skipIf(!TEST_DB_URL)('W24: bán xe kèm phụ kiện, quà tặng, tài liệu', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let base: string;
  let env: Awaited<ReturnType<typeof freshDb>>;
  const tokens: Record<string, string> = {};
  let wh = '';
  let showroom = '';
  let cust = '';
  const VIN = 'RPXW24AAA00000001';
  const VIN2 = 'RPXW24AAA00000002';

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
    for (const [kind, code, price, tracking, gift] of [
      ['vehicle', 'EVO_2026_RED', '20000000', 'serial', false],
      ['accessory', 'GUONG-01', '200000', 'qty', false],
      ['external', 'MU-QUA', '150000', 'qty', true],
      ['external', 'AO-MUA', '80000', 'qty', false],
    ] as const) {
      const it = await pool.query(`insert into items (company_id, kind, product_code, name, tracking, source, model, color, is_gift) values ($1, $2, $3, $3, $4, 'manual', $5, $6, $7) returning id`, [company, kind, code, tracking, kind === 'vehicle' ? 'Evo' : null, kind === 'vehicle' ? 'Đỏ' : null, gift]);
      await pool.query(`insert into item_prices (item_id, kind, price, effective_from, source) values ($1, 'retail', $2, now() - interval '1 day', 'manual')`, [it.rows[0].id, price]);
    }
    await new PostingEngine(env.db).post({
      id: randomUUID(),
      docType: 'OB',
      branchId: env.hb.branchId,
      createdBy: null,
      money: [],
      stock: [
        { warehouseId: showroom, itemKind: 'vehicle', productCode: 'EVO_2026_RED', serial: VIN, qty: new Decimal(1), value: new Decimal(16_000_000) },
        { warehouseId: showroom, itemKind: 'vehicle', productCode: 'EVO_2026_RED', serial: VIN2, qty: new Decimal(1), value: new Decimal(16_000_000) },
        { warehouseId: wh, itemKind: 'accessory', productCode: 'GUONG-01', qty: new Decimal(10), value: new Decimal(1_000_000) },
        { warehouseId: wh, itemKind: 'external', productCode: 'MU-QUA', qty: new Decimal(10), value: new Decimal(900_000) },
        { warehouseId: wh, itemKind: 'external', productCode: 'AO-MUA', qty: new Decimal(10), value: new Decimal(400_000) },
      ],
    });
    await pool.query(`insert into serial_units (company_id, serial, kind, product_code, engine_no, color) values ($1, $2, 'vehicle', 'EVO_2026_RED', 'MAYGIA0001', 'Đỏ'), ($1, $3, 'vehicle', 'EVO_2026_RED', 'MAYGIA0002', 'Đen')`, [company, VIN, VIN2]);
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
    // Khách chỉ có họ tên + SĐT (chưa quét CCCD): vẫn chốt được đơn.
    cust = (await call('banhang', 'POST', '/customers', { name: 'Khách Giả W24', phone: '0900002401' })).body.id;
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
  const acct = async (a: string) => (await pool.query(`select coalesce(sum(amount),0)::text s from money_ledger where account = $1`, [a])).rows[0].s;
  const onHand = async (code: string) => (await pool.query(`select coalesce(sum(qty),0)::int q from stock_ledger where warehouse_id = $1 and product_code = $2`, [wh, code])).rows[0].q;

  it('danh mục: lọc quà tặng; mã xe có dòng xe và màu', async () => {
    const gifts = (await call('banhang', 'GET', '/catalog/items?gift=1')).body.map((x: any) => x.productCode);
    expect(gifts).toEqual(['MU-QUA']);
    const car = (await call('banhang', 'GET', '/catalog/items?kind=vehicle')).body[0];
    expect([car.model, car.color]).toEqual(['Evo', 'Đỏ']);
  });

  it('quà phải là mã đánh dấu quà; tài liệu PDF tải lên được', async () => {
    const base0 = { customerId: cust, productCode: 'EVO_2026_RED', model: 'Evo', color: 'Đỏ', batteryService: 'Thuê pin' };
    const bad = await call('banhang', 'POST', '/vehicle-sales', { ...base0, extras: [{ kind: 'gift', productCode: 'AO-MUA', qty: '1' }] }, randomUUID());
    expect(bad.body.code).toBe('GIFT_ITEM_INVALID');
    const fd = new FormData();
    fd.append('file', new Blob([Buffer.from('%PDF-1.4\n% chuong trinh gia\n')]), 'chuong-trinh.pdf');
    const up = await fetch(`${base}/photos`, { method: 'POST', headers: { authorization: `Bearer ${tokens.banhang}`, 'x-branch-id': env.hb.branchId }, body: fd });
    const ref = ((await up.json()) as any).ref;
    expect(ref).toMatch(/^photo:/);
    const s = await call('banhang', 'POST', '/vehicle-sales', { ...base0, attachments: [{ ref, name: 'chuong-trinh.pdf' }] }, randomUUID());
    expect(s.body.sale.attachments).toEqual([{ ref, name: 'chuong-trinh.pdf' }]);
    expect((await call('quanly', 'POST', `/vehicle-sales/${s.body.sale.id}/cancel`, { reason: 'thử tài liệu', refund: false }, randomUUID())).status).toBe(201);
  });

  it('bán kèm 2 gương (giảm 50.000) + tặng 1 mũ: tổng đúng; giao xe trừ kho, quà vào chi phí đại lý', async () => {
    const s = await call(
      'banhang',
      'POST',
      '/vehicle-sales',
      {
        customerId: cust,
        productCode: 'EVO_2026_RED',
        model: 'Evo',
        color: 'Đỏ',
        batteryService: 'Thuê pin',
        extras: [
          { kind: 'accessory', productCode: 'GUONG-01', qty: '2', discount: '50000' },
          { kind: 'gift', productCode: 'MU-QUA', qty: '1' },
        ],
      },
      randomUUID(),
    );
    expect(s.status).toBe(201);
    const sale = s.body.sale;
    // 20.000.000 + 2 × 200.000 − 50.000 = 20.350.000; quà 0đ.
    expect([sale.total, sale.extrasTotal, sale.extras.length]).toEqual(['20350000', '350000', 2]);
    // Chọn xe từ danh sách: có số máy, xe đã ghép đơn khác không hiện.
    const cand = (await call('banhang', 'GET', `/vehicle-sales/${sale.id}/vin-candidates`)).body;
    expect(cand.find((c: any) => c.vin === VIN)).toMatchObject({ engineNo: 'MAYGIA0001', color: 'Đỏ', warehouse: expect.any(String) });
    // Xe khác màu với đơn: không ghép được.
    expect((await call('banhang', 'POST', `/vehicle-sales/${sale.id}/vin`, { vin: VIN2 })).body.code).toBe('VIN_WRONG_COLOR');
    expect((await call('banhang', 'POST', `/vehicle-sales/${sale.id}/vin`, { vin: VIN })).status).toBe(201);
    expect((await call('banhang', 'GET', `/vehicle-sales/${sale.id}`)).body.engineNo).toBe('MAYGIA0001');
    const ho = { checklist: ['Giấy tờ xe'], photos: [], signature: 'chu-ky-gia.png' };
    expect((await call('quanly', 'POST', '/cash/shifts', { openingCash: '0' }, randomUUID())).status).toBe(201);
    expect((await call('quanly', 'POST', `/vehicle-sales/${sale.id}/payments`, { payments: [{ method: 'bank', amount: '20350000', ref: 'FT24W24001' }] }, randomUUID())).status).toBe(201);
    const d = await call('quanly', 'POST', `/vehicle-sales/${sale.id}/deliver`, ho, randomUUID());
    expect([d.status, d.body.sale?.status, d.body.code]).toEqual([201, 'delivered', undefined]);
    expect([await onHand('GUONG-01'), await onHand('MU-QUA')]).toEqual([8, 9]);
    // Quà: giá vốn 90.000 vào chi phí đại lý; gương: giá vốn 2 × 100.000; doanh thu bán kèm 350.000 gồm thuế 10%.
    expect([await acct('dealer_expense'), await acct('cogs'), await acct('revenue_retail')]).toEqual(['90000', '16200000', '-318182']);
    expect(await acct('revenue_vehicle')).toBe('-18181818');
    expect(await acct('customer_deposit')).toBe('0');
  });
});
