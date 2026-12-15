/** W30: bảng giá (nhiều bảng, áp khi bán), chuyển hàng như KiotViet (phiếu tạm, hoàn thành, trang danh sách có lọc). */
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

describe.skipIf(!TEST_DB_URL)('W30: bảng giá, chuyển hàng', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let base: string;
  let env: Awaited<ReturnType<typeof freshDb>>;
  const tokens: Record<string, string> = {};
  let wh = '';
  let kbMain = '';

  beforeAll(async () => {
    env = await freshDb();
    pool = env.pool;
    process.env.DATABASE_URL = TEST_DB_URL;
    process.env.AUTH_SECRET = 's'.repeat(40);
    const h = await hashPassword('matkhau-gia-1');
    for (const [user, role] of [
      ['thukho', 'warehouse'],
      ['banhang', 'sales'],
      ['chu', 'owner'],
      ['khokb', 'warehouse'],
    ] as const) {
      const u = await pool.query(`insert into users (username, full_name, password_hash, must_change_password) values ($1, $1, $2, false) returning id`, [user, h]);
      await pool.query(`insert into user_branch_roles select $1, $2, id from roles where code = $3`, [u.rows[0].id, user === 'khokb' ? env.kb.branchId : env.hb.branchId, role]);
      if (user === 'chu') await pool.query(`insert into user_branch_roles select $1, $2, id from roles where code = 'owner'`, [u.rows[0].id, env.kb.branchId]);
    }
    wh = (await pool.query(`select id from warehouses where branch_id = $1 and kind = 'main'`, [env.hb.branchId])).rows[0].id;
    kbMain = (await pool.query(`select id from warehouses where branch_id = $1 and kind = 'main'`, [env.kb.branchId])).rows[0].id;
    const company = (await pool.query(`select company_id from branches where id = $1`, [env.hb.branchId])).rows[0].company_id;
    for (const [code, name, price] of [['PT-W30-A', 'Gương giả W30', '200000'], ['PT-W30-B', 'Lốp giả W30', '500000']]) {
      const it = await pool.query(`insert into items (company_id, kind, product_code, name, tracking, source, uom, location) values ($1, 'part', $2, $3, 'qty', 'manual', 'Cái', 'Kệ A1') returning id`, [company, code, name]);
      await pool.query(`insert into item_prices (item_id, kind, price, effective_from, source) values ($1, 'retail', $2, now() - interval '1 day', 'manual')`, [it.rows[0].id, price]);
    }
    await new PostingEngine(env.db).post({
      id: randomUUID(),
      docType: 'OB',
      branchId: env.hb.branchId,
      createdBy: null,
      money: [],
      stock: [
        { warehouseId: wh, itemKind: 'part', productCode: 'PT-W30-A', qty: new Decimal(10), value: new Decimal(1_000_000) },
        { warehouseId: wh, itemKind: 'part', productCode: 'PT-W30-B', qty: new Decimal(10), value: new Decimal(3_000_000) },
      ],
    });
    const { AppModule } = await import('../../../app.module.js');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost') + '/api/v1';
    for (const n of ['thukho', 'banhang', 'chu', 'khokb']) {
      const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: n, password: 'matkhau-gia-1' }) });
      tokens[n] = ((await r.json()) as { token: string }).token;
    }
  });
  afterAll(async () => {
    await app?.close();
    await pool?.end();
  });

  const call = async (user: string, method: string, path: string, body?: unknown, key?: string, branch?: string) => {
    const r = await fetch(`${base}${path}`, {
      method,
      headers: { authorization: `Bearer ${tokens[user]}`, 'x-branch-id': branch ?? env.hb.branchId, ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(key ? { 'idempotency-key': key } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, body: (await r.json().catch(() => null)) as any };
  };

  it('bảng giá: tạo bảng bán buôn lấy giá chung −10%, sửa giá một mã, bán theo bảng giá', async () => {
    expect((await call('banhang', 'POST', '/catalog/price-books', { name: 'Bán buôn' })).status).toBe(403);
    const b = await call('chu', 'POST', '/catalog/price-books', { name: 'Bán buôn', copyPct: -10, note: 'đại lý con' });
    expect(b.status).toBe(201);
    expect(b.body.copied).toBe(2);
    expect((await call('chu', 'POST', '/catalog/price-books', { name: 'Bán buôn' })).status).toBe(409);
    const list = (await call('banhang', 'GET', '/catalog/price-books')).body;
    expect(list.map((x: any) => [x.name, x.items, x.usable])).toEqual([['Bán buôn', 2, true]]);
    const set = await call('chu', 'POST', `/catalog/price-books/${b.body.id}/prices`, { lines: [{ productCode: 'PT-W30-A', price: '150000' }, { productCode: 'PT-W30-B', price: '' }] });
    expect(set.body).toEqual({ saved: 1, removed: 1 });
    const prod = (await call('chu', 'GET', `/catalog/products?q=PT-W30&bookIds=${b.body.id}`)).body.rows;
    expect(prod.map((r: any) => [r.productCode, r.retailPrice, r.bookPrices[b.body.id] ?? null])).toEqual([['PT-W30-A', '200000', '150000'], ['PT-W30-B', '500000', null]]);
    const items = (await call('banhang', 'GET', `/catalog/items?q=PT-W30&priceBookId=${b.body.id}`)).body;
    expect(items.map((x: any) => x.retailPrice).sort()).toEqual(['150000', '500000']);
    await call('chu', 'POST', '/cash/shifts', { openingCash: '0' }, randomUUID());
    const sale = await call('chu', 'POST', '/pos/sales', { warehouseId: wh, priceBookId: b.body.id, lines: [{ productCode: 'PT-W30-A', qty: '1' }, { productCode: 'PT-W30-B', qty: '1' }], payments: [{ method: 'cash', amount: '650000' }] }, randomUUID());
    expect(sale.status).toBe(201);
    // Hết hạn thì không bán theo bảng được.
    await call('chu', 'PATCH', `/catalog/price-books/${b.body.id}`, { validTo: '2020-01-01' });
    const old = await call('chu', 'POST', '/pos/sales', { warehouseId: wh, priceBookId: b.body.id, lines: [{ productCode: 'PT-W30-A', qty: '1' }], payments: [{ method: 'cash', amount: '150000' }] }, randomUUID());
    expect(old.status).toBe(400);
    expect(old.body.code).toBe('PRICE_BOOK_INACTIVE');
  });

  it('chuyển hàng: lưu tạm (chưa trừ kho), sửa, hoàn thành sang chi nhánh → kho cùng loại; danh sách lọc; bên nhận nhận thiếu = không khớp', async () => {
    const stock = async (w: string, c: string) => Number((await pool.query(`select coalesce(sum(qty), 0) q from stock_ledger where warehouse_id = $1 and product_code = $2`, [w, c])).rows[0].q);
    const before = await stock(wh, 'PT-W30-B');
    const d = await call('thukho', 'POST', '/inventory/transfers', { fromWarehouseId: wh, toBranchId: env.kb.branchId, draft: true, lines: [{ productCode: 'PT-W30-B', qty: '2' }], note: 'tạm' }, randomUUID());
    expect(d.status).toBe(201);
    expect(d.body.transfer.status).toBe('draft');
    expect(d.body.transfer.code).toMatch(/^TRF\d{6}$/);
    expect(d.body.transfer.toWarehouseId).toBe(kbMain);
    expect(await stock(wh, 'PT-W30-B')).toBe(before);
    const id = d.body.transfer.id;
    // Bên nhận không thấy phiếu tạm.
    expect((await call('khokb', 'GET', `/inventory/transfers/${id}`, undefined, undefined, env.kb.branchId)).status).toBe(404);
    const body = { fromWarehouseId: wh, toBranchId: env.kb.branchId, lines: [{ productCode: 'PT-W30-B', qty: '3' }, { productCode: 'PT-W30-A', qty: '1' }], note: 'giao chiều nay' };
    expect((await call('thukho', 'PUT', `/inventory/transfers/${id}`, body)).body.draftLines).toHaveLength(2);
    const det = (await call('thukho', 'GET', `/inventory/transfers/${id}`)).body;
    expect(det.lines.map((l: any) => [l.productCode, l.name, l.uom, l.qty])).toEqual([['PT-W30-B', 'Lốp giả W30', 'Cái', '3'], ['PT-W30-A', 'Gương giả W30', 'Cái', '1']]);
    const k = randomUUID();
    const done = await call('thukho', 'POST', `/inventory/transfers/${id}/complete`, body, k);
    expect(done.status).toBe(201);
    expect(done.body.transfer.status).toBe('in_transit');
    expect(await stock(wh, 'PT-W30-B')).toBe(before - 3);
    expect((await call('thukho', 'POST', `/inventory/transfers/${id}/complete`, body, k)).body.duplicate).toBe(true);
    expect((await call('thukho', 'PUT', `/inventory/transfers/${id}`, body)).status).toBe(409);
    // Tồn kho nhận.
    expect((await call('thukho', 'GET', `/inventory/transfers/stock?branchId=${env.kb.branchId}&kind=main&codes=PT-W30-B`)).body).toEqual({});
    // Phiếu tạm khác rồi hủy.
    const d2 = await call('thukho', 'POST', '/inventory/transfers', { fromWarehouseId: wh, toBranchId: env.kb.branchId, draft: true, lines: [{ productCode: 'PT-W30-A', qty: '1' }] }, randomUUID());
    expect((await call('thukho', 'POST', `/inventory/transfers/${d2.body.transfer.id}/cancel`)).body.status).toBe('cancelled');
    // Bên nhận nhận thiếu lốp.
    const recv = await call('khokb', 'POST', `/inventory/transfers/${id}/receive`, { parts: { 'PT-W30-B': '2', 'PT-W30-A': '1' }, partial: { reason: 'thiếu 1 lốp trên xe' } }, randomUUID(), env.kb.branchId);
    expect(recv.status).toBe(201);
    const find = async (qs: string, user = 'chu') => (await call(user, 'GET', `/inventory/transfers/search?${qs}`, undefined, undefined, user === 'khokb' ? env.kb.branchId : undefined)).body;
    const all = await find('');
    expect(all.rows.map((r: any) => r.status).sort()).toEqual(['cancelled', 'in_transit']);
    const row = all.rows.find((r: any) => r.id === id);
    expect([row.fromBranch, row.toBranch, row.value, row.qty, row.mismatch]).toEqual([env.hb.name ?? row.fromBranch, env.kb.name ?? row.toBranch, '1000000', '4', true]);
    expect((await find('match=mismatch')).rows.map((r: any) => r.id)).toEqual([id]);
    expect((await find('statuses=draft,received')).rows).toHaveLength(0);
    expect((await find(`toBranches=${env.kb.branchId}&statuses=in_transit`)).rows).toHaveLength(1);
    expect((await find(`fromBranches=${env.kb.branchId}`)).rows).toHaveLength(0);
    expect((await find('q=Lốp giả')).rows.map((r: any) => r.id)).toEqual([id]);
    expect((await find(`q=${row.code}`)).rows).toHaveLength(1);
    expect((await find('dateField=receive&from=2000-01-01')).rows.map((r: any) => r.id)).toEqual([id]);
    // Bên nhận thấy phiếu (không thấy phiếu tạm của bên kia).
    const kb = await find('', 'khokb');
    expect(kb.rows.map((r: any) => r.id)).toEqual([id]);
  });

  it('W31: không chuyển trong cùng chi nhánh; danh sách phiếu nhập; tìm theo cột mã / tên, giá nhập cuối; danh sách lệnh đủ', async () => {
    const same = await call('thukho', 'POST', '/inventory/transfers', { fromWarehouseId: wh, toBranchId: env.hb.branchId, lines: [{ productCode: 'PT-W30-A', qty: '1' }] }, randomUUID());
    expect(same.body.code).toBe('TRANSFER_SAME_BRANCH');
    const m = await call('thukho', 'POST', '/receiving/manual', { warehouseId: wh, supplier: 'NCC giả W31', lines: [{ productCode: 'PT-W30-A', qty: '2', unitCost: '90000' }] }, randomUUID());
    expect(m.status).toBe(201);
    const rc = (await call('thukho', 'GET', '/receiving/receipts')).body;
    // W42: thủ kho không tick «giá nhập» → không thấy giá trị phiếu nhập.
    expect(rc[0]).toMatchObject({ kind: 'manual', supplier: 'NCC giả W31', qty: '2.000', value: null });
    expect(rc[0].lines[0]).toMatchObject({ productCode: 'PT-W30-A', name: 'Gương giả W30', qty: '2.000' });
    const byCode = (await call('chu', 'GET', '/catalog/products?code=W30-A')).body.rows;
    expect(byCode.map((r: any) => [r.productCode, r.lastCost])).toEqual([['PT-W30-A', '90000']]);
    expect((await call('chu', 'GET', '/catalog/products?name=lốp giả')).body.rows.map((r: any) => r.productCode)).toEqual(['PT-W30-B']);
    expect(Array.isArray((await call('chu', 'GET', '/workshop/repair-orders?all=1')).body)).toBe(true);
  });

  it('W32: phiếu nhập, xuất đủ ĐVT / thông số; phiếu chi có người nhận liên kết khách; danh sách lệnh có loại Sửa chữa / Bảo hành', async () => {
    await pool.query(`update items set group_name = 'Gương', brand = 'VinFast' where product_code = 'PT-W30-A'`);
    const rc = (await call('thukho', 'GET', '/receiving/receipts')).body;
    expect(rc[0].lines[0]).toMatchObject({ productCode: 'PT-W30-A', uom: 'Cái', spec: 'Gương · VinFast' });
    const iss = await call('thukho', 'POST', '/inventory/issues', { warehouseId: wh, kind: 'internal', reason: 'dùng xe trưng bày', lines: [{ productCode: 'PT-W30-A', qty: '1' }] }, randomUUID());
    expect(iss.status).toBe(201);
    const list = (await call('thukho', 'GET', '/inventory/issues?kind=internal')).body;
    expect(list[0].lines[0]).toMatchObject({ productCode: 'PT-W30-A', name: 'Gương giả W30', uom: 'Cái', spec: 'Gương · VinFast' });
    const cust = await pool.query(`insert into customers (company_id, name, phone) select company_id, 'Khách giả W32', '0900000032' from branches where id = $1 returning id`, [env.hb.branchId]);
    await call('chu', 'POST', '/cash/shifts', { openingCash: '1000000' }, randomUUID());
    const pc = await call('chu', 'POST', '/cash/vouchers', { kind: 'expense', amount: '50000', method: 'cash', note: 'trả công lắp', customerId: cust.rows[0].id }, randomUUID());
    expect(pc.status).toBe(201);
    const pc2 = await call('chu', 'POST', '/cash/vouchers', { kind: 'expense', amount: '20000', method: 'cash', note: 'tiền điện', partyName: 'Điện lực giả' }, randomUUID());
    expect(pc2.status).toBe(201);
    const book = (await call('chu', 'GET', '/cash/book?account=cash')).body;
    const names = book.lines.map((l: any) => [l.partyName, !!l.customerId]);
    expect(names).toEqual(expect.arrayContaining([['Khách giả W32', true], ['Điện lực giả', false]]));
    const ros = (await call('chu', 'GET', '/workshop/repair-orders?all=1')).body;
    for (const r of ros) expect(['repair', 'warranty']).toContain(r.kind);
  });

  it('W34: người bán trên hóa đơn (mặc định người tạo, chọn được người khác), bảng hoa hồng, doanh số theo người bán', async () => {
    const id = async (u: string) => (await pool.query(`select id from users where username = $1`, [u])).rows[0].id as string;
    const banhang = await id('banhang');
    const khokb = await id('khokb');
    // chu đã mở ca ở W32. Bán hai đơn: một không chọn người bán, một chọn "banhang".
    const s1 = await call('chu', 'POST', '/pos/sales', { warehouseId: wh, lines: [{ productCode: 'PT-W30-A', qty: '1' }], payments: [{ method: 'cash', amount: '200000' }] }, randomUUID());
    expect(s1.status).toBe(201);
    const s2 = await call('chu', 'POST', '/pos/sales', { warehouseId: wh, sellerId: banhang, lines: [{ productCode: 'PT-W30-B', qty: '2' }], payments: [{ method: 'cash', amount: '1000000' }] }, randomUUID());
    expect(s2.status).toBe(201);
    // Người không làm ở chi nhánh này: không chọn được.
    expect((await call('chu', 'POST', '/pos/sales', { warehouseId: wh, sellerId: khokb, lines: [{ productCode: 'PT-W30-B', qty: '1' }], payments: [{ method: 'cash', amount: '500000' }] }, randomUUID())).body.code).toBe('SELLER_INVALID');
    const inv = (await call('chu', 'GET', '/reports/invoices?kind=goods')).body;
    const rows = inv.rows ?? inv;
    const by = (no: string) => rows.find((r: any) => r.id === no);
    expect(by(s1.body.sale?.id ?? s1.body.id)).toMatchObject({ seller: 'chu', creator: 'chu' });
    expect(by(s2.body.sale?.id ?? s2.body.id)).toMatchObject({ seller: 'banhang', creator: 'chu' });
    // Kiểm tra 13/12 (vòng 4, lỗi 10): danh sách người bán chỉ có tên, không có tên đăng nhập.
    const sellers = (await call('banhang', 'GET', '/staff/sellers')).body as { id: string; username?: string }[];
    expect(sellers.map((x) => x.id)).toEqual(expect.arrayContaining([await id('banhang'), await id('chu'), await id('thukho')]));
    expect(sellers.every((x) => x.username === undefined)).toBe(true);
    // Bảng hoa hồng: mọi hàng 2%, nhóm Gương 10.000đ/cái, mã PT-W30-B 5%.
    const t = await call('chu', 'POST', '/commissions/tables', { name: 'Bán lẻ (giả)' });
    expect(t.status).toBe(201);
    expect((await call('banhang', 'POST', '/commissions/tables', { name: 'Tự đặt' })).status).toBe(403);
    expect((await call('chu', 'PUT', `/commissions/tables/${t.body.id}/rules`, { rules: [{ kind: 'pct', value: '2' }, { groupName: 'Gương', kind: 'amount', value: '10000' }, { productCode: 'PT-W30-B', kind: 'pct', value: '5' }] })).status).toBe(200);
    expect((await call('chu', 'PUT', `/commissions/tables/${t.body.id}/rules`, { rules: [{ kind: 'pct', value: '120' }] })).status).toBe(400);
    for (const u of [banhang, await id('chu')]) expect((await call('chu', 'PUT', `/commissions/staff/${u}`, { tableId: t.body.id })).status).toBe(200);
    const rep = (await call('chu', 'GET', '/commissions/report')).body;
    const bh = rep.find((r: any) => r.sellerId === banhang);
    expect(bh).toMatchObject({ docs: 1, revenue: '1000000', commission: '50000', tableName: 'Bán lẻ (giả)' });
    const chu = rep.find((r: any) => r.name === 'chu');
    // Gương (nhóm Gương): 10.000đ một cái, tính cả đơn W31 đã bán trước? Chỉ đơn bán quầy của chu trong tháng.
    expect(chu.lines.find((l: any) => l.productCode === 'PT-W30-A')).toMatchObject({ commission: '10000' });
  });

  it('W35: thêm hàng ở một chi nhánh thì chi nhánh khác thấy y hệt, chỉ tồn riêng', async () => {
    const c = await call('chu', 'POST', '/catalog/items', { kind: 'external', productCode: 'NGOAI-W35', name: 'Bọc yên W35 (giả)', uom: 'Cái', vatRate: 10, groupName: 'Phụ kiện W35', brand: 'Hiệu giả', location: 'Kệ A1', supplier: 'NCC giả', minStock: '2', maxStock: '9', barcodes: ['893000000035'] });
    expect(c.status).toBe(201);
    expect((await call('chu', 'POST', `/catalog/items/${c.body.id}/prices`, { kind: 'retail', price: '150000', branchOnly: false })).status).toBe(201);
    const get = async (branch: string) => (await call('chu', 'GET', '/catalog/products?q=NGOAI-W35', undefined, undefined, branch)).body.rows[0];
    const a = await get(env.hb.branchId);
    const b = await get(env.kb.branchId);
    const pick = (r: any) => ({ name: r.name, uom: r.uom, vatRate: r.vatRate, groupName: r.groupName, brand: r.brand, location: r.location, supplier: r.supplier, minStock: r.minStock, maxStock: r.maxStock, barcodes: r.barcodes, retailPrice: r.retailPrice });
    expect(pick(b)).toEqual(pick(a));
    expect(b.location).toBe('Kệ A1');
    expect(Number(b.onHand ?? 0)).toBe(0);
    expect((await call('chu', 'GET', '/catalog/product-filters')).body.locations).toContain('Kệ A1');
  });

  it('W35: kho chung mọi chi nhánh; thêm kho thì mọi chi nhánh có; hàng chọn kho để', async () => {
    expect((await call('thukho', 'POST', '/inventory/warehouses', { name: 'Kho tự thêm', kind: 'main' })).status).toBe(403);
    const add = await call('chu', 'POST', '/inventory/warehouses', { name: 'Kho phụ kiện W35', kind: 'main' });
    expect(add.status).toBe(201);
    expect((await call('chu', 'POST', '/inventory/warehouses', { name: 'kho phụ kiện w35', kind: 'gift' })).body.code).toBe('WAREHOUSE_NAME_TAKEN');
    const ws = (await call('chu', 'GET', '/inventory/warehouses')).body as any[];
    const mine = ws.filter((w) => w.name === 'Kho phụ kiện W35');
    expect(mine.map((w) => w.branchId).sort()).toEqual([env.hb.branchId, env.kb.branchId].sort());
    const types = (await call('chu', 'GET', '/inventory/warehouse-types')).body as any[];
    expect(new Set(types.map((t) => t.branches))).toEqual(new Set([types[0].branches]));
    const g = await call('chu', 'POST', '/catalog/items', { kind: 'external', productCode: 'QUA-W35', name: 'Móc khóa W35 (giả)', homeWarehouse: 'Kho quà tặng' });
    expect([g.status, g.body.isGift, g.body.homeWarehouse]).toEqual([201, true, 'Kho quà tặng']);
    expect((await call('chu', 'POST', '/catalog/items', { kind: 'external', productCode: 'SAI-W35', name: 'x', homeWarehouse: 'Không có kho này' })).body.code).toBe('WAREHOUSE_UNKNOWN');
    const kb = (await call('chu', 'GET', '/catalog/products?q=QUA-W35', undefined, undefined, env.kb.branchId)).body.rows[0];
    expect(kb.homeWarehouse).toBe('Kho quà tặng');
  });

  it('W36: thẻ kho một mã (mọi kho chi nhánh) và tồn ở mọi chi nhánh', async () => {
    const card = (await call('chu', 'GET', '/inventory/item-card?productCode=PT-W30-B')).body;
    expect(card.rows.length).toBeGreaterThan(0);
    const sum = card.rows.reduce((s: number, r: any) => s + Number(r.qty), 0);
    expect(Number(card.rows[0].balance)).toBe(sum);
    const all = (await call('chu', 'GET', '/inventory/item-stock?productCode=PT-W30-B')).body as any[];
    expect(all.map((b) => b.branchId).sort()).toEqual([env.hb.branchId, env.kb.branchId].sort());
    const hb = all.find((b) => b.branchId === env.hb.branchId);
    expect(Number(hb.total)).toBe(sum);
    expect(new Set(all.map((b) => b.warehouses.map((w: any) => w.name).join('|'))).size).toBe(1);
    expect((await call('chu', 'GET', '/inventory/item-card?productCode=')).status).toBe(400);
  });
});
