/** W29: khách hàng (khu vực, giới tính, người tạo, ngày tạo, tìm đủ thông tin); màn "Sửa chữa, bảo hành" gộp (POST /workshop/quick). */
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

describe.skipIf(!TEST_DB_URL)('W29: khách hàng và sửa chữa, bảo hành gộp', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let base: string;
  let env: Awaited<ReturnType<typeof freshDb>>;
  const tokens: Record<string, string> = {};
  let wh = '';
  const VIN = 'RPXW29AAA00000001';
  const VIN2 = 'RPXW29AAA00000002';

  beforeAll(async () => {
    env = await freshDb();
    pool = env.pool;
    process.env.DATABASE_URL = TEST_DB_URL;
    process.env.AUTH_SECRET = 's'.repeat(40);
    const h = await hashPassword('matkhau-gia-1');
    for (const [user, role] of [
      ['banhang', 'sales'],
      ['covan', 'service_advisor'],
      ['quanly', 'manager'],
      ['chu', 'owner'],
    ] as const) {
      const u = await pool.query(`insert into users (username, full_name, password_hash, must_change_password) values ($1, $2, $3, false) returning id`, [user, `Người ${user}`, h]);
      await pool.query(`insert into user_branch_roles select $1, $2, id from roles where code = $3`, [u.rows[0].id, env.hb.branchId, role]);
    }
    await pool.query(`update roles set permissions = permissions || '{workshop.parts.issue}' where code = 'manager' and not 'workshop.parts.issue' = any(permissions)`);
    wh = (await pool.query(`select id from warehouses where branch_id = $1 and kind = 'main'`, [env.hb.branchId])).rows[0].id;
    const company = (await pool.query(`select company_id from branches where id = $1`, [env.hb.branchId])).rows[0].company_id;
    for (const [code, kind, price] of [
      ['PT-W29-PHANH', 'part', '200000'],
      ['PT-W29-LOC', 'part', '50000'],
      ['CV-W29-BD', 'labor', '100000'],
    ]) {
      const it = await pool.query(`insert into items (company_id, kind, product_code, name, tracking, source) values ($1, $2, $3, $3, $4, 'manual') returning id`, [company, kind, code, kind === 'labor' ? 'none' : 'qty']);
      await pool.query(`insert into item_prices (item_id, kind, price, effective_from, source) values ($1, 'retail', $2, now() - interval '1 day', 'manual')`, [it.rows[0].id, price]);
    }
    await pool.query(`insert into dms_sales_orders (dms_so_code, branch_id, dms_status, model, vin, delivered_at) values ('SOW29', $1, 'Đã giao xe', 'EH9M', $2, now() - interval '60 days')`, [env.hb.branchId, VIN]);
    await new PostingEngine(env.db).post({
      id: randomUUID(),
      docType: 'OB',
      branchId: env.hb.branchId,
      createdBy: null,
      money: [],
      stock: [
        { warehouseId: wh, itemKind: 'part', productCode: 'PT-W29-PHANH', qty: new Decimal(10), value: new Decimal(1_000_000) },
        { warehouseId: wh, itemKind: 'part', productCode: 'PT-W29-LOC', qty: new Decimal(10), value: new Decimal(300_000) },
      ],
    });
    const { AppModule } = await import('../../../app.module.js');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost') + '/api/v1';
    for (const n of ['banhang', 'covan', 'quanly', 'chu']) {
      const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: n, password: 'matkhau-gia-1' }) });
      tokens[n] = ((await r.json()) as { token: string }).token;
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
    return { status: r.status, body: (await r.json().catch(() => null)) as any };
  };

  it('khách: lưu khu vực, giới tính, người tạo; tìm theo mọi thông tin và lọc', async () => {
    const a = await call('banhang', 'POST', '/customers', { name: 'Chị Giả Một', phone: '0900002901', gender: 'Nữ', area: 'Kim Bôi', note: 'hỏi xe Evo' });
    expect(a.status).toBe(201);
    expect(a.body.area).toBe('Kim Bôi');
    await call('quanly', 'POST', '/customers', { name: 'Anh Giả Hai', phone: '0900002902', gender: 'Nam', area: 'Lương Sơn', idNo: '001099002902' });
    const list = async (qs: string) => (await call('banhang', 'GET', `/customers/list?${qs}`)).body as any[];
    const all = await list('');
    const one = all.find((x) => x.name === 'Chị Giả Một');
    expect([one.gender, one.area, one.createdByName]).toEqual(['Nữ', 'Kim Bôi', 'Người banhang']);
    expect(one.createdAt).toBeTruthy();
    const names = (r: any[]) => r.map((x) => x.name).sort();
    expect(names(await list('q=kim%20b%C3%B4i'))).toEqual(['Chị Giả Một']);
    expect(names(await list('q=evo'))).toEqual(['Chị Giả Một']);
    expect(names(await list(`q=${encodeURIComponent('Người quanly')}`))).toEqual(['Anh Giả Hai']);
    expect(names(await list('q=2902'))).toEqual(['Anh Giả Hai']);
    expect(names(await list(`gender=${encodeURIComponent('Nam')}`))).toEqual(['Anh Giả Hai']);
    expect(names(await list(`area=${encodeURIComponent('Lương Sơn')}`))).toEqual(['Anh Giả Hai']);
    const today = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
    expect((await list(`from=${today}`)).length).toBe(2);
  });

  it('sửa chữa: lưu lệnh đang sửa (xuất phụ tùng), rồi xong thu tiền một lần; bấm lại không ghi trùng', async () => {
    const cust = (await call('quanly', 'POST', '/customers', { name: 'Khách Xưởng W29', phone: '0900002903' })).body.id;
    await call('chu', 'POST', '/cash/shifts', { openingCash: '0' }, randomUUID());
    const body = { kind: 'repair', vin: VIN2, plateNo: '28a-29.001', customerId: cust, odometer: 3000, lines: [{ lineType: 'part', productCode: 'PT-W29-PHANH', qty: '1' }, { lineType: 'labor', productCode: 'CV-W29-BD', qty: '1', unitPrice: '120000' }] };
    // Lưu lệnh, xe còn ở xưởng.
    const k1 = randomUUID();
    const s = await call('chu', 'POST', '/workshop/quick', { ...body, finish: false }, k1);
    expect(s.status).toBe(201);
    expect(s.body.status).toBe('in_progress');
    expect(s.body.serviceType).toBe('Sửa chữa');
    const again = await call('chu', 'POST', '/workshop/quick', { ...body, finish: false }, k1);
    expect(again.body.id).toBe(s.body.id);
    const issued = async (id: string) => (await call('chu', 'GET', `/workshop/repair-orders/${id}`)).body.lines.filter((l: any) => l.lineType === 'part').reduce((n: number, l: any) => n + Number(l.qtyIssued), 0);
    expect(await issued(s.body.id)).toBe(1);
    // Một lệnh khác: xong ngay, khách trả đủ.
    const k2 = randomUUID();
    const f = await call('chu', 'POST', '/workshop/quick', { ...body, finish: true, payments: [{ method: 'cash', amount: '320000' }] }, k2);
    expect(f.status).toBe(201);
    expect([f.body.status, f.body.customerTotal, f.body.paid]).toEqual(['closed', '320000', '320000']);
    const f2 = await call('chu', 'POST', '/workshop/quick', { ...body, finish: true, payments: [{ method: 'cash', amount: '320000' }] }, k2);
    expect(f2.body.id).toBe(f.body.id);
    const stock = (await pool.query(`select sum(qty)::int q from stock_ledger where warehouse_id = $1 and product_code = 'PT-W29-PHANH'`, [wh])).rows[0].q;
    expect(stock).toBe(8);
  });

  it('bảo hành: dòng bảo hành khách không trả; cố vấn không thu tiền được thì trả mã lệnh để làm tiếp', async () => {
    const cust = (await call('quanly', 'POST', '/customers', { name: 'Khách Bảo Hành W29', phone: '0900002904' })).body.id;
    const w = await call('chu', 'POST', '/workshop/quick', { kind: 'warranty', finish: false, vin: VIN, customerId: cust, odometer: 1500, lines: [{ lineType: 'part', productCode: 'PT-W29-LOC', qty: '1', payType: 'warranty' }, { lineType: 'labor', productCode: 'CV-W29-BD', qty: '1', payType: 'customer' }] }, randomUUID());
    expect(w.status).toBe(201);
    expect(w.body.serviceType).toBe('Bảo hành');
    expect(w.body.customerTotal).toBe('100000');
    expect(w.body.lines.map((l: any) => l.payType).sort()).toEqual(['customer', 'warranty']);
    const c = await call('covan', 'POST', '/workshop/quick', { kind: 'repair', finish: true, vin: VIN2, customerId: cust, lines: [{ lineType: 'labor', productCode: 'CV-W29-BD', qty: '1' }], payments: [] }, randomUUID());
    expect(c.status).toBe(403);
    expect(c.body.roId).toBeTruthy();
    expect(c.body.message).toContain('Đã lập lệnh');
  });

  it('hóa đơn như KiotViet: mã KH, mã trả hàng, tổng tiền hàng, giảm giá; lọc trạng thái, trả hàng, thanh toán, kênh bán, người tạo, chi nhánh', async () => {
    const c = await call('chu', 'POST', '/customers', { name: 'Khách Hóa Đơn W29', phone: '0900002905' });
    expect(c.body.code).toMatch(/^KH\d{6}$/);
    const sale = await call('chu', 'POST', '/pos/sales', { warehouseId: wh, customerId: c.body.id, lines: [{ productCode: 'PT-W29-LOC', qty: '3', discount: '50000' }], payments: [{ method: 'cash', amount: '100000' }] }, randomUUID());
    expect(sale.status).toBe(201);
    const saleId = sale.body.sale?.id ?? sale.body.id;
    const ret = await call('chu', 'POST', `/pos/sales/${saleId}/return`, { lines: [{ productCode: 'PT-W29-LOC', qty: '1' }], reason: 'khách đổi ý' }, randomUUID());
    expect(ret.status).toBe(201);
    const find = async (qs: string) => (await call('chu', 'GET', `/reports/invoices?${qs}`)).body;
    const byCode = await find(`q=${c.body.code}`);
    expect(byCode.rows).toHaveLength(1);
    const row = byCode.rows[0];
    expect([row.kind, row.customerCode, row.gross, row.discount, row.total, row.paid]).toEqual(['goods', c.body.code, '150000', '50000', '100000', '100000']);
    expect(row.returnNos).toBeTruthy();
    // Kiểm tra 14/12 (vòng 23): danh sách khách: tổng mua đã trừ hàng trả lại (bằng tổng hóa đơn trừ cột đã trả của màn Hóa đơn).
    const cust = (await call('chu', 'GET', `/customers/list?text=${c.body.code}`)).body.find((x: any) => x.id === c.body.id);
    expect(Number(row.returned)).toBeGreaterThan(0);
    expect(cust.spent).toBe(String(100000 - Number(row.returned)));
    expect(row.creator).toBe('Người chu');
    expect((await find('returned=yes')).rows.map((x: any) => x.id)).toEqual([saleId]);
    expect((await find('returned=no')).rows.some((x: any) => x.id === saleId)).toBe(false);
    expect((await find(`q=${encodeURIComponent(row.returnNos)}`)).rows.map((x: any) => x.id)).toEqual([saleId]);
    // Trạng thái: Hoàn thành (đã thu tiền đóng lệnh, bán đồ) / Đang xử lý (lệnh đang sửa).
    const done = (await find('groups=done')).rows;
    const open = (await find('groups=open')).rows;
    expect(done.every((x: any) => ['posted', 'closed', 'delivered'].includes(x.status))).toBe(true);
    expect(open.length).toBeGreaterThan(0);
    expect(open.every((x: any) => x.status === 'in_progress' || x.status === 'draft')).toBe(true);
    expect((await find('kinds=workshop')).rows.every((x: any) => x.kind === 'workshop')).toBe(true);
    expect((await find('methods=debt')).rows.every((x: any) => Number(x.total) > Number(x.paid))).toBe(true);
    const chu = (await pool.query(`select id from users where username = 'chu'`)).rows[0].id;
    expect((await find(`creatorId=${chu}`)).rows.length).toBeGreaterThan(0);
    const bq = (await pool.query(`select id from users where username = 'banhang'`)).rows[0].id;
    expect((await find(`creatorId=${bq}`)).rows).toHaveLength(0);
    // Chi nhánh: xem được chi nhánh mình có quyền; chi nhánh lạ thì bị chặn.
    expect((await find(`branches=${env.hb.branchId}`)).rows.length).toBeGreaterThan(0);
    expect((await call('chu', 'GET', `/reports/invoices?branches=${randomUUID()}`)).status).toBe(403);
  });
});
