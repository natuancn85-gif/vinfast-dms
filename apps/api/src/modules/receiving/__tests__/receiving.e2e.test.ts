/** T05 qua HTTP thật: quét nhận xe, xe nhận tạm, nhận DO phụ tùng một chạm / sửa dòng lệch, hàng ngoài, cảnh báo. */
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { freshDb, TEST_DB_URL } from '../../../test-kit/db.js';
import { PostingEngine } from '../../ledger/index.js';
import { hashPassword } from '../../platform/index.js';
import { doMatcher } from '../index.js';

const FIX = join(import.meta.dirname, '../../../../../../packages/dms/fixtures');
const [V1, V2] = ['RPXV6AAA000000001', 'RPXV6AAA000000002'];
const STUB = 'RPXV6AAA000000099';
const DO_XE = '6000000001';
const DO_PT = '6000000002';

describe.skipIf(!TEST_DB_URL)('T05: nhận hàng theo đơn giao hàng', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let base: string;
  let env: Awaited<ReturnType<typeof freshDb>>;
  const tokens: Record<string, string> = {};
  const wh: Record<string, string> = {};
  let restReceipt = '';
  let manualReceipt = '';

  beforeAll(async () => {
    env = await freshDb();
    pool = env.pool;
    process.env.DATABASE_URL = TEST_DB_URL;
    process.env.AUTH_SECRET = 's'.repeat(40);
    const h = await hashPassword('matkhau-gia-1');
    const u = await pool.query(`insert into users (username, full_name, password_hash, must_change_password) values ('thukhogia', 'Thủ kho giả', $1, false) returning id`, [h]);
    await pool.query(`insert into user_branch_roles select $1, $2, id from roles where code = 'warehouse'`, [u.rows[0].id, env.hb.branchId]);
    const o = await pool.query(`insert into users (username, full_name, password_hash, must_change_password) values ('chugia', 'Chủ giả', $1, false) returning id`, [h]);
    await pool.query(`insert into user_branch_roles select $1, $2, id from roles where code = 'owner'`, [o.rows[0].id, env.hb.branchId]);
    for (const r of (await pool.query(`select w.id, w.kind, b.dms_dealer_code dc from warehouses w join branches b on b.id = w.branch_id`)).rows) wh[`${r.dc}:${r.kind}`] = r.id;
    await pool.query(`update branches set dms_alerts_from = '2026-01-01' where id = $1`, [env.hb.branchId]);

    const { AppModule } = await import('../../../app.module.js');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost') + '/api/v1';
    for (const n of ['thukhogia', 'chugia']) {
      const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: n, password: 'matkhau-gia-1' }) });
      tokens[n] = ((await r.json()) as { token: string }).token;
    }
    // File sáng: DO xe (3 xe), Kho Xe máy điện (số máy, pin). DO phụ tùng giả thêm thẳng vào bản sao.
    for (const s of ['delivery_orders', 'warehouse_scooters']) {
      const f = `${s}_N64703_GIA.xlsx`;
      const fd = new FormData();
      fd.append('file', new Blob([readFileSync(join(FIX, f))]), f);
      const r = await fetch(`${base}/dms-imports`, { method: 'POST', headers: { authorization: `Bearer ${tokens.chugia}`, 'x-branch-id': env.hb.branchId }, body: fd });
      expect(r.status).toBe(201);
    }
    await pool.query(
      `insert into dms_delivery_order_lines (branch_id, dms_do_no, line_key, category, product_code, product_name, uom, qty_delivered, wholesale_price, pgi_at)
       values ($1, $2, 'PTGIA000001||1', 'Phụ tùng xe máy điện', 'PTGIA000001', 'Phụ tùng giả 1', 'PC', 10, 12000, now() - interval '3 days'),
              ($1, $2, 'PTGIA000002||2', 'Phụ tùng xe máy điện', 'PTGIA000002', 'Phụ tùng giả 2', 'PC', 5, 30000, now() - interval '3 days')`,
      [env.hb.branchId, DO_PT],
    );
    await pool.query(`insert into items (company_id, kind, product_code, name, tracking, source) select company_id, 'external', 'NGOAI-MU-01', 'Mũ giả', 'qty', 'manual' from branches where id = $1`, [env.hb.branchId]);
  });
  afterAll(async () => {
    await app?.close();
    await pool?.end();
  });

  const call = async (user: string, method: string, path: string, body?: unknown, key?: string, branch = env.hb.branchId) => {
    const r = await fetch(`${base}${path}`, {
      method,
      headers: { authorization: `Bearer ${tokens[user]}`, 'x-branch-id': branch, ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(key ? { 'idempotency-key': key } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, body: (await r.json()) as any };
  };
  const alerts = async (code: string) => (await pool.query(`select dms_ref from alerts where code = $1 and resolved_at is null order by dms_ref`, [code])).rows.map((r) => r.dms_ref);
  const resync = () => env.db.transaction((tx) => doMatcher(new PostingEngine(env.db))({ screen: 'delivery_orders', branchId: env.hb.branchId, batchId: randomUUID(), tx, now: new Date() }));
  const money = async (account: string) => (await pool.query(`select coalesce(sum(amount),0)::text s from money_ledger where account = $1`, [account])).rows[0].s;

  it('quét số khung: biết DO, số máy, pin; số máy khác DMS → không nhận', async () => {
    const s = (await call('thukhogia', 'GET', `/receiving/vehicles/${V1.toLowerCase()}`)).body;
    expect([s.status, s.dmsDoNo, s.engineNo, s.batterySerials, s.unitCost]).toEqual(['on_do', DO_XE, 'ENGGIA00001', ['PINGIA00001'], null]); // W42: thủ kho không tick «giá nhập»
    const bad = await call('thukhogia', 'POST', '/receiving/vehicles', { warehouseId: wh['N64703:main'], vehicles: [{ vin: V1, engineNo: 'KHAC' }] }, randomUUID());
    expect(bad.body.code).toBe('VEH_SERIAL_MISMATCH');
  });

  it('Nhận 2 xe: vào kho theo giá DO, ghi phải trả VinFast, trả số DO để xác nhận trên app DMS', async () => {
    const key = randomUUID();
    const r = await call('thukhogia', 'POST', '/receiving/vehicles', { warehouseId: wh['N64703:main'], vehicles: [{ vin: V1, engineNo: 'enggia00001' }, { vin: V2 }] }, key);
    expect(r.status).toBe(201);
    expect([r.body.docNo.slice(0, 11), r.body.dmsDoNos]).toEqual(['GRN-N64703-', [DO_XE]]);
    expect(await money('ap_vf')).toBe('-57000000');
    expect((await call('thukhogia', 'POST', '/receiving/vehicles', { warehouseId: wh['N64703:main'], vehicles: [{ vin: V1 }, { vin: V2 }] }, key)).body.duplicate).toBe(true);
    expect((await call('thukhogia', 'POST', '/receiving/vehicles', { warehouseId: wh['N64703:main'], vehicles: [{ vin: V1 }] }, randomUUID())).body.code).toBe('SERIAL_IN_STOCK');
  });

  it('xe chưa có trên file DMS: nhận tạm giá 0 → file DO về thì tự bổ sung giá vốn', async () => {
    expect((await call('thukhogia', 'POST', '/receiving/vehicles', { warehouseId: wh['N64703:main'], vehicles: [{ vin: STUB }] }, randomUUID())).body.code).toBe('VEH_STUB_NEEDS_CODE');
    // W37: xe nhập tay phải chọn đúng mã xe có trong Hàng hóa.
    const bad = await call('thukhogia', 'POST', '/receiving/vehicles', { warehouseId: wh['N64703:main'], vehicles: [{ vin: STUB, productCode: 'KHONG-PHAI-XE' }] }, randomUUID());
    expect(bad.body.code).toBe('VEH_CODE_UNKNOWN');
    const r = await call('thukhogia', 'POST', '/receiving/vehicles', { warehouseId: wh['N64703:main'], vehicles: [{ vin: STUB, productCode: 'EH9M_2026_BLK' }] }, randomUUID());
    expect(r.status).toBe(201);
    expect(await alerts('VEH_STUB_PENDING')).toEqual([STUB]);
    await pool.query(
      `insert into dms_delivery_order_lines (branch_id, dms_do_no, line_key, category, product_code, qty_delivered, vin, wholesale_price, pgi_at) values ($1, '6000000003', 'EH9M_2026_BLK|${STUB}|1', 'Xe máy điện', 'EH9M_2026_BLK', 1, $2, 29000000, now())`,
      [env.hb.branchId, STUB],
    );
    await resync();
    expect(await alerts('VEH_STUB_PENDING')).toEqual([]);
    const v = (await pool.query(`select sum(value)::text v from stock_ledger where serial = $1`, [STUB])).rows[0].v;
    expect(v).toBe('29000000');
    expect(await money('ap_vf')).toBe('-86000000');
  });

  it('DO phụ tùng: báo chưa nhận; lệch phải có lý do; Nhận đủ phần còn lại một chạm', async () => {
    expect(await alerts('DO_NOT_RECEIVED')).toContain(DO_PT);
    const list = (await call('thukhogia', 'GET', '/receiving/dos')).body;
    expect(list.map((d: any) => [d.dmsDoNo, d.received, d.lines.length])).toEqual([[DO_PT, false, 2]]);
    const noReason = await call('thukhogia', 'POST', `/receiving/dos/${DO_PT}`, { warehouseId: wh['N64703:main'], edits: [{ productCode: 'PTGIA000002', qty: '4' }] }, randomUUID());
    expect(noReason.body.code).toBe('RECEIPT_DIFF_NO_REASON');
    const ok = await call('thukhogia', 'POST', `/receiving/dos/${DO_PT}`, { warehouseId: wh['N64703:main'], edits: [{ productCode: 'PTGIA000002', qty: '4', reason: 'thiếu 1 hộp' }] }, randomUUID());
    expect([ok.status, ok.body.diffs]).toEqual([201, 1]);
    const st = (await pool.query(`select product_code, sum(qty)::text q, sum(value)::text v from stock_ledger where product_code like 'PTGIA%' group by 1 order by 1`)).rows;
    expect(st).toEqual([
      { product_code: 'PTGIA000001', q: '10.000', v: '120000' },
      { product_code: 'PTGIA000002', q: '4.000', v: '120000' },
    ]);
    expect(await alerts('DO_NOT_RECEIVED')).not.toContain(DO_PT);
    expect(await alerts('RECEIPT_QTY_DIFF')).toEqual([`${DO_PT}/PTGIA000002`]);
    // W45 (kiểm tra vòng 2, lỗi 6): DO nhận thiếu thì nhận tiếp được phần về sau; nhận đủ rồi mới báo "đã nhận".
    const mid = (await call('thukhogia', 'GET', '/receiving/dos')).body[0];
    expect([mid.received, mid.remaining, mid.lines.map((l: any) => l.qtyReceived)]).toEqual([true, true, ['10', '4']]);
    const rest = await call('thukhogia', 'POST', `/receiving/dos/${DO_PT}`, { warehouseId: wh['N64703:main'] }, randomUUID());
    expect([rest.status, rest.body.diffs]).toEqual([201, 0]);
    restReceipt = rest.body.receipt.id;
    expect((await pool.query(`select sum(qty)::text q, sum(value)::text v from stock_ledger where product_code = 'PTGIA000002'`)).rows[0]).toEqual({ q: '5.000', v: '150000' });
    expect(await alerts('RECEIPT_QTY_DIFF')).toEqual([]);
    expect((await call('thukhogia', 'POST', `/receiving/dos/${DO_PT}`, { warehouseId: wh['N64703:main'] }, randomUUID())).body.code).toBe('DO_ALREADY_RECEIVED');
    const end = (await call('thukhogia', 'GET', '/receiving/dos')).body[0];
    expect([end.received, end.remaining]).toEqual([true, false]);
  });

  it('DO có cả xe và phụ tùng: đã quét nhận xe vẫn nhận được phần phụ tùng', async () => {
    await pool.query(
      `insert into dms_delivery_order_lines (branch_id, dms_do_no, line_key, category, product_code, product_name, uom, qty_delivered, wholesale_price, pgi_at)
       values ($1, $2, 'PTGIA000001||9', 'Phụ tùng xe máy điện', 'PTGIA000001', 'Phụ tùng giả 1', 'PC', 2, 12000, now())`,
      [env.hb.branchId, DO_XE],
    );
    expect((await call('thukhogia', 'GET', '/receiving/dos')).body.find((d: any) => d.dmsDoNo === DO_XE)?.received).toBe(false);
    const r = await call('thukhogia', 'POST', `/receiving/dos/${DO_XE}`, { warehouseId: wh['N64703:main'] }, randomUUID());
    expect(r.status).toBe(201);
    expect((await call('thukhogia', 'GET', '/receiving/dos')).body.find((d: any) => d.dmsDoNo === DO_XE)?.received).toBe(true);
    expect((await call('thukhogia', 'POST', `/receiving/dos/${DO_XE}`, { warehouseId: wh['N64703:main'] }, randomUUID())).body.code).toBe('DO_ALREADY_RECEIVED');
  });

  it('nhận quá 1 ngày mà DMS chưa xác nhận → nhắc xác nhận trên app DMS', async () => {
    await pool.query(`update receipts set created_at = now() - interval '2 days'`);
    await resync();
    expect(await alerts('DO_NOT_CONFIRMED_DMS')).toEqual(expect.arrayContaining([DO_PT, DO_XE]));
  });

  it('hàng ngoài: phải trả nhà cung cấp; hàng VinFast theo serial phải nhận theo DO; không có quyền ở chi nhánh khác', async () => {
    const r = await call('thukhogia', 'POST', '/receiving/manual', { warehouseId: wh['N64703:main'], supplier: 'NCC Giả', lines: [{ productCode: 'NGOAI-MU-01', qty: '10', unitCost: '80000' }] }, randomUUID());
    expect(r.status).toBe(201);
    expect(await money('ap_supplier')).toBe('-800000');
    const v = await call('thukhogia', 'POST', '/receiving/manual', { warehouseId: wh['N64703:main'], supplier: 'NCC Giả', lines: [{ productCode: 'EH9M_2026_BLK', qty: '1', unitCost: '1' }] }, randomUUID());
    expect(v.body.code).toBe('RECEIPT_USE_DO');
    const kb = await call('thukhogia', 'POST', '/receiving/manual', { warehouseId: wh['N64702:main'], supplier: 'x', lines: [{ productCode: 'NGOAI-MU-01', qty: '1', unitCost: '1' }] }, randomUUID(), env.kb.branchId);
    expect(kb.status).toBe(403);
    manualReceipt = r.body.receipt.id;
  });

  it('W45: hủy phiếu nhập (đảo chứng từ): cần quản lý, bắt lý do; công nợ và kho trở lại; DO hủy rồi nhận lại được', async () => {
    expect((await call('thukhogia', 'POST', `/receiving/receipts/${manualReceipt}/cancel`, { reason: 'gõ nhầm giá' }, randomUUID())).status).toBe(403);
    expect((await call('chugia', 'POST', `/receiving/receipts/${manualReceipt}/cancel`, { reason: '' }, randomUUID())).status).toBe(400);
    const key = randomUUID();
    const c = await call('chugia', 'POST', `/receiving/receipts/${manualReceipt}/cancel`, { reason: 'gõ nhầm giá' }, key);
    expect([c.status, c.body.duplicate, !!c.body.receipt.cancelledAt]).toEqual([201, false, true]);
    expect((await call('chugia', 'POST', `/receiving/receipts/${manualReceipt}/cancel`, { reason: 'gõ nhầm giá' }, key)).body.duplicate).toBe(true);
    expect(await money('ap_supplier')).toBe('0');
    expect((await pool.query(`select coalesce(sum(qty),0)::text q from stock_ledger where product_code = 'NGOAI-MU-01'`)).rows[0].q).toBe('0.000');
    expect((await call('chugia', 'GET', '/receiving/receipts')).body.find((x: any) => x.id === manualReceipt).cancelReason).toBe('gõ nhầm giá');
    // Hủy phiếu nhận tiếp của DO phụ tùng → phần đó lại chờ nhận, nhận lại được.
    expect((await call('chugia', 'POST', `/receiving/receipts/${restReceipt}/cancel`, { reason: 'nhận nhầm kho' }, randomUUID())).status).toBe(201);
    expect((await call('thukhogia', 'GET', '/receiving/dos')).body.find((d: any) => d.dmsDoNo === DO_PT).remaining).toBe(true);
    expect((await call('thukhogia', 'POST', `/receiving/dos/${DO_PT}`, { warehouseId: wh['N64703:main'] }, randomUUID())).status).toBe(201);
    expect((await pool.query(`select sum(qty)::text q from stock_ledger where product_code = 'PTGIA000002'`)).rows[0].q).toBe('5.000');
  });

  it('W45: hủy phiếu nhập xe: xe ra khỏi kho, quét lại thấy chờ nhận; xe không còn ở kho nhập thì không hủy được', async () => {
    const list = (await call('chugia', 'GET', '/receiving/receipts')).body.filter((x: any) => x.kind === 'do_vehicle' && !x.cancelledAt && x.lines.every((l: any) => !l.stub));
    const rc = list[list.length - 1];
    const vin = rc.lines[0].serial;
    const c = await call('chugia', 'POST', `/receiving/receipts/${rc.id}/cancel`, { reason: 'quét nhầm xe' }, randomUUID());
    expect(c.status).toBe(201);
    expect((await pool.query(`select coalesce(sum(qty),0)::int q from stock_ledger where serial = $1`, [vin])).rows[0].q).toBe(0);
    expect((await call('thukhogia', 'GET', `/receiving/vehicles/${vin}`)).body.status).toBe('on_do');
    const again = await call('thukhogia', 'POST', '/receiving/vehicles', { warehouseId: wh['N64703:main'], vehicles: [{ vin }] }, randomUUID());
    expect(again.status).toBe(201);
    // Xe đã chuyển sang kho khác → không hủy phiếu nhập được.
    // Giả lập dữ liệu lệch (sổ kho chỉ ghi thêm từ W51: tắt tạm trigger để dựng tình huống).
    await pool.query(`alter table stock_ledger disable trigger stock_ledger_no_update_delete`);
    await pool.query(`update stock_ledger set warehouse_id = $1 where serial = $2 and doc_id = $3`, [wh['N64703:showroom'] ?? wh['N64703:gift'], vin, again.body.receipt.docId]);
    await pool.query(`alter table stock_ledger enable trigger stock_ledger_no_update_delete`);
    expect((await call('chugia', 'POST', `/receiving/receipts/${again.body.receipt.id}/cancel`, { reason: 'thử hủy' }, randomUUID())).body.code).toBe('RECEIPT_GOODS_MOVED');
  });

  it('W45: hủy phiếu xuất dùng nội bộ: hàng về lại kho đúng giá trị', async () => {
    const before = (await pool.query(`select sum(qty)::text q, sum(value)::text v from stock_ledger where product_code = 'PTGIA000001'`)).rows[0];
    const id = randomUUID();
    const mk = await call('chugia', 'POST', '/inventory/issues', { warehouseId: wh['N64703:main'], kind: 'internal', reason: 'dùng cho xe trưng bày', lines: [{ productCode: 'PTGIA000001', qty: '2' }] }, id);
    expect(mk.status).toBe(201);
    expect((await call('thukhogia', 'POST', `/inventory/issues/${id}/cancel`, { reason: 'lập nhầm' }, randomUUID())).status).toBe(403);
    const ck = randomUUID();
    const c = await call('chugia', 'POST', `/inventory/issues/${id}/cancel`, { reason: 'lập nhầm' }, ck);
    expect([c.status, !!c.body.issue.cancelledAt]).toEqual([201, true]);
    expect((await pool.query(`select sum(qty)::text q, sum(value)::text v from stock_ledger where product_code = 'PTGIA000001'`)).rows[0]).toEqual(before);
    expect((await call('chugia', 'POST', `/inventory/issues/${id}/cancel`, { reason: 'lập nhầm' }, ck)).body.duplicate).toBe(true);
    // QA 14/12 vòng 7 (lỗi 7): lần hủy khác (khóa mới) không được báo "đã hủy" như do mình làm.
    expect((await call('chugia', 'POST', `/inventory/issues/${id}/cancel`, { reason: 'lập nhầm' }, randomUUID())).body.code).toBe('ALREADY_CANCELLED');
  });

  it('Vòng 14, lỗi 2: phiếu nhập sai giá đã xuất bớt theo giá bình quân thì không hủy được (tránh giá trị tồn âm)', async () => {
    const st = async () => (await pool.query(`select sum(qty)::text q, sum(value)::text v from stock_ledger where product_code = 'NGOAI-MU-01' and warehouse_id = $1`, [wh['N64703:main']])).rows[0];
    const recv = (unitCost: string) => call('chugia', 'POST', '/receiving/manual', { warehouseId: wh['N64703:main'], supplier: 'NCC Giả', lines: [{ productCode: 'NGOAI-MU-01', qty: '10', unitCost }] }, randomUUID());
    expect((await recv('80000')).status).toBe(201);
    const wrong = await recv('1000000');
    expect(wrong.status).toBe(201);
    const iss = await call('chugia', 'POST', '/inventory/issues', { warehouseId: wh['N64703:main'], kind: 'internal', reason: 'dùng thử vòng 14', lines: [{ productCode: 'NGOAI-MU-01', qty: '10' }] }, randomUUID());
    expect([iss.status, iss.body.message]).toEqual([201, undefined]);
    expect(await st()).toEqual({ q: '10.000', v: '5400000' });
    const no = await call('chugia', 'POST', `/receiving/receipts/${wrong.body.receipt.id}/cancel`, { reason: 'gõ nhầm giá' }, randomUUID());
    expect([no.status, no.body.code]).toEqual([409, 'RECEIPT_GOODS_MOVED']);
    expect(await st()).toEqual({ q: '10.000', v: '5400000' });
  });

  it('W45 (kiểm tra vòng 5, lỗi 6): thả file DMS cũ hơn file đã thả thì hỏi lại, xác nhận mới nhận', async () => {
    await pool.query(`update dms_import_batches set file_sha256 = 'da-doi-' || id, file_modified_at = now() where screen = 'delivery_orders'`);
    const f = 'delivery_orders_N64703_GIA.xlsx';
    const send = async (extra: Record<string, string>) => {
      const fd = new FormData();
      fd.append('file', new Blob([readFileSync(join(FIX, f))]), f);
      for (const [k, v] of Object.entries(extra)) fd.append(k, v);
      const r = await fetch(`${base}/dms-imports`, { method: 'POST', headers: { authorization: `Bearer ${tokens.chugia}`, 'x-branch-id': env.hb.branchId }, body: fd });
      return { status: r.status, body: (await r.json()) as any };
    };
    const old = String(Date.now() - 86_400_000);
    const no = await send({ fileModifiedAt: old });
    expect([no.status, no.body.code]).toEqual([400, 'DMS_FILE_OLDER']);
    expect((await send({ fileModifiedAt: old, confirmOlder: '1' })).status).toBe(201);
  });
});
