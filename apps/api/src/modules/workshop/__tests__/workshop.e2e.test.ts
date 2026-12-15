/** T10 qua HTTP thật: gói mẫu, lập lệnh, báo giá, xuất phụ tùng theo lệnh (chặn ngoài lệnh), trả thừa, đóng lệnh thu tiền, bảng chép DMS. */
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

const VIN = 'RPXV6AAA000000009';

describe.skipIf(!TEST_DB_URL)('T10: xưởng W1', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let base: string;
  let env: Awaited<ReturnType<typeof freshDb>>;
  const tokens: Record<string, string> = {};
  let wh = '';
  let customerId = '';
  let roId = '';

  beforeAll(async () => {
    env = await freshDb();
    pool = env.pool;
    process.env.DATABASE_URL = TEST_DB_URL;
    process.env.AUTH_SECRET = 's'.repeat(40);
    const h = await hashPassword('matkhau-gia-1');
    for (const [user, role] of [
      ['covngia', 'service_advisor'],
      ['thukhogia', 'warehouse'],
      ['thungangia', 'cashier'],
      ['quanlygia', 'manager'],
    ]) {
      const u = await pool.query(`insert into users (username, full_name, password_hash, must_change_password) values ($1, $1, $2, false) returning id`, [user, h]);
      await pool.query(`insert into user_branch_roles select $1, $2, id from roles where code = $3`, [u.rows[0].id, env.hb.branchId, role]);
    }
    await pool.query(`update roles set permissions = permissions || '{workshop.parts.issue}' where code = 'manager'`);
    await pool.query(`update roles set permissions = array_append(permissions, 'workshop.tech') where code = 'service_advisor' and not 'workshop.tech' = any(permissions)`);
    wh = (await pool.query(`select id from warehouses where branch_id = $1 and kind = 'main'`, [env.hb.branchId])).rows[0].id;
    const company = (await pool.query(`select company_id from branches where id = $1`, [env.hb.branchId])).rows[0].company_id;
    for (const [code, kind, price] of [
      ['PT-MA-PHANH', 'part', '200000'],
      ['PT-LOC', 'part', '50000'],
      ['PT-GUONG', 'part', '80000'],
      ['CV-BD', 'labor', '100000'],
    ]) {
      const it = await pool.query(`insert into items (company_id, kind, product_code, name, tracking, source) values ($1, $2, $3, $3, $4, 'manual') returning id`, [company, kind, code, kind === 'labor' ? 'none' : 'qty']);
      await pool.query(`insert into item_prices (item_id, kind, price, effective_from, source) values ($1, 'retail', $2, now() - interval '1 day', 'manual')`, [it.rows[0].id, price]);
    }
    // Xe giao 2 tháng trước (theo file DMS) → còn hạn bảo hành.
    await pool.query(`insert into dms_sales_orders (dms_so_code, branch_id, dms_status, model, vin, delivered_at) values ('SOGIA1', $1, 'Đã giao xe', 'EH9M', $2, now() - interval '60 days')`, [env.hb.branchId, VIN]);
    customerId = (await pool.query(`insert into customers (company_id, name, phone) values ($1, 'Khách Xưởng Giả', '0900000002') returning id`, [company])).rows[0].id;
    await new PostingEngine(env.db).post({
      id: randomUUID(),
      docType: 'OB',
      branchId: env.hb.branchId,
      createdBy: null,
      money: [],
      stock: [
        { warehouseId: wh, itemKind: 'part', productCode: 'PT-MA-PHANH', qty: new Decimal(10), value: new Decimal(1_000_000) },
        { warehouseId: wh, itemKind: 'part', productCode: 'PT-LOC', qty: new Decimal(5), value: new Decimal(150_000) },
        { warehouseId: wh, itemKind: 'part', productCode: 'PT-GUONG', qty: new Decimal(2), value: new Decimal(100_000) },
      ],
    });
    const { AppModule } = await import('../../../app.module.js');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost') + '/api/v1';
    for (const n of ['covngia', 'thukhogia', 'thungangia', 'quanlygia']) {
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
  const ro = (p = '') => `/workshop/repair-orders/${roId}${p}`;

  it('gói mẫu + lập lệnh: giá tự ra, phần khách trả; chưa đồng ý báo giá thì không xuất phụ tùng', async () => {
    expect((await call('quanlygia', 'POST', '/workshop/templates', { code: 'BD1', name: 'Bảo dưỡng lần 1', lines: [{ lineType: 'labor', productCode: 'CV-BD', qty: '1' }, { lineType: 'part', productCode: 'PT-LOC', qty: '1' }] })).status).toBe(201);
    roId = randomUUID();
    const r = await call(
      'covngia',
      'POST',
      '/workshop/repair-orders',
      { vin: VIN.toLowerCase(), plateNo: '28a-000.01', customerId, odometer: 1200, serviceType: 'Bảo dưỡng', templateCode: 'BD1', lines: [{ lineType: 'part', productCode: 'PT-MA-PHANH', qty: '2' }, { lineType: 'part', productCode: 'PT-LOC', qty: '1', payType: 'warranty' }] },
      roId,
    );
    expect(r.status).toBe(201);
    expect([r.body.ro.vin, r.body.ro.roNo.slice(0, 10), r.body.ro.customerTotal, r.body.ro.status]).toEqual([VIN, 'RO-N64703-', '550000', 'draft']);
    expect((await call('thukhogia', 'POST', ro('/issue'), { warehouseId: wh, lines: [{ productCode: 'PT-MA-PHANH', qty: '1' }] }, randomUUID())).body.code).toBe('RO_NOT_RELEASED');
    expect((await call('covngia', 'POST', ro('/quote'))).body.status).toBe('quoted');
    expect((await call('covngia', 'POST', ro('/release'))).body.status).toBe('in_progress');
    const copy = (await call('covngia', 'GET', ro('/dms-copy?stage=open'))).body;
    expect(copy.head.find((f: any) => f.key === 'vin').value).toBe(VIN);
    expect(copy.lines.map((l: any[]) => [l.find((f) => f.key === 'itemCode').value, l.find((f) => f.key === 'payType').value])).toEqual([
      ['CV-BD', 'Khách hàng'],
      ['PT-LOC', 'Khách hàng'],
      ['PT-MA-PHANH', 'Khách hàng'],
      ['PT-LOC', 'Bảo hành'],
    ]);
  });

  it('xuất theo lệnh: vượt số lượng / mã ngoài lệnh chỉ quản lý; gửi lại không xuất 2 lần', async () => {
    expect((await call('thukhogia', 'POST', ro('/issue'), { warehouseId: wh, lines: [{ productCode: 'PT-MA-PHANH', qty: '3' }] }, randomUUID())).body.code).toBe('RO_ISSUE_OVER_QTY');
    expect((await call('thukhogia', 'POST', ro('/issue'), { warehouseId: wh, lines: [{ productCode: 'PT-GUONG', qty: '1' }] }, randomUUID())).body.code).toBe('RO_ISSUE_NOT_ON_RO');
    expect((await call('quanlygia', 'POST', ro('/issue'), { warehouseId: wh, lines: [{ productCode: 'PT-GUONG', qty: '1' }] }, randomUUID())).status).toBe(201);
    const key = randomUUID();
    const r = await call('thukhogia', 'POST', ro('/issue'), { warehouseId: wh, lines: [{ productCode: 'PT-MA-PHANH', qty: '2' }, { productCode: 'PT-LOC', qty: '2' }] }, key);
    expect([r.status, r.body.docNo.slice(0, 3)]).toEqual([201, 'XL-']);
    expect((await call('thukhogia', 'POST', ro('/issue'), { warehouseId: wh, lines: [{ productCode: 'PT-MA-PHANH', qty: '2' }, { productCode: 'PT-LOC', qty: '2' }] }, key)).body.duplicate).toBe(true);
    // QA 14/12 vòng 3: cùng khóa mà nội dung khác → 409, không trả "đã xuất".
    expect((await call('thukhogia', 'POST', ro('/issue'), { warehouseId: wh, lines: [{ productCode: 'PT-MA-PHANH', qty: '2' }] }, key)).body.code).toBe('IDEMPOTENCY_CONFLICT');
    // 2 má phanh × 100.000 + 2 lọc × 30.000 + 1 gương 50.000
    expect(await acct('wip_service')).toBe('310000');
    const v = (await call('covngia', 'GET', ro())).body;
    expect(v.customerTotal).toBe('630000');
    expect(v.lines.find((l: any) => l.productCode === 'PT-GUONG').approvedBy).toBeTruthy();
  });

  it('bớt dòng đã xuất phải trả trước; đóng lệnh chặn khi xuất − trả khác số dùng', async () => {
    const lines = (phanh: string) => [
      { lineType: 'labor', productCode: 'CV-BD', qty: '1' },
      { lineType: 'part', productCode: 'PT-LOC', qty: '1' },
      { lineType: 'part', productCode: 'PT-MA-PHANH', qty: phanh },
      { lineType: 'part', productCode: 'PT-LOC', qty: '1', payType: 'warranty' },
      { lineType: 'part', productCode: 'PT-GUONG', qty: '1' },
    ];
    expect((await call('covngia', 'PUT', ro('/lines'), { lines: lines('1') })).body.code).toBe('RO_LINE_HAS_PARTS');
    expect((await call('thukhogia', 'POST', ro('/return'), { warehouseId: wh, lines: [{ productCode: 'PT-MA-PHANH', qty: '3' }] }, randomUUID())).body.code).toBe('RO_RETURN_TOO_MUCH');
    expect((await call('thukhogia', 'POST', ro('/return'), { warehouseId: wh, lines: [{ productCode: 'PT-MA-PHANH', qty: '1' }] }, randomUUID())).body.docNo.slice(0, 3)).toBe('TL-');
    expect(await acct('wip_service')).toBe('210000');
    await call('thungangia', 'POST', '/cash/shifts', { openingCash: '0' }, randomUUID());
    expect((await call('thungangia', 'POST', ro('/close'), { payments: [] }, randomUUID())).body.code).toBe('RO_PARTS_MISMATCH');
    const set = await call('covngia', 'PUT', ro('/lines'), { lines: lines('1') });
    expect([set.status, set.body.customerTotal, set.body.canClose]).toEqual([200, '430000', true]);
    // Sửa dòng lệnh phải để lại vết chi tiết: dòng nào, giá bao nhiêu, trước và sau.
    const au = (await pool.query(`select before, after from audit_log where action = 'set_lines' and entity_id = $1 order by at desc limit 1`, [roId])).rows[0];
    expect(Number(au.after.lines.find((l: any) => l.code === 'PT-MA-PHANH').qty)).toBe(1);
    expect(au.before.lines.find((l: any) => l.code === 'PT-MA-PHANH')).toBeTruthy();
    expect((await call('covngia', 'POST', ro('/tech'), { action: 'start', photos: ['anh-gia.jpg'] })).status).toBe(201);
    const jobs = (await call('covngia', 'GET', '/workshop/tech/jobs')).body;
    expect(jobs.find((j: any) => j.id === roId)?.myLast).toBe('start');
    expect((await call('thukhogia', 'GET', '/workshop/parts/jobs')).body.map((j: any) => j.id)).toContain(roId);
    expect((await call('thungangia', 'GET', '/workshop/tech/jobs')).status).toBe(403);
    expect((await call('thungangia', 'POST', ro('/close'), { payments: [] }, randomUUID())).body.code).toBe('RO_WTY_SCRAP_MISSING');
    const wl = set.body.lines.find((l: any) => l.payType === 'warranty');
    expect((await call('covngia', 'POST', ro('/warranty-parts'), { lineId: wl.id, oldSerial: 'loc-cu-01', newSerial: 'LOC-MOI-01', faultCode: 'HH01', photos: ['loc-cu.jpg'] }, randomUUID())).status).toBe(201);
  });

  it('đóng lệnh: thu vào ca, khách nợ phần còn lại, doanh thu xưởng, giá vốn theo Phân loại TT', async () => {
    expect((await call('thungangia', 'POST', ro('/close'), { payments: [{ method: 'cash', amount: '500000' }] }, randomUUID())).body.code).toBe('PAID_TOO_MUCH');
    const key = randomUUID();
    // Khách nợ 30.000: thu ngân xin duyệt, quản lý duyệt rồi mới đóng được.
    const need = await call('thungangia', 'POST', ro('/close'), { payments: [{ method: 'cash', amount: '400000' }] }, key);
    expect([need.status, need.body.code, need.body.approval?.amount]).toEqual([403, 'DEBT_NEEDS_APPROVAL', '30000']);
    const ask = await call('thungangia', 'POST', '/approvals/requests', need.body.approval, randomUUID());
    await call('quanlygia', 'POST', `/approvals/requests/${ask.body.id}/decision`, { approve: true });
    const r = await call('thungangia', 'POST', ro('/close'), { payments: [{ method: 'cash', amount: '400000' }], approvalId: ask.body.id }, key);
    expect([r.status, r.body.ro.status, r.body.ro.debt, r.body.docNo.slice(0, 3)]).toEqual([201, 'closed', '30000', 'DV-']);
    expect((await call('thungangia', 'POST', ro('/close'), { payments: [{ method: 'cash', amount: '400000' }] }, key)).body.duplicate).toBe(true);
    // 100.000 + 50.000 + 200.000 + 80.000 gồm thuế 10%
    expect([await acct('revenue_service'), await acct('vat_output'), await acct('cogs'), await acct('wty_pending'), await acct('wip_service'), await acct('ar_customer')]).toEqual([
      '-390909',
      '-39091',
      '180000',
      '30000',
      '0',
      '30000',
    ]);
    const back = (await call('covngia', 'GET', ro('/dms-copy?stage=return'))).body;
    const phanh = back.lines.find((l: any[]) => l.find((f) => f.key === 'itemCode').value === 'PT-MA-PHANH');
    expect([phanh.find((f: any) => f.key === 'qtyIssued').value, phanh.find((f: any) => f.key === 'qtyReturned').value, back.totals[0].value, back.hasWarranty]).toEqual(['2', '1', '430000', true]);
    expect((await call('covngia', 'POST', ro('/cancel'), { reason: 'thử' })).body.code).toBe('RO_CLOSED');
  });

  it('tiếp nhận lần sau: quét số khung ra khách cũ, lịch sử, km lần trước', async () => {
    const r = (await call('covngia', 'GET', `/workshop/reception?q=${VIN}`)).body;
    expect([r.customer.id, r.history.length, r.lastOdometer, r.plateNo]).toEqual([customerId, 1, 1200, '28A-000.01']);
    const st = (await pool.query(`select product_code, sum(qty)::text q from stock_ledger group by 1 order by 1`)).rows;
    expect(st).toEqual([
      { product_code: 'PT-GUONG', q: '1.000' },
      { product_code: 'PT-LOC', q: '4.000' }, // 3 ở kho chính + 1 phụ tùng cũ ở kho xác
      { product_code: 'PT-MA-PHANH', q: '9.000' },
    ]);
  });
});
