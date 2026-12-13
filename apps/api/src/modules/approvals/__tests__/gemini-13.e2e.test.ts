/** W21: các điểm trong bản kiểm toán thứ mười ba của Gemini — chạy như người dùng thật qua HTTP. */
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import ExcelJS from 'exceljs';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Decimal, vnDay } from '@vin/shared';
import { freshDb, TEST_DB_URL } from '../../../test-kit/db.js';
import { PostingEngine } from '../../ledger/index.js';
import { hashPassword } from '../../platform/index.js';
import { pmItems } from '../../vf-ledger/services/vf-ledger.service.js';

const FIX = join(import.meta.dirname, '../../../../../../packages/dms/fixtures');

describe.skipIf(!TEST_DB_URL)('W21: sửa theo kiểm toán Gemini lần 13', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let base: string;
  let env: Awaited<ReturnType<typeof freshDb>>;
  const tokens: Record<string, string> = {};
  let company = '';
  let eng: PostingEngine;
  const VIN = 'RLLW21TEST0000001';
  const D = (n: number) => new Decimal(n);

  beforeAll(async () => {
    env = await freshDb();
    pool = env.pool;
    process.env.DATABASE_URL = TEST_DB_URL;
    process.env.AUTH_SECRET = 's'.repeat(40);
    const h = await hashPassword('matkhau-gia-1');
    for (const [user, role] of [
      ['ketoan', 'accountant'],
      ['quanly', 'manager'],
      ['quanly2', 'manager'],
      ['chu', 'owner'],
      ['thukho', 'warehouse'],
    ] as const) {
      const u = await pool.query(`insert into users (username, full_name, password_hash, must_change_password) values ($1, $1, $2, false) returning id`, [user, h]);
      await pool.query(`insert into user_branch_roles select $1, $2, id from roles where code = $3`, [u.rows[0].id, env.hb.branchId, role]);
    }
    const b = env.hb.branchId;
    const wh = (await pool.query(`select id from warehouses where branch_id = $1 and kind = 'main'`, [b])).rows[0].id;
    company = (await pool.query(`select company_id from branches where id = $1`, [b])).rows[0].company_id;
    await pool.query(`insert into items (company_id, kind, product_code, name, tracking, source) values ($1, 'vehicle', 'XE-W21', 'Xe W21', 'serial', 'manual'), ($1, 'part', 'PT-W21', 'PT W21', 'qty', 'manual')`, [company]);
    eng = new PostingEngine(env.db);
    // Nợ VinFast: một DO xe, một DO phụ tùng.
    await eng.post({ id: randomUUID(), docType: 'GRN', branchId: b, createdBy: null, stock: [{ warehouseId: wh, itemKind: 'vehicle', productCode: 'XE-W21', serial: VIN, qty: D(1), value: D(25_000_000) }], money: [{ account: 'inventory', amount: D(25_000_000), dmsRef: 'DOW21X' }, { account: 'ap_vf', partner: 'VinFast', amount: D(-25_000_000), dmsRef: 'DOW21X' }] });
    await eng.post({ id: randomUUID(), docType: 'GRN', branchId: b, createdBy: null, stock: [], money: [{ account: 'inventory', amount: D(3_000_000), dmsRef: 'DOW21P' }, { account: 'ap_vf', partner: 'VinFast', amount: D(-3_000_000), dmsRef: 'DOW21P' }] });
    // Bảo hành VinFast đã duyệt.
    const ro = (await pool.query(`insert into repair_orders (ro_no, branch_id, vin, opened_at, status, dms_ro_no) values ('RO-W21', $1, $2, now(), 'closed', 'LSCW21') returning id`, [b, VIN])).rows[0].id;
    await pool.query(
      `insert into repair_order_lines (ro_id, line_no, line_type, product_code, name, pay_type, qty, unit_price, discount, amount, vat_rate, qty_issued, qty_returned, cost)
       values ($1, 1, 'part', 'PT-W21', 'PT W21', 'warranty', 1, 1000000, 0, 1000000, 10, 1, 0, 400000)`,
      [ro],
    );
    await eng.post({ id: randomUUID(), docType: 'DV', branchId: b, createdBy: null, stock: [], money: [{ account: 'wty_pending', amount: D(400_000) }, { account: 'inventory', amount: D(-400_000) }] });
    await pool.query(`insert into dms_warranty_claims (dms_wc_no, branch_id, dms_status, dms_ro_no, total_requested, approved_amount) values ('WCW21', $1, 'Đã duyệt', 'LSCW21', 1000000, 800000)`, [b]);

    const { AppModule } = await import('../../../app.module.js');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost') + '/api/v1';
    for (const n of ['ketoan', 'quanly', 'quanly2', 'chu', 'thukho']) tokens[n] = await login(n, 'matkhau-gia-1');
  });
  afterAll(async () => {
    await app?.close();
    await pool?.end();
  });

  const login = async (n: string, pw: string) => {
    const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: n, password: pw }) });
    return ((await r.json()) as { token: string }).token;
  };
  const call = async (user: string, method: string, path: string, body?: unknown, key?: string, token = tokens[user]) => {
    const r = await fetch(`${base}${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, 'x-branch-id': env.hb.branchId, ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(key ? { 'idempotency-key': key } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, body: (await r.json().catch(() => null)) as any };
  };
  const acct = async (a: string) => (await pool.query(`select coalesce(sum(amount),0)::text s from money_ledger where account = $1`, [a])).rows[0].s;

  it('1. Đợt claim VinFast đã trả tiền → không mở lại / hủy được (sổ VinFast nợ không âm)', async () => {
    const cl = await eng.post({ id: randomUUID(), docType: 'CL', branchId: env.hb.branchId, createdBy: null, stock: [], money: [{ account: 'ar_vf_dc', amount: D(2_000_000), dmsRef: 'DCW21' }, { account: 'revenue_vehicle', amount: D(-2_000_000) }] });
    const id = randomUUID();
    await pool.query(`insert into claim_batches (id, branch_id, batch_no, status, up_to, total, sent_doc_id, send_count, dms_dc_no) values ($1, $2, 'DC-W21-01', 'sent', now()::date, 2000000, $3, 1, 'DCW21')`, [id, env.hb.branchId, cl.doc.id]);
    const pay = await call('ketoan', 'POST', '/vf-payments', { kind: 'in', method: 'bank', bankRef: 'UNCW21DC', lines: [{ account: 'ar_vf_dc', ref: 'DCW21', amount: '500000' }] }, randomUUID());
    expect(pay.status).toBe(201);
    const r = await call('ketoan', 'POST', `/claim-batches/${id}/reopen`, { reason: 'HO từ chối một xe' }, randomUUID());
    expect([r.status, r.body.code]).toEqual([409, 'CLAIM_BATCH_PAID']);
    expect((await call('ketoan', 'POST', `/claim-batches/${id}/cancel`, { reason: 'thử hủy' }, randomUUID())).body.code).toBe('CLAIM_BATCH_PAID');
    expect(await acct('ar_vf_dc')).toBe('1500000');
  });

  it('4. Bảo hành đã ghi sổ, VinFast giảm số duyệt → hiện ở "chờ ghi sổ", ghi lại theo DMS (hủy BV cũ)', async () => {
    expect((await call('ketoan', 'POST', '/vf-ledger/warranty/WCW21/book', undefined, randomUUID())).status).toBe(201);
    expect(await acct('ar_vf_warranty')).toBe('800000');
    await pool.query(`update dms_warranty_claims set approved_amount = 600000 where dms_wc_no = 'WCW21'`);
    expect((await call('ketoan', 'GET', '/vf-ledger/pending')).body.changed).toEqual([{ dmsWcNo: 'WCW21', booked: '800000', approved: '600000', dmsStatus: 'Đã duyệt' }]);
    expect((await call('ketoan', 'POST', '/vf-ledger/warranty/WCW21/rebook', { reason: 'ngắn' }, randomUUID())).status).toBe(400);
    const key = randomUUID();
    const r = await call('ketoan', 'POST', '/vf-ledger/warranty/WCW21/rebook', { reason: 'VinFast giảm số duyệt kỳ đối soát' }, key);
    expect([r.status, r.body.booking.approved]).toEqual([201, '600000']);
    expect((await call('ketoan', 'POST', '/vf-ledger/warranty/WCW21/rebook', { reason: 'VinFast giảm số duyệt kỳ đối soát' }, key)).body.duplicate).toBe(true);
    expect([await acct('ar_vf_warranty'), await acct('revenue_service')]).toEqual(['600000', '-600000']);
    expect((await call('ketoan', 'GET', '/vf-ledger/pending')).body.changed).toEqual([]);
    expect((await call('ketoan', 'POST', '/vf-ledger/warranty/WCW21/rebook', { reason: 'bấm thêm lần nữa' }, randomUUID())).body.code).toBe('WTY_UNCHANGED');
  });

  it('5 + 6. Ngày giao dịch tính vào đúng kỳ; một lần chuyển khoản trả cả xe và phụ tùng → tách theo nhóm', async () => {
    const [y, m] = vnDay(new Date()).split('-').map(Number) as [number, number];
    const prevEnd = new Date(Date.UTC(y, m - 1, 0)).toISOString().slice(0, 10);
    const prevPeriod = `${prevEnd.slice(5, 7)}/${prevEnd.slice(0, 4)}`;
    const future = vnDay(new Date(Date.now() + 3 * 86_400_000));
    const lines = [{ account: 'ap_vf', ref: 'DOW21X', amount: '1000000' }, { account: 'ap_vf', ref: 'DOW21P', amount: '1000000' }];
    expect((await call('ketoan', 'POST', '/vf-payments', { kind: 'out', method: 'bank', bankRef: 'UNCW21', txnDate: future, lines }, randomUUID())).body.code).toBe('VF_TXN_DATE');
    // Kiểm tra 13/12: trả tiền VinFast cần quản lý duyệt (trong ngưỡng quản lý).
    const outBody = { kind: 'out', method: 'bank', bankRef: 'UNCW21', txnDate: prevEnd, lines };
    const outKey = randomUUID();
    const need = await call('ketoan', 'POST', '/vf-payments', outBody, outKey);
    expect([need.status, need.body.code, need.body.approval.level]).toEqual([403, 'VF_PAY_NEEDS_APPROVAL', 'manager']);
    const ask = await call('ketoan', 'POST', '/approvals/requests', need.body.approval, randomUUID());
    expect((await call('quanly', 'POST', `/approvals/requests/${ask.body.id}/decision`, { approve: true })).body.status).toBe('approved');
    expect((await call('ketoan', 'POST', '/vf-payments', { ...outBody, approvalId: ask.body.id }, outKey)).status).toBe(201);
    const l = await call('ketoan', 'GET', `/vf-ledger?period=${prevPeriod}`);
    expect(l.body.accounts.find((a: any) => a.account === 'ap_vf')).toMatchObject({ debit: '2000000' });
    const items = (await pmItems(env.db, env.hb.branchId, prevPeriod)).filter((i) => i.key === 'UNCW21');
    expect(items.map((i) => [i.group, i.net.toFixed(0), i.inPeriod]).sort()).toEqual([
      ['parts', '-1000000', true],
      ['vehicle', '-1000000', true],
    ]);
  });

  it('2. File DMS không có Mã đại lý (thay cả bản tồn của chi nhánh) → hỏi lại đúng chi nhánh chưa', async () => {
    // File DMS thật không có cột Mã đại lý: bỏ cột đó khỏi file giả.
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(readFileSync(join(FIX, 'as_parts_stock_N64703_GIA.xlsx')) as unknown as ArrayBuffer);
    wb.worksheets[0]!.spliceColumns(1, 1);
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    const send = async (confirm: boolean) => {
      const fd = new FormData();
      fd.append('file', new Blob([buf]), 'ton-kho-hau-mai.xlsx');
      if (confirm) fd.append('confirmBranch', '1');
      const r = await fetch(`${base}/dms-imports`, { method: 'POST', headers: { authorization: `Bearer ${tokens.quanly}`, 'x-branch-id': env.hb.branchId }, body: fd });
      return { status: r.status, body: (await r.json()) as any };
    };
    const a = await send(false);
    expect([a.status, a.body.code]).toEqual([400, 'DMS_BRANCH_CONFIRM']);
    expect(a.body.message).toContain(env.hb.name ?? '');
    expect(Number((await pool.query(`select count(*) n from dms_parts_stock`)).rows[0].n)).toBe(0);
    const b = await send(true);
    expect([b.status, b.body.screen]).toEqual([201, 'as_parts_stock']);
  });

  it('8. Đổi thuế suất VAT bán ra chỉ chủ đại lý', async () => {
    const it0 = await call('thukho', 'POST', '/catalog/items', { kind: 'part', productCode: 'PT-VAT-W21', name: 'PT VAT' });
    expect(it0.status).toBe(201);
    expect((await call('thukho', 'POST', '/catalog/items', { kind: 'part', productCode: 'PT-VAT-W21B', name: 'PT VAT B', vatRate: 0 })).body.code).toBe('VAT_RATE_NEEDS_OWNER');
    expect((await call('thukho', 'PATCH', `/catalog/items/${it0.body.id}`, { vatRate: 0 })).body.code).toBe('VAT_RATE_NEEDS_OWNER');
    expect((await call('thukho', 'PATCH', `/catalog/items/${it0.body.id}`, { vatRate: 10, name: 'PT VAT đổi tên' })).status).toBe(200);
    expect((await call('chu', 'PATCH', `/catalog/items/${it0.body.id}`, { vatRate: 8 })).body.vatRate).toBe(8);
  });

  it('12 + 14. Hai người thêm cùng mã vạch cùng lúc: chỉ một người được; bấm lại "đặt giá" không thêm dòng trùng', async () => {
    const rs = await Promise.all(['PT-BC-W21A', 'PT-BC-W21B', 'PT-BC-W21C'].map((c) => call('thukho', 'POST', '/catalog/items', { kind: 'part', productCode: c, name: c, barcodes: ['8930000021'] })));
    expect(rs.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    const id = rs.find((r) => r.status === 201)!.body.id;
    const p1 = await call('quanly', 'POST', `/catalog/items/${id}/prices`, { kind: 'retail', price: '150000', branchOnly: true });
    const p2 = await call('quanly', 'POST', `/catalog/items/${id}/prices`, { kind: 'retail', price: '150000', branchOnly: true });
    expect([p1.status, p2.status, p2.body.id]).toEqual([201, 201, p1.body.id]);
    expect(Number((await pool.query(`select count(*) n from item_prices where item_id = $1`, [id])).rows[0].n)).toBe(1);
    expect((await call('quanly', 'POST', `/catalog/items/${id}/prices`, { kind: 'retail', price: '160000', branchOnly: true })).body.id).not.toBe(p1.body.id);
  });

  it('9. Cảnh báo "tiền mặt sửa thành chuyển khoản": quản lý (người sửa) không tự đóng, chủ đóng', async () => {
    const a = (await pool.query(`insert into alerts (code, branch_id, ref_id, message) values ('PAYMENT_FIXED_TO_BANK', $1, 'W21', 'thử') returning id`, [env.hb.branchId])).rows[0].id;
    expect((await call('quanly', 'POST', `/alerts/${a}/resolve`, { text: 'đã xem' })).body.code).toBe('ALERT_OWNER_CLOSES');
    expect((await call('chu', 'POST', `/alerts/${a}/resolve`, { text: 'đã đối sao kê, đúng khoản' })).status).toBe(201);
  });

  it('10. Đổi mật khẩu → token cũ (máy khác) hết hiệu lực ngay; máy đang đổi nhận token mới', async () => {
    const other = await login('quanly2', 'matkhau-gia-1');
    expect((await call('quanly2', 'GET', '/auth/me', undefined, undefined, other)).status).toBe(200);
    const c = await call('quanly2', 'POST', '/auth/change-password', { oldPassword: 'matkhau-gia-1', newPassword: 'matkhau-moi-w21' });
    expect([c.status, typeof c.body.token]).toEqual([201, 'string']);
    expect((await call('quanly2', 'GET', '/auth/me', undefined, undefined, other)).status).toBe(401);
    expect((await call('quanly2', 'GET', '/auth/me', undefined, undefined, c.body.token)).status).toBe(200);
  });
});
