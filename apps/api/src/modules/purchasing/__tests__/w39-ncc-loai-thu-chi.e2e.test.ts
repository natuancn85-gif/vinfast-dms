/** W39 (cấu trúc KiotViet anh gửi): nhà cung cấp, công nợ NCC từ nhập hàng / phiếu chi trả NCC, loại thu chi có cờ hạch toán KQKD. Dữ liệu giả. */
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { freshDb, TEST_DB_URL } from '../../../test-kit/db.js';
import { hashPassword } from '../../platform/index.js';

describe.skipIf(!TEST_DB_URL)('W39: nhà cung cấp, loại thu chi', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let base: string;
  let env: Awaited<ReturnType<typeof freshDb>>;
  let token = '';
  let wh = '';
  let supId = '';

  beforeAll(async () => {
    env = await freshDb();
    pool = env.pool;
    process.env.DATABASE_URL = TEST_DB_URL;
    process.env.AUTH_SECRET = 's'.repeat(40);
    const u = await pool.query(`insert into users (username, full_name, password_hash, must_change_password) values ('chu', 'Chủ giả', $1, false) returning id`, [await hashPassword('matkhau-gia-1')]);
    await pool.query(`insert into user_branch_roles select $1, $2, id from roles where code = 'owner'`, [u.rows[0].id, env.hb.branchId]);
    wh = env.hb.mainWarehouseId;
    const company = (await pool.query(`select company_id from branches where id = $1`, [env.hb.branchId])).rows[0].company_id;
    await pool.query(`insert into items (company_id, kind, product_code, name, tracking, source, uom) values ($1, 'external', 'NG-W39-A', 'Dầu nhớt giả W39', 'qty', 'manual', 'Chai')`, [company]);
    const { AppModule } = await import('../../../app.module.js');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost') + '/api/v1';
    const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'chu', password: 'matkhau-gia-1' }) });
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

  it('tạo NCC: mã tự sinh, SĐT / mã không trùng, sửa được', async () => {
    const a = await call('POST', '/suppliers', { name: 'Công ty dầu nhớt giả', phone: '0911000001', groupName: 'Dầu nhớt', taxCode: '0100000001' });
    expect(a.status).toBe(201);
    expect(a.body.code).toMatch(/^NCC\d{6}$/);
    supId = a.body.id;
    expect((await call('POST', '/suppliers', { name: 'NCC trùng SĐT', phone: '0911000001' })).body.code).toBe('SUPPLIER_PHONE_TAKEN');
    expect((await call('POST', '/suppliers', { name: 'NCC trùng mã', code: a.body.code })).body.code).toBe('SUPPLIER_CODE_TAKEN');
    expect((await call('POST', '/suppliers', { name: 'NCC sai SĐT', phone: '123' })).status).toBe(400);
    const e = await call('PUT', `/suppliers/${supId}`, { name: 'Công ty dầu nhớt giả (đổi)', phone: '0911000001', note: 'Giao thứ 3' });
    expect(e.body.name).toBe('Công ty dầu nhớt giả (đổi)');
  });

  it('nhập hàng chọn NCC: nợ NCC tăng; phiếu chi trả NCC: nợ giảm, không trả quá nợ', async () => {
    const m = await call('POST', '/receiving/manual', { warehouseId: wh, supplier: 'bất kỳ', supplierId: supId, lines: [{ productCode: 'NG-W39-A', qty: '10', unitCost: '50000' }] }, randomUUID());
    expect(m.status).toBe(201);
    let s = (await call('GET', '/suppliers')).body.find((x: any) => x.id === supId);
    expect(s).toMatchObject({ debt: '500000', totalBought: '500000', name: 'Công ty dầu nhớt giả (đổi)' });
    const rc = (await call('GET', '/receiving/receipts')).body[0];
    expect(rc.supplier).toBe('Công ty dầu nhớt giả (đổi)');
    // Ca thu ngân để chi tiền mặt; chi bằng chuyển khoản thì không cần tiền trong két.
    await call('POST', '/cash/shifts', { openingCash: '0' }, randomUUID());
    const over = await call('POST', '/cash/vouchers', { kind: 'supplier_pay', supplierId: supId, method: 'bank', amount: '600000', bankRef: 'CKGIA001' }, randomUUID());
    expect(over.body.code).toBe('SUPPLIER_OVERPAID');
    const pay = await call('POST', '/cash/vouchers', { kind: 'supplier_pay', supplierId: supId, method: 'bank', amount: '200000', bankRef: 'CKGIA002' }, randomUUID());
    expect(pay.status).toBe(201);
    s = (await call('GET', '/suppliers')).body.find((x: any) => x.id === supId);
    expect(s.debt).toBe('300000');
    const led = (await call('GET', `/suppliers/${supId}/ledger`)).body;
    expect(led.map((l: any) => [l.docType, l.amount, l.balance])).toEqual([
      ['GRN', '500000', '500000'],
      ['PC', '-200000', '300000'],
    ]);
  });

  // Kiểm tra 14/12 (vòng 20): hủy phiếu nhập đã trả tiền NCC bị chặn (trước: nợ NCC thành âm, không có cách thu lại); Tổng mua không tính phiếu đã hủy.
  it('hủy phiếu nhập: đã trả tiền NCC thì chặn; phiếu chưa trả hủy được và Tổng mua giảm theo', async () => {
    const first = (await call('GET', '/receiving/receipts')).body[0].id;
    const m2 = await call('POST', '/receiving/manual', { warehouseId: wh, supplier: 'bất kỳ', supplierId: supId, lines: [{ productCode: 'NG-W39-A', qty: '2', unitCost: '90000' }] }, randomUUID());
    expect(m2.status).toBe(201);
    let s = (await call('GET', '/suppliers')).body.find((x: any) => x.id === supId);
    expect([s.debt, s.totalBought]).toEqual(['480000', '680000']);
    const last = async () => (await call('GET', '/catalog/products?q=NG-W39-A')).body.rows.find((x: any) => x.productCode === 'NG-W39-A').lastCost;
    expect(await last()).toBe('90000');
    // Nợ còn 480.000, phiếu đầu 500.000: hủy thì NCC nợ ngược 100.000 → chặn.
    const no = await call('POST', `/receiving/receipts/${first}/cancel`, { reason: 'thử hủy phiếu đã trả tiền' }, randomUUID());
    expect([no.status, no.body.code]).toEqual([409, 'RECEIPT_SUPPLIER_PAID']);
    const ok = await call('POST', `/receiving/receipts/${m2.body.receipt.id}/cancel`, { reason: 'nhập nhầm' }, randomUUID());
    expect(ok.status).toBe(201);
    s = (await call('GET', '/suppliers')).body.find((x: any) => x.id === supId);
    expect([s.debt, s.totalBought]).toEqual(['300000', '500000']);
    // Vòng 21: giá nhập gần nhất không lấy từ phiếu đã hủy.
    expect(await last()).toBe('50000');
  });

  it('loại thu chi: mặc định có sẵn, tạo nhanh, đúng chiều, sổ quỹ hiện loại và cờ hạch toán', async () => {
    const cats = (await call('GET', '/cash/categories')).body;
    expect(cats.find((c: any) => c.defaultFor === 'supplier_pay')).toMatchObject({ direction: 'out', affectPnl: false });
    const thu = await call('POST', '/cash/categories', { direction: 'in', name: 'Thu thanh lý giả', affectPnl: true });
    expect(thu.status).toBe(201);
    expect((await call('POST', '/cash/categories', { direction: 'in', name: 'Thu thanh lý giả' })).body.code).toBe('CATEGORY_TAKEN');
    const wrong = await call('POST', '/cash/vouchers', { kind: 'expense', categoryId: thu.body.id, method: 'bank', amount: '1000', bankRef: 'CKGIA003', note: 'Chi giả' }, randomUUID());
    expect(wrong.body.code).toBe('CATEGORY_WRONG_DIRECTION');
    const ok = await call('POST', '/cash/vouchers', { kind: 'other_in', categoryId: thu.body.id, method: 'bank', amount: '150000', bankRef: 'CKGIA004', note: 'Bán phế liệu giả' }, randomUUID());
    expect(ok.status).toBe(201);
    const book = (await call('GET', '/cash/book?account=bank&from=2000-01-01&to=2100-01-01')).body;
    const line = book.lines.find((l: any) => l.docNo === ok.body.docNo);
    expect(line).toMatchObject({ categoryName: 'Thu thanh lý giả', affectPnl: true, kind: 'other_in', bankRef: 'CKGIA004', amount: '150000' });
    const sup = book.lines.find((l: any) => l.categoryName === 'Chi trả nhà cung cấp');
    expect(sup).toMatchObject({ affectPnl: false, partyName: 'Công ty dầu nhớt giả (đổi)' });
  });

  it('khách hàng: người phụ trách, Facebook; lọc theo người phụ trách', async () => {
    const me = (await pool.query(`select id from users where username = 'chu'`)).rows[0].id;
    const c = await call('POST', '/customers', { name: 'Khách giả W39', phone: '0922000001', ownerUserId: me, facebook: 'fb.com/khach.gia' });
    expect(c.status).toBe(201);
    await call('POST', '/customers', { name: 'Khách giả W39 khác', phone: '0922000002' });
    const mine = (await call('GET', `/customers/list?owner=${me}`)).body;
    expect(mine.map((x: any) => [x.name, x.ownerName])).toEqual([['Khách giả W39', 'Chủ giả']]);
    expect((await call('GET', '/customers/list?owner=-')).body.map((x: any) => x.name)).toContain('Khách giả W39 khác');
    expect((await call('GET', '/customers/list?q=khach.gia')).body.map((x: any) => x.name)).toEqual(['Khách giả W39']);
  });
});
