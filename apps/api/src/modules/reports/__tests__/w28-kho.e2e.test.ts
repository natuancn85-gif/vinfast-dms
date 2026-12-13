/** W28: Kho: trang Hàng hóa mọi kho, nhóm hàng, chuyển chi nhánh có người nhận + chứng từ, xuất dùng nội bộ, xuất hủy. */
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

describe.skipIf(!TEST_DB_URL)('W28: kho theo KiotViet', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let base: string;
  let env: Awaited<ReturnType<typeof freshDb>>;
  const tokens: Record<string, string> = {};
  let wh = '';
  let showroom = '';
  let cust = '';
  let companyId = '';
  const VIN = 'RPXW28AAA00000001';
  const VIN2 = 'RPXW28AAA00000002';

  beforeAll(async () => {
    env = await freshDb();
    pool = env.pool;
    process.env.DATABASE_URL = TEST_DB_URL;
    process.env.AUTH_SECRET = 's'.repeat(40);
    const h = await hashPassword('matkhau-gia-1');
    for (const [user, role] of [
      ['banhang', 'sales'],
      ['thukho', 'warehouse'],
      ['quanly', 'manager'],
      ['chu', 'owner'],
    ] as const) {
      const u = await pool.query(`insert into users (username, full_name, password_hash, must_change_password) values ($1, $1, $2, false) returning id`, [user, h]);
      await pool.query(`insert into user_branch_roles select $1, $2, id from roles where code = $3`, [u.rows[0].id, env.hb.branchId, role]);
      if (user === 'quanly') await pool.query(`insert into user_branch_roles select $1, $2, id from roles where code = 'manager'`, [u.rows[0].id, env.kb.branchId]);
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
    for (const [code, name, price] of [['PT-W28', 'Gương giả W28', '150000'], ['MU-QUA-26', 'Mũ quà giả', '100000']]) {
      const it = code === 'PT-W28' ? await pool.query(`insert into items (company_id, kind, product_code, name, tracking, source) values ($1, 'part', $2, $3, 'qty', 'manual') returning id`, [company, code, name]) : await pool.query(`select id from items where product_code = $1`, [code]);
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
        { warehouseId: wh, itemKind: 'part', productCode: 'PT-W28', qty: new Decimal(10), value: new Decimal(1_000_000) },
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
    for (const n of ['banhang', 'thukho', 'quanly', 'chu']) {
      const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: n, password: 'matkhau-gia-1' }) });
      tokens[n] = ((await r.json()) as { token: string }).token;
    }
    cust = (await call('banhang', 'POST', '/customers', { name: 'Khách Giả W28', phone: '0900002801' })).body.id;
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

  it('hàng hóa: mọi kho hoặc từng kho, tìm theo số khung / số máy, nhóm hàng, thông tin thêm, lọc tồn dưới định mức', async () => {
    await call('quanly', 'POST', '/inventory/tidy', {}, randomUUID());
    const all = (await call('thukho', 'GET', '/catalog/products')).body;
    const row = (c: string, b = all) => b.rows.find((x: any) => x.productCode === c);
    // W42: thủ kho mặc định không có ô "Giá vốn": danh sách hàng ẩn giá vốn; quản lý có ô thì thấy.
    expect([Number(row('PT-W28').onHand), row('PT-W28').cost, row('PT-W28').retailPrice]).toEqual([10, null, '150000']);
    expect((await call('quanly', 'GET', '/catalog/products')).body.rows.find((x: any) => x.productCode === 'PT-W28').cost).toBe('100000');
    expect(Number(row('MU-QUA-26').onHand)).toBe(5);
    expect(row('ESMFGIA1GNW').byWarehouse).toEqual({ 'Kho xe': 1 });
    const gift = (await pool.query(`select id from warehouses where branch_id = $1 and kind = 'gift'`, [env.hb.branchId])).rows[0].id;
    const one = (await call('thukho', 'GET', `/catalog/products?warehouseId=${gift}&stock=in`)).body;
    expect(one.rows.map((x: any) => x.productCode)).toEqual(['MU-QUA-26']);
    // W43 (thử nghiệm 09/12): phiếu nhập hàng tìm theo kho nhập phải thấy cả mã chưa từng vào kho đó (mã mới tạo).
    expect((await call('thukho', 'GET', `/catalog/products?warehouseId=${gift}&q=PT-W28`)).body.rows).toEqual([]);
    const any = (await call('thukho', 'GET', `/catalog/products?warehouseId=${gift}&anyItem=1&q=PT-W28`)).body.rows;
    expect(any.map((x: any) => [x.productCode, Number(x.onHand)])).toEqual([['PT-W28', 0]]);
    expect((await call('thukho', 'GET', `/catalog/products?q=${VIN.slice(-5)}`)).body.rows.map((x: any) => x.productCode)).toEqual(['ESMFGIA1GNW']);
    expect((await call('thukho', 'GET', `/catalog/products?q=MAYGIA0002`)).body.rows.map((x: any) => x.productCode)).toEqual(['ESMFGIA1BAU']);
    expect((await call('thukho', 'POST', '/catalog/groups', { name: 'Gương, đèn' })).status).toBe(201);
    const id = row('PT-W28').id;
    const p = await call('thukho', 'PATCH', `/catalog/items/${id}`, { groupName: 'Gương, đèn', brand: 'Hãng giả', location: 'Kệ A1', supplier: 'NCC Giả', minStock: '20', note: 'ghi chú giả' });
    expect(p.status).toBe(200);
    const f = (await call('thukho', 'GET', '/catalog/product-filters')).body;
    expect(f.groups).toEqual([{ name: 'Gương, đèn', n: 1 }]);
    expect(f.suppliers).toEqual(expect.arrayContaining(['NCC Giả', 'VinFast']));
    const codes = async (qs: string) => (await call('thukho', 'GET', `/catalog/products?${qs}`)).body.rows.map((x: any) => x.productCode);
    expect(await codes('groupName=Gương, đèn')).toEqual(['PT-W28']);
    expect(await codes('q=Kệ A1')).toEqual(['PT-W28']);
    expect(await codes('q=hãng giả')).toEqual(['PT-W28']);
    expect(await codes('stock=below')).toEqual(['PT-W28']);
    expect(await codes('supplier=NCC Giả')).toEqual(['PT-W28']);
    expect(await codes('kinds=vehicle')).toEqual(['ESMFGIA1BAU', 'ESMFGIA1GNW']);
    expect(await codes('gift=1')).toEqual(['MU-QUA-26']);
  });

  it('chuyển chi nhánh: chọn người nhận ở chi nhánh nhận, chứng từ kèm; bên nhận thấy người giao, chứng từ', async () => {
    const kbMain = env.kb.mainWarehouseId;
    const users = (await call('thukho', 'GET', `/inventory/branch-users?branchId=${env.kb.branchId}`)).body;
    // Kiểm tra 13/12 (vòng 6, lỗi 9): chỉ trả tên, không trả tên đăng nhập.
    expect(users.map((u: any) => [u.name, u.username])).toEqual([['quanly', undefined]]);
    const bad = await call('thukho', 'POST', '/inventory/transfers', { fromWarehouseId: wh, toWarehouseId: kbMain, lines: [{ productCode: 'PT-W28', qty: '2' }], receiverId: (await pool.query(`select id from users where username = 'banhang'`)).rows[0].id }, randomUUID());
    expect(bad.body.code).toBe('TRANSFER_RECEIVER_INVALID');
    const ok = await call('thukho', 'POST', '/inventory/transfers', { fromWarehouseId: wh, toWarehouseId: kbMain, lines: [{ productCode: 'PT-W28', qty: '2' }], receiverId: users[0].id, docs: [{ ref: 'photo:00000000-0000-0000-0000-000000000001', name: 'bien-ban.pdf' }], note: 'giao bằng xe tải' }, randomUUID());
    expect(ok.status).toBe(201);
    const r = await fetch(`${base}/inventory/transfers?status=in_transit`, { headers: { authorization: `Bearer ${tokens.quanly}`, 'x-branch-id': env.kb.branchId } });
    const t = ((await r.json()) as any[]).find((x) => x.id === ok.body.transfer.id);
    expect([t.senderName, t.receiverName, t.docs.length, t.toBranchName === t.fromBranchName]).toEqual(['thukho', 'quanly', 1, false]);
  });

  it('xuất dùng nội bộ (thủ kho được), xuất hủy (chỉ quản lý); trừ kho theo giá vốn; tìm phiếu', async () => {
    const a = await call('thukho', 'POST', '/inventory/issues', { warehouseId: wh, kind: 'internal', reason: 'lắp cho xe trưng bày', lines: [{ productCode: 'PT-W28', qty: '1' }] }, randomUUID());
    // W42: thủ kho không tick «giá vốn» → giá trị xuất bị che.
    expect([a.status, a.body.value, a.body.docNo.startsWith('XN-')]).toEqual([201, null, true]);
    expect((await call('thukho', 'POST', '/inventory/issues', { warehouseId: wh, kind: 'scrap', reason: 'vỡ gương', lines: [{ productCode: 'PT-W28', qty: '1' }] }, randomUUID())).status).toBe(403);
    const showroom2 = (await pool.query(`select id from warehouses where branch_id = $1 and kind = 'showroom'`, [env.hb.branchId])).rows[0].id;
    // Kiểm tra 13/12: xuất hủy quá ngưỡng quản lý (cả một chiếc xe) → quản lý bị chặn, chủ đại lý làm.
    expect((await call('quanly', 'POST', '/inventory/issues', { warehouseId: showroom2, kind: 'scrap', reason: 'xe cháy giả', lines: [{ serial: VIN2 }] }, randomUUID())).body.code).toBe('NEEDS_OWNER_APPROVAL');
    const s = await call('chu', 'POST', '/inventory/issues', { warehouseId: showroom2, kind: 'scrap', reason: 'xe cháy giả', lines: [{ serial: VIN2 }] }, randomUUID());
    expect([s.status, s.body.docNo.startsWith('XH-')]).toEqual([201, true]);
    expect((await call('thukho', 'POST', '/inventory/issues', { warehouseId: wh, kind: 'internal', reason: 'quá tồn', lines: [{ productCode: 'PT-W28', qty: '99' }] }, randomUUID())).body.code).toBe('STOCK_NOT_ENOUGH');
    const left = (await pool.query(`select sum(qty)::int q from stock_ledger where warehouse_id = $1 and product_code = 'PT-W28'`, [wh])).rows[0].q;
    expect(left).toBe(7);
    const list = (await call('thukho', 'GET', '/inventory/issues?kind=internal&q=trưng bày')).body;
    expect(list.map((x: any) => [x.reason, x.lines[0].name, x.createdByName])).toEqual([['lắp cho xe trưng bày', 'Gương giả W28', 'thukho']]);
    expect((await call('thukho', 'GET', `/inventory/issues?kind=scrap&q=${VIN2}`)).body.length).toBe(1);
  });
});
