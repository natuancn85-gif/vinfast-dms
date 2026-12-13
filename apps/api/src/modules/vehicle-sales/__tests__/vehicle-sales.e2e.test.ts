/** T08 qua HTTP thật: quét CCCD, chốt đơn + cọc, bảng chép DMS, ghép số khung, duyệt ưu đãi, thu đủ, giao xe, file DMS về, hủy hoàn cọc. */
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import ExcelJS from 'exceljs';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { screenByCode } from '@vin/dms';
import { Decimal, dmsLabel, type DmsFieldKey } from '@vin/shared';
import { freshDb, TEST_DB_URL } from '../../../test-kit/db.js';
import { PostingEngine } from '../../ledger/index.js';
import { hashPassword } from '../../platform/index.js';

const VIN1 = 'RPXV6AAA000000001';
const VIN2 = 'RPXV6AAA000000002';
const VIN3 = 'RNMV6BBB000000003';
// Dữ liệu giả, không phải người thật.
const QR = '001099000001|123456789|Nguyễn Văn Giả|01021990|Nam|Thôn Một, Xã Hai, Huyện Ba, Tỉnh Bốn|15082021';

describe.skipIf(!TEST_DB_URL)('T08: bán xe', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let base: string;
  let env: Awaited<ReturnType<typeof freshDb>>;
  const tokens: Record<string, string> = {};
  let customerId = '';
  let sale1 = '';
  let sale2 = '';

  beforeAll(async () => {
    env = await freshDb();
    pool = env.pool;
    process.env.DATABASE_URL = TEST_DB_URL;
    process.env.AUTH_SECRET = 's'.repeat(40);
    const h = await hashPassword('matkhau-gia-1');
    for (const [user, role] of [
      ['tvbhgia', 'sales'],
      ['quanlygia', 'manager'],
    ]) {
      const u = await pool.query(`insert into users (username, full_name, password_hash, must_change_password) values ($1, $1, $2, false) returning id`, [user, h]);
      await pool.query(`insert into user_branch_roles select $1, $2, id from roles where code = $3`, [u.rows[0].id, env.hb.branchId, role]);
    }
    await pool.query(`update roles set permissions = permissions || '{cash.collect}' where code = 'sales'`);
    await pool.query(`update roles set permissions = permissions || '{cash.collect,sales.manage}' where code = 'manager'`);
    await pool.query(`update branches set dms_alerts_from = '2026-01-01' where id = $1`, [env.hb.branchId]);
    const wh = (await pool.query(`select id from warehouses where branch_id = $1 and kind = 'main'`, [env.hb.branchId])).rows[0].id;
    const company = (await pool.query(`select company_id from branches where id = $1`, [env.hb.branchId])).rows[0].company_id;
    for (const [code, kind, price] of [
      ['EH9M_2026_BLK', 'vehicle', '30000000'],
      ['EH9X_2026_RED', 'vehicle', '40000000'],
      ['PIN-MAX-01', 'battery', '6000000'],
    ]) {
      const it = await pool.query(`insert into items (company_id, kind, product_code, name, tracking, source) values ($1, $2, $3, $3, 'serial', 'manual') returning id`, [company, kind, code]);
      await pool.query(`insert into item_prices (item_id, kind, price, effective_from, source) values ($1, 'retail', $2, now() - interval '10 days', 'manual')`, [it.rows[0].id, price]);
    }
    await new PostingEngine(env.db).post({
      id: randomUUID(),
      docType: 'OB',
      branchId: env.hb.branchId,
      createdBy: null,
      money: [],
      stock: [
        { warehouseId: wh, itemKind: 'vehicle', productCode: 'EH9M_2026_BLK', serial: VIN1, qty: new Decimal(1), value: new Decimal(25_000_000) },
        { warehouseId: wh, itemKind: 'vehicle', productCode: 'EH9M_2026_BLK', serial: VIN2, qty: new Decimal(1), value: new Decimal(25_000_000) },
        { warehouseId: wh, itemKind: 'vehicle', productCode: 'EH9X_2026_RED', serial: VIN3, qty: new Decimal(1), value: new Decimal(33_000_000) },
      ],
    });
    const { AppModule } = await import('../../../app.module.js');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost') + '/api/v1';
    for (const n of ['tvbhgia', 'quanlygia']) {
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
  const acct = async (a: string) => (await pool.query(`select coalesce(sum(amount),0)::text s from money_ledger where account = $1`, [a])).rows[0].s;
  const alerts = async (code: string) => (await pool.query(`select coalesce(ref_id::text, dms_ref) r from alerts where code = $1 and resolved_at is null order by 1`, [code])).rows.map((r) => r.r);
  const order = (extra: object = {}) => ({ customerId, productCode: 'EH9M_2026_BLK', model: 'EH9M_2026', color: 'Đen', batteryService: 'Thuê 1 Pin', ...extra });

  it('quét QR CCCD: tự điền, địa chỉ 2 cấp; tạo khách; quét lại ra khách cũ', async () => {
    const s = await call('tvbhgia', 'POST', '/customers/cccd', { qr: QR });
    expect([s.body.info.name, s.body.info.birthDate, s.body.address.full, s.body.existing]).toEqual(['Nguyễn Văn Giả', '1990-02-01', 'Thôn Một, Xã Hai, Tỉnh Bốn', null]);
    expect((await call('tvbhgia', 'POST', '/customers/cccd', { qr: 'không phải cccd' })).body.code).toBe('CCCD_QR_INVALID');
    const c = await call('tvbhgia', 'POST', '/customers', { name: s.body.info.name, phone: '0900000001', idNo: s.body.info.idNo, birthDate: s.body.info.birthDate, gender: 'Nam', address: s.body.address.full });
    expect(c.status).toBe(201);
    customerId = c.body.id;
    expect((await call('tvbhgia', 'POST', '/customers/cccd', { qr: QR })).body.existing.id).toBe(customerId);
    expect((await call('tvbhgia', 'GET', '/customers?q=001099000001')).body.map((x: any) => x.id)).toEqual([customerId]);
    // W43 (người thử 09/12): gõ \ (hoặc % _) vào ô tìm khách: không lỗi máy chủ, % _ không thành ký tự đại diện.
    for (const q of ['\\', 'ab\\', '%', '_', '\\\\']) {
      const r = await call('tvbhgia', 'GET', `/customers?q=${encodeURIComponent(q)}`);
      expect([q, r.status]).toEqual([q, 200]);
      expect(r.body).toEqual([]);
    }
    expect((await call('tvbhgia', 'GET', `/customers/list?q=${encodeURIComponent('\\')}`)).status).toBe(200);
  });

  it('chốt đơn: giá xe + pin MAX − ưu đãi, thu cọc vào ca; gửi lại không tạo 2 đơn', async () => {
    const body = order({ batteryService: 'Mua pin', batteryProductCode: 'PIN-MAX-01', discount: '500000', dueDate: '2099-01-01', payments: [{ method: 'cash', amount: '5000000' }] });
    expect((await call('tvbhgia', 'POST', '/vehicle-sales', body, randomUUID())).body.code).toBe('SHIFT_NOT_OPEN');
    expect((await call('tvbhgia', 'POST', '/cash/shifts', { openingCash: '0' }, randomUUID())).status).toBe(201);
    sale1 = randomUUID();
    const r = await call('tvbhgia', 'POST', '/vehicle-sales', body, sale1);
    expect(r.status).toBe(201);
    expect([r.body.sale.total, r.body.sale.paid, r.body.sale.status, r.body.pendingApproval, r.body.paymentDocNo.slice(0, 3)]).toEqual(['35500000', '5000000', 'ordered', false, 'TX-']);
    expect((await call('tvbhgia', 'POST', '/vehicle-sales', body, sale1)).body.duplicate).toBe(true);
    expect((await call('tvbhgia', 'GET', `/customers/${customerId}`)).body.deposit).toBe('5000000');
    expect((await call('tvbhgia', 'POST', '/vehicle-sales', order({ priceDate: '2099-01-01' }), randomUUID())).body.code).toBe('PRICE_DATE_FUTURE');
    expect((await call('tvbhgia', 'POST', '/vehicle-sales', order({ productCode: 'PIN-MAX-01' }), randomUUID())).body.code).toBe('VEHICLE_ITEM_INVALID');
  });

  it('bảng chép sang DMS: 3 bước, tên ô theo Từ điển trường, thêm bước Bán pin', async () => {
    const c = (await call('tvbhgia', 'GET', `/vehicle-sales/${sale1}/dms-copy`)).body;
    expect(c.steps).toHaveLength(4);
    const get = (k: string) => c.steps.flatMap((s: any) => s.fields).find((f: any) => f.key === k);
    expect([get('customerPhone').label, get('customerPhone').value, get('customerIdNo').value, get('customerBirthDate').value, get('customerWard').value, get('customerProvince').value]).toEqual([
      'SĐT',
      '0900000001',
      '001099000001',
      '01/02/1990',
      'Xã Hai',
      'Tỉnh Bốn',
    ]);
    // W26: khai DMS giá bán xe cố định (xe + pin), chưa trừ ưu đãi 500.000; không khai ô ưu đãi.
    expect([get('totalAmount').value, get('deposit').value, get('batterySaleAmount').value, get('dealerDiscount')]).toEqual(['36000000', '5000000', '6000000', undefined]);
    const one = (await call('tvbhgia', 'GET', `/vehicle-sales/${sale1}`)).body;
    expect([one.id, one.customerPhone, one.due]).toEqual([sale1, '0900000001', '30500000']);
  });

  it('ghép số khung: đúng mã xe, không ghép 1 xe cho 2 đơn', async () => {
    expect((await call('tvbhgia', 'POST', `/vehicle-sales/${sale1}/vin`, { vin: VIN3 })).body.code).toBe('VIN_WRONG_MODEL');
    expect((await call('tvbhgia', 'POST', `/vehicle-sales/${sale1}/vin`, { vin: 'KHONGCOXE123' })).body.code).toBe('VIN_NOT_IN_STOCK');
    const r = await call('tvbhgia', 'POST', `/vehicle-sales/${sale1}/vin`, { vin: VIN1.toLowerCase() });
    expect([r.body.status, r.body.vin]).toEqual(['vin_matched', VIN1]);
    // Đơn 2: ưu đãi 2 triệu (> 5% của 30 triệu) → chờ duyệt; chốt cùng lúc với xe có sẵn.
    sale2 = randomUUID();
    expect((await call('tvbhgia', 'POST', '/vehicle-sales', order({ discount: '2000000', vin: VIN1 }), randomUUID())).body.code).toBe('VIN_TAKEN');
    const s2 = await call('tvbhgia', 'POST', '/vehicle-sales', order({ discount: '2000000', vin: VIN2, payments: [{ method: 'bank', amount: '3000000', ref: 'FT-GIA-001' }] }), sale2);
    expect([s2.body.sale.status, s2.body.pendingApproval]).toEqual(['vin_matched', true]);
  });

  it('giao xe: chặn khi chưa duyệt ưu đãi, chưa trả đủ; thu đủ → xuất kho, doanh thu, giá vốn', async () => {
    const ho = { checklist: ['Giấy tờ xe', 'Sạc', 'Hướng dẫn sử dụng'], photos: ['anh-gia-1.jpg'], signature: 'chu-ky-gia.png' };
    expect((await call('tvbhgia', 'POST', `/vehicle-sales/${sale2}/deliver`, ho, randomUUID())).body.code).toBe('VEHICLE_SALE_NEEDS_APPROVAL');
    expect((await call('tvbhgia', 'POST', `/vehicle-sales/${sale2}/approve`)).status).toBe(403);
    expect((await call('quanlygia', 'POST', `/vehicle-sales/${sale2}/approve`)).body.approvedBy).toBeTruthy();

    expect((await call('tvbhgia', 'POST', `/vehicle-sales/${sale1}/deliver`, ho, randomUUID())).body.code).toBe('VEHICLE_SALE_NOT_PAID');
    expect((await call('tvbhgia', 'POST', `/vehicle-sales/${sale1}/payments`, { payments: [{ method: 'bank', amount: '30500001', ref: 'FT-GIA-002' }] }, randomUUID())).body.code).toBe('PAID_TOO_MUCH');
    const payKey = randomUUID();
    expect((await call('tvbhgia', 'POST', `/vehicle-sales/${sale1}/payments`, { payments: [{ method: 'bank', amount: '30500000', ref: 'FT-GIA-002' }] }, payKey)).status).toBe(201);
    expect((await call('tvbhgia', 'POST', `/vehicle-sales/${sale1}/payments`, { payments: [{ method: 'bank', amount: '30500000', ref: 'FT-GIA-002' }] }, payKey)).body.duplicate).toBe(true);
    // Kiểm tra 13/12 (vòng 1, lỗi 6): đơn mua đứt pin mà chưa thấy pin của xe trong kho thì không giao được.
    expect((await call('tvbhgia', 'POST', `/vehicle-sales/${sale1}/deliver`, ho, randomUUID())).body.code).toBe('BATTERY_NOT_IN_STOCK');
    const whMain = (await pool.query(`select id, (select company_id from branches where id = $1) company from warehouses where branch_id = $1 and kind = 'main'`, [env.hb.branchId])).rows[0];
    await new PostingEngine(env.db).post({ id: randomUUID(), docType: 'OB', branchId: env.hb.branchId, createdBy: null, money: [], stock: [{ warehouseId: whMain.id, itemKind: 'battery', productCode: 'PIN-MAX-01', serial: 'PINGIA-BX-01', qty: new Decimal(1), value: new Decimal(0) }] });
    await pool.query(`insert into serial_units (company_id, kind, serial, product_code, battery_serials) values ($1, 'vehicle', $2, 'EH9M_2026_BLK', '{PINGIA-BX-01}') on conflict (company_id, serial) do update set battery_serials = '{PINGIA-BX-01}'`, [whMain.company, VIN1]);
    const key = randomUUID();
    const d = await call('tvbhgia', 'POST', `/vehicle-sales/${sale1}/deliver`, ho, key);
    expect((await pool.query(`select coalesce(sum(qty),0)::int q from stock_ledger where serial = 'PINGIA-BX-01'`)).rows[0].q).toBe(0);
    expect([d.status, d.body.sale.status, d.body.docNo.slice(0, 3), d.body.sale.cost]).toEqual([201, 'delivered', 'BX-', null]); // W42: tư vấn bán hàng không tick «giá vốn»
    expect((await call('tvbhgia', 'POST', `/vehicle-sales/${sale1}/deliver`, ho, key)).body.duplicate).toBe(true);
    // 35.500.000 gồm thuế 10%: doanh thu 32.272.727, thuế 3.227.273. Tiền cọc của khách về 0 (đơn 2 còn 3 triệu).
    expect([await acct('revenue_vehicle'), await acct('vat_output'), await acct('cogs'), await acct('customer_deposit')]).toEqual(['-32272727', '-3227273', '25000000', '-3000000']);
    const st = (await pool.query(`select coalesce(sum(qty),0)::int q from stock_ledger where serial = $1`, [VIN1])).rows[0].q;
    expect(st).toBe(0);
  });

  it('file Đơn hàng XMĐ & Pin về: ghép theo số khung, điền Mã đơn hàng; báo lệch và đơn DMS chưa có trên PM', async () => {
    const screen = screenByCode('sales_orders_scooter')!;
    const now = new Date();
    const dd = `${String(now.getDate()).padStart(2, '0')}/${String(now.getMonth() + 1).padStart(2, '0')}/${now.getFullYear()}`;
    const row = (v: Partial<Record<DmsFieldKey, string>>) => screen.fields.map((f) => v[f.key as DmsFieldKey] ?? '');
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Sheet1');
    ws.addRow(screen.fields.map((f) => dmsLabel(f.key as DmsFieldKey)));
    ws.addRow(row({ dealerCode: 'N64703', dmsSoCode: 'N64703VSO26120001', dmsStatus: 'Đã giao xe', createdAt: `${dd} 08:00`, customerPhone: '0900000001', model: 'EH9M_2026', vin: VIN1, batteryService: 'Mua pin', totalAmount: '36.000.000', invoicedAt: dd, deliveredAt: dd }));
    ws.addRow(row({ dealerCode: 'N64703', dmsSoCode: 'N64703VSO26120002', dmsStatus: 'Mới', createdAt: `${dd} 09:00`, customerPhone: '0900000001', model: 'EH9M_2026', vin: VIN2, batteryService: 'Thuê 1 Pin', totalAmount: '27.000.000' }));
    ws.addRow(row({ dealerCode: 'N64703', dmsSoCode: 'N64703VSO26120003', dmsStatus: 'Mới', createdAt: `${dd} 10:00`, customerPhone: '0900000099', model: 'EH9M_2026', batteryService: 'Thuê 1 Pin', totalAmount: '30.000.000' }));
    const fd = new FormData();
    fd.append('file', new Blob([(await wb.xlsx.writeBuffer()) as ArrayBuffer]), 'sales_orders_scooter_N64703_GIA.xlsx');
    const r = await fetch(`${base}/dms-imports`, { method: 'POST', headers: { authorization: `Bearer ${tokens.quanlygia}`, 'x-branch-id': env.hb.branchId }, body: fd });
    const j = (await r.json()) as any;
    expect([r.status, j.screen, j.linked, j.errorRows]).toEqual([201, 'sales_orders_scooter', 2, []]);
    const list = (await call('tvbhgia', 'GET', '/vehicle-sales')).body;
    const s1 = list.find((x: any) => x.id === sale1);
    expect([s1.dmsSoCode, s1.dmsStatus, !!s1.dmsInvoicedAt]).toEqual(['N64703VSO26120001', 'Đã giao xe', true]);
    expect(await alerts('SALE_DMS_MISMATCH')).toEqual([sale2]); // PM giá bán cố định khác DMS 27.000.000
    expect(await alerts('DMS_SALE_NOT_IN_APP')).toEqual(['N64703VSO26120003']);
  });

  it('hủy đơn chưa giao: hoàn tiền ra ca người hủy, xe được ghép cho đơn khác', async () => {
    expect((await call('quanlygia', 'POST', `/vehicle-sales/${sale1}/cancel`, { reason: 'thử', refund: true }, randomUUID())).body.code).toBe('VEHICLE_SALE_DELIVERED');
    expect((await call('quanlygia', 'POST', `/vehicle-sales/${sale2}/cancel`, { reason: 'khách đổi ý', refund: true, refundBankRef: 'FT26HOANXE01' }, randomUUID())).body.code).toBe('SHIFT_NOT_OPEN');
    await call('quanlygia', 'POST', '/cash/shifts', { openingCash: '0' }, randomUUID());
    // W22: hoàn qua chuyển khoản phải có mã giao dịch chuyển trả; bấm lại cùng khóa → kết quả cũ.
    expect((await call('quanlygia', 'POST', `/vehicle-sales/${sale2}/cancel`, { reason: 'khách đổi ý', refund: true }, randomUUID())).body.code).toBe('REFUND_BANK_REF_REQUIRED');
    const ck = randomUUID();
    const c = await call('quanlygia', 'POST', `/vehicle-sales/${sale2}/cancel`, { reason: 'khách đổi ý', refund: true, refundBankRef: 'FT26HOANXE01' }, ck);
    expect((await call('quanlygia', 'POST', `/vehicle-sales/${sale2}/cancel`, { reason: 'khách đổi ý', refund: true, refundBankRef: 'FT26HOANXE01' }, ck)).body.duplicate).toBe(true);
    expect([c.body.sale.status, c.body.refundDocNo.slice(0, 3)]).toEqual(['cancelled', 'HX-']);
    expect(await acct('customer_deposit')).toBe('0');
    const out = (await pool.query(`select method, amount::text a from payments where source = 'vehicle_refund'`)).rows;
    expect(out).toEqual([{ method: 'bank', a: '3000000' }]);
    expect(await alerts('SALE_DMS_MISMATCH')).toEqual([]);
    const again = await call('tvbhgia', 'POST', '/vehicle-sales', order({ vin: VIN2 }), randomUUID());
    expect(again.body.sale.status).toBe('vin_matched');
  });
});
