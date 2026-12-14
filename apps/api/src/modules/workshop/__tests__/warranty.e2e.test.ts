/** T11 qua HTTP thật: kiểm hạn xe và hạng mục khi lập lệnh, quét phụ tùng cũ vào kho xác, hồ sơ ĐXBH tự gom, quyết định khi duyệt thiếu. */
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
import { syncWarrantyAlerts } from '../index.js';

const VIN_OK = 'RPXV6AAA000000011';
const VIN_OLD = 'RPXV6AAA000000012';
const VIN_NEW = 'RPXV6AAA000000013';

describe.skipIf(!TEST_DB_URL)('T11: bảo hành W1', () => {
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
      ['quanlygia', 'manager'],
      ['chugia', 'owner'],
    ]) {
      const u = await pool.query(`insert into users (username, full_name, password_hash, must_change_password) values ($1, $1, $2, false) returning id`, [user, h]);
      await pool.query(`insert into user_branch_roles select $1, $2, id from roles where code = $3`, [u.rows[0].id, env.hb.branchId, role]);
    }
    await pool.query(`update roles set permissions = permissions || '{workshop.parts.issue,workshop.ro.manage,workshop.tech,cash.collect}' where code = 'manager'`);
    await pool.query(`update roles set permissions = array_append(permissions, 'workshop.tech') where code = 'service_advisor' and not 'workshop.tech' = any(permissions)`);
    wh = env.hb.mainWarehouseId;
    const company = (await pool.query(`select company_id from branches where id = $1`, [env.hb.branchId])).rows[0].company_id;
    for (const [code, kind, name, price] of [
      ['PT-BMS', 'part', 'Bộ điều khiển pin', '1000000'],
      ['PT-MPT', 'part', 'Má phanh trước', '150000'],
      ['CV-THAY', 'labor', 'Công thay thế', '200000'],
    ]) {
      const it = await pool.query(`insert into items (company_id, kind, product_code, name, tracking, source) values ($1, $2, $3, $4, $5, 'manual') returning id`, [company, kind, code, name, kind === 'labor' ? 'none' : 'qty']);
      await pool.query(`insert into item_prices (item_id, kind, price, effective_from, source) values ($1, 'retail', $2, now() - interval '1 day', 'manual')`, [it.rows[0].id, price]);
    }
    await pool.query(
      `insert into dms_sales_orders (dms_so_code, branch_id, dms_status, model, product_code, vin, delivered_at) values
       ('SOGIA1', $1, 'Đã giao xe', 'EH9M', 'EH9M_2026', $2, now() - interval '60 days'),
       ('SOGIA2', $1, 'Đã giao xe', 'EH9M', 'EH9M_2022', $3, now() - interval '1200 days')`,
      [env.hb.branchId, VIN_OK, VIN_OLD],
    );
    customerId = (await pool.query(`insert into customers (company_id, name, phone) values ($1, 'Khách Bảo Hành Giả', '0900000003') returning id`, [company])).rows[0].id;
    await new PostingEngine(env.db).post({ id: randomUUID(), docType: 'OB', branchId: env.hb.branchId, createdBy: null, money: [], stock: [{ warehouseId: wh, itemKind: 'part', productCode: 'PT-BMS', qty: new Decimal(2), value: new Decimal(1_200_000) }] });
    const { AppModule } = await import('../../../app.module.js');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost') + '/api/v1';
    for (const n of ['covngia', 'quanlygia', 'chugia']) {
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
  const alerts = async (code: string) => (await pool.query(`select coalesce(ref_id::text, dms_ref) r from alerts where code = $1 and resolved_at is null`, [code])).rows.map((r) => r.r);
  const order = (vin: string, lines: unknown[]) => ({ vin, customerId, odometer: 500, lines });
  const sync = () => env.db.transaction((tx) => syncWarrantyAlerts(tx, env.hb.branchId, new Date()));

  it('hạn bảo hành theo ngày giao xe và chính sách mẫu xe', async () => {
    // Kiểm tra 13/12 (vòng 4, lỗi 4): thời hạn bảo hành chỉ chủ đại lý thêm / đổi; gửi lại y nguyên thì quản lý vẫn được.
    expect((await call('quanlygia', 'POST', '/workshop/warranty/policies', { modelPrefix: 'EH9M', months: 24, maxKm: 30000 })).body.code).toBe('NEEDS_OWNER_APPROVAL');
    expect((await call('chugia', 'POST', '/workshop/warranty/policies', { modelPrefix: 'EH9M', months: 24, maxKm: 30000 })).status).toBe(201);
    expect((await call('quanlygia', 'POST', '/workshop/warranty/policies', { modelPrefix: 'EH9M', months: 24, maxKm: 30000 })).status).toBe(201);
    expect((await call('quanlygia', 'POST', '/workshop/warranty/policies', { modelPrefix: 'EH9M', months: 240 })).status).toBe(403);
    expect((await call('covngia', 'GET', `/workshop/warranty/vehicles/${VIN_OK}?odometer=500`)).body.status).toBe('valid');
    expect((await call('covngia', 'GET', `/workshop/warranty/vehicles/${VIN_OK}?odometer=40000`)).body.status).toBe('expired');
    expect((await call('covngia', 'GET', `/workshop/warranty/vehicles/${VIN_OLD}`)).body.status).toBe('expired');
    expect((await call('covngia', 'GET', `/workshop/warranty/vehicles/${VIN_NEW}`)).body.status).toBe('unknown');
  });

  it('lập lệnh: xe hết hạn, hạng mục không bảo hành → chặn, chỉ quản lý duyệt (ghi lý do)', async () => {
    const wty = (code: string, type = 'part') => ({ lineType: type, productCode: code, qty: '1', payType: 'warranty' });
    expect((await call('covngia', 'POST', '/workshop/repair-orders', order(VIN_OLD, [wty('PT-BMS')]), randomUUID())).body.code).toBe('WTY_NEEDS_APPROVAL');
    expect((await call('covngia', 'POST', '/workshop/repair-orders', order(VIN_OK, [wty('PT-MPT')]), randomUUID())).body.code).toBe('WTY_ITEM_EXCLUDED');
    const ok = await call('quanlygia', 'POST', '/workshop/repair-orders', order(VIN_OLD, [wty('PT-BMS')]), randomUUID());
    expect(ok.status).toBe(201);
    const line = (await pool.query(`select wty_approved_by, wty_approval_reason from repair_order_lines where ro_id = $1`, [ok.body.ro.id])).rows[0];
    expect([!!line.wty_approved_by, line.wty_approval_reason]).toEqual([true, expect.stringContaining('hết hạn')]);
    await call('quanlygia', 'POST', `/workshop/repair-orders/${ok.body.ro.id}/cancel`, { reason: 'thử' });
    // lệnh chính: xe còn hạn
    roId = randomUUID();
    const r = await call('covngia', 'POST', '/workshop/repair-orders', order(VIN_OK, [wty('CV-THAY', 'labor'), wty('PT-BMS')]), roId);
    expect([r.status, r.body.ro.customerTotal]).toEqual([201, '0']);
  });

  it('quét phụ tùng cũ vào kho xác; hồ sơ ĐXBH tự gom, báo còn thiếu gì', async () => {
    await call('covngia', 'POST', `/workshop/repair-orders/${roId}/release`);
    expect((await call('quanlygia', 'POST', `/workshop/repair-orders/${roId}/issue`, { warehouseId: wh, lines: [{ productCode: 'PT-BMS', qty: '1' }] }, randomUUID())).status).toBe(201);
    const d1 = (await call('covngia', 'GET', `/workshop/repair-orders/${roId}/warranty-claim`)).body;
    expect([d1.ready, d1.missing]).toEqual([false, ['PT-BMS: còn 1 phụ tùng cũ chưa quét vào kho xác', 'mã hư hỏng', 'ảnh']]);
    const line = (await call('covngia', 'GET', `/workshop/repair-orders/${roId}`)).body.lines.find((l: any) => l.productCode === 'PT-BMS');
    const key = randomUUID();
    const p = await call('covngia', 'POST', `/workshop/repair-orders/${roId}/warranty-parts`, { lineId: line.id, oldSerial: 'bms-cu-01', newSerial: 'BMS-MOI-01', faultCode: 'E12', photos: ['bms-cu.jpg'] }, key);
    expect([p.status, p.body.docNo.slice(0, 3)]).toEqual([201, 'XC-']);
    expect((await call('covngia', 'POST', `/workshop/repair-orders/${roId}/warranty-parts`, { lineId: line.id, oldSerial: 'BMS-CU-02', faultCode: 'E12', photos: ['x.jpg'] }, randomUUID())).body.code).toBe('WTY_SCRAP_TOO_MANY');
    const d2 = (await call('covngia', 'GET', `/workshop/repair-orders/${roId}/warranty-claim`)).body;
    expect(d2.ready).toBe(true);
    expect(d2.totals.map((f: any) => [f.label, f.value])).toEqual([
      ['Số tiền công yêu cầu', '200000'],
      ['Số tiền phụ tùng yêu cầu', '1000000'],
      ['Tổng tiền yêu cầu', '1200000'],
    ]);
    expect(d2.parts[0].map((f: any) => f.value)).toEqual(['PT-BMS', 'BMS-MOI-01', 'BMS-CU-01', 'E12']);
    const scrap = (await pool.query(`select w.kind::text k, sum(s.qty)::text q from stock_ledger s join warehouses w on w.id = s.warehouse_id where s.serial = 'BMS-CU-01' group by 1`)).rows;
    expect(scrap).toEqual([{ k: 'scrap', q: '1.000' }]);
    // W43 (Gemini G3): sửa dòng lệnh sau khi đã quét phụ tùng cũ → giữ nguyên dòng (trước: lỗi 500 do khóa ngoại); bỏ dòng đó thì báo rõ.
    const wl = (q: string) => [
      { lineType: 'labor', productCode: 'CV-THAY', qty: '1', payType: 'warranty' },
      { lineType: 'part', productCode: 'PT-BMS', qty: q, payType: 'warranty' },
    ];
    const ed = await call('covngia', 'PUT', `/workshop/repair-orders/${roId}/lines`, { lines: wl('1') });
    expect(ed.status).toBe(200);
    const after = (await pool.query(`select l.id from wty_parts w join repair_order_lines l on l.id = w.ro_line_id where w.ro_id = $1`, [roId])).rows;
    expect(after.map((x: any) => x.id)).toEqual([line.id]);
    expect((await call('covngia', 'PUT', `/workshop/repair-orders/${roId}/lines`, { lines: wl('1').slice(0, 1) })).body.code).toMatch(/RO_LINE_HAS_(PARTS|WTY_PART)/);
  });

  it('đóng lệnh bảo hành: giá vốn chờ VinFast; chưa có ĐXBH → nhắc; duyệt thiếu → quản lý quyết đại lý chịu', async () => {
    await call('quanlygia', 'POST', '/cash/shifts', { openingCash: '0' }, randomUUID());
    // W43 (Gemini G3): lệnh chưa đóng → không chốt phần bị từ chối (giá vốn chưa vào "chờ VinFast", dòng còn đổi).
    await pool.query(`update repair_orders set dms_ro_no = 'LSCGIA1' where id = $1`, [roId]);
    await pool.query(
      `insert into dms_warranty_claims (dms_wc_no, branch_id, dms_status, dms_ro_no, vin, total_requested, approved_amount) values ('WCGIA0', $1, 'Từ chối', 'LSCGIA1', $2, 500000, 0)`,
      [env.hb.branchId, VIN_OK],
    );
    const early = await call('quanlygia', 'POST', '/workshop/warranty/decisions', { roId, dmsWcNo: 'WCGIA0', bearer: 'dealer', amount: '100000' }, randomUUID());
    expect([early.status, early.body.code]).toEqual([400, 'RO_NOT_CLOSED']);
    await pool.query(`delete from dms_warranty_claims where dms_wc_no = 'WCGIA0'`);
    const c = await call('quanlygia', 'POST', `/workshop/repair-orders/${roId}/close`, { payments: [] }, randomUUID());
    expect([c.status, c.body.ro.customerTotal]).toEqual([201, '0']);
    expect(await acct('wty_pending')).toBe('600000');
    await pool.query(`update repair_orders set dms_ro_no = 'LSCGIA1', closed_at = now() - interval '5 days' where id = $1`, [roId]);
    await sync();
    expect(await alerts('WTY_NO_CLAIM')).toEqual([roId]);
    await pool.query(
      `insert into dms_warranty_claims (dms_wc_no, branch_id, dms_status, dms_ro_no, vin, total_requested, approved_amount) values ('WCGIA1', $1, 'Đã duyệt', 'LSCGIA1', $2, 1200000, 1000000)`,
      [env.hb.branchId, VIN_OK],
    );
    await sync();
    expect([await alerts('WTY_NO_CLAIM'), await alerts('APV_WTY_DIFF')]).toEqual([[], [roId]]);
    const dec = { roId, dmsWcNo: 'WCGIA1', bearer: 'dealer', amount: '300000' };
    expect((await call('covngia', 'POST', '/workshop/warranty/decisions', dec, randomUUID())).status).toBe(403);
    expect((await call('quanlygia', 'POST', '/workshop/warranty/decisions', dec, randomUUID())).body.code).toBe('WTY_DECISION_AMOUNT');
    const r = await call('quanlygia', 'POST', '/workshop/warranty/decisions', { ...dec, amount: '200000' }, randomUUID());
    expect([r.status, r.body.docNo.slice(0, 3), r.body.decision.cost]).toEqual([201, 'QB-', '100000']);
    expect([await acct('dealer_expense'), await acct('wty_pending'), await alerts('APV_WTY_DIFF')]).toEqual(['100000', '500000', []]);
  });
});
