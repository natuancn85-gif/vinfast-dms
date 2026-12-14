/** W47 qua HTTP thật: đơn xe trả góp, giao xe ghi công nợ đơn vị trả góp, tiền về gộp nhiều xe chia từng xe, bấm 2 lần, quyền, hủy phiếu. */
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

const VIN1 = 'RPXV6TGA000000001';
const VIN2 = 'RPXV6TGA000000002';
const VIN3 = 'RPXV6TGA000000003';
const HO = { checklist: ['Giấy tờ xe'], photos: [], signature: 'chu-ky-gia.png' };

describe.skipIf(!TEST_DB_URL)('W47: trả góp', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let base: string;
  let env: Awaited<ReturnType<typeof freshDb>>;
  const tokens: Record<string, string> = {};
  let customerId = '';
  let fcA = '';
  let fcB = '';
  let sale1 = '';
  let sale2 = '';
  let receipt = '';

  beforeAll(async () => {
    env = await freshDb();
    pool = env.pool;
    process.env.DATABASE_URL = TEST_DB_URL;
    process.env.AUTH_SECRET = 's'.repeat(40);
    const h = await hashPassword('matkhau-gia-1');
    for (const [user, role] of [
      ['tvbhgia', 'sales'],
      ['quanlygia', 'manager'],
      ['quanly2gia', 'manager'],
    ]) {
      const u = await pool.query(`insert into users (username, full_name, password_hash, must_change_password) values ($1, $1, $2, false) returning id`, [user, h]);
      await pool.query(`insert into user_branch_roles select $1, $2, id from roles where code = $3`, [u.rows[0].id, env.hb.branchId, role]);
    }
    await pool.query(`update roles set permissions = permissions || '{cash.collect}' where code = 'sales'`);
    await pool.query(`update roles set permissions = permissions || '{cash.collect,sales.manage}' where code = 'manager'`);
    const wh = (await pool.query(`select id from warehouses where branch_id = $1 and kind = 'main'`, [env.hb.branchId])).rows[0].id;
    const company = (await pool.query(`select company_id from branches where id = $1`, [env.hb.branchId])).rows[0].company_id;
    const it = await pool.query(`insert into items (company_id, kind, product_code, name, tracking, source) values ($1, 'vehicle', 'EVO_TG_GIA', 'EVO_TG_GIA', 'serial', 'manual') returning id`, [company]);
    await pool.query(`insert into item_prices (item_id, kind, price, effective_from, source) values ($1, 'retail', '50000000', now() - interval '10 days', 'manual')`, [it.rows[0].id]);
    await new PostingEngine(env.db).post({
      id: randomUUID(),
      docType: 'OB',
      branchId: env.hb.branchId,
      createdBy: null,
      money: [],
      stock: [VIN1, VIN2, VIN3].map((serial) => ({ warehouseId: wh, itemKind: 'vehicle' as const, productCode: 'EVO_TG_GIA', serial, qty: new Decimal(1), value: new Decimal(42_000_000) })),
    });
    const { AppModule } = await import('../../../app.module.js');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost') + '/api/v1';
    for (const n of ['tvbhgia', 'quanlygia', 'quanly2gia']) {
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
  const acct = async (a: string, partner?: string) =>
    (await pool.query(`select coalesce(sum(amount),0)::text s from money_ledger where account = $1 and ($2::text is null or partner = $2)`, [a, partner ?? null])).rows[0].s;
  const order = (extra: object = {}) => ({ customerId, productCode: 'EVO_TG_GIA', model: 'EVO', batteryService: 'Thuê pin', ...extra });

  it('đơn vị trả góp: quản lý thêm; tư vấn bán hàng chỉ xem để chọn, không thêm được; trùng tên bị chặn', async () => {
    const a = await call('quanlygia', 'POST', '/finance/companies', { name: 'Tài chính Giả A', phone: '0900000099' });
    expect(a.status).toBe(201);
    fcA = a.body.id;
    fcB = (await call('quanlygia', 'POST', '/finance/companies', { name: 'Ngân hàng Giả B' })).body.id;
    expect((await call('quanlygia', 'POST', '/finance/companies', { name: 'tài chính giả a' })).body.code).toBe('FINANCE_COMPANY_TAKEN');
    expect((await call('tvbhgia', 'POST', '/finance/companies', { name: 'Tự thêm' })).status).toBe(403);
    expect((await call('tvbhgia', 'GET', '/finance/companies?active=1')).body.map((x: any) => x.name)).toEqual(['Ngân hàng Giả B', 'Tài chính Giả A']);
    // Tư vấn bán hàng không xem được công nợ đơn vị trả góp.
    expect((await call('tvbhgia', 'GET', '/finance/summary')).status).toBe(403);
    const audit = await pool.query(`select count(*)::int n from audit_log where entity = 'finance_companies'`);
    expect(audit.rows[0].n).toBe(2);
  });

  it('chốt đơn trả góp: xe 50tr, khách trả 20tr, trả góp 30tr; vượt tổng bị chặn; khách không thu thêm quá phần mình', async () => {
    customerId = (await call('tvbhgia', 'POST', '/customers', { name: 'Khách Giả Trả Góp', phone: '0900000123' })).body.id;
    expect((await call('tvbhgia', 'POST', '/cash/shifts', { openingCash: '0' }, randomUUID())).status).toBe(201);
    expect((await call('quanlygia', 'POST', '/cash/shifts', { openingCash: '0' }, randomUUID())).status).toBe(201);
    expect((await call('quanly2gia', 'POST', '/cash/shifts', { openingCash: '0' }, randomUUID())).status).toBe(201);
    const over = await call('tvbhgia', 'POST', '/vehicle-sales', order({ vin: VIN1, installment: { financeCompanyId: fcA, amount: '31000000' }, payments: [{ method: 'cash', amount: '20000000' }] }), randomUUID());
    expect(over.body.code).toBe('FINANCE_OVER_TOTAL');
    sale1 = randomUUID();
    const body = order({ vin: VIN1, installment: { financeCompanyId: fcA, amount: '30000000', contractNo: 'HD-GIA-001' }, payments: [{ method: 'cash', amount: '20000000' }] });
    const r = await call('tvbhgia', 'POST', '/vehicle-sales', body, sale1);
    expect(r.status).toBe(201);
    expect([r.body.sale.paymentMode, r.body.sale.financeAmount, r.body.sale.paid, r.body.sale.total]).toEqual(['installment', '30000000', '20000000', '50000000']);
    // Bấm 2 lần: không tạo 2 đơn, không thu 2 lần.
    expect((await call('tvbhgia', 'POST', '/vehicle-sales', body, sale1)).body.duplicate).toBe(true);
    expect((await pool.query(`select count(*)::int n from vehicle_sales where payment_mode = 'installment'`)).rows[0].n).toBe(1);
    const d = await call('tvbhgia', 'GET', `/vehicle-sales/${sale1}`);
    expect([d.body.due, d.body.financeCompanyName, d.body.financeContractNo]).toEqual(['0', 'Tài chính Giả A', 'HD-GIA-001']);
    // Khách đã trả đủ phần của mình: thu thêm bị chặn.
    expect((await call('tvbhgia', 'POST', `/vehicle-sales/${sale1}/payments`, { payments: [{ method: 'cash', amount: '1000' }] }, randomUUID())).body.code).toBe('PAID_TOO_MUCH');
  });

  // Anh dặn 14/12: đơn có đơn vị trả góp thì giao xe không cần duyệt, phần trả góp là nợ của đơn vị trả góp.
  it('giao xe: 30tr vào công nợ đơn vị trả góp, khách không nợ; không cần duyệt cho nợ', async () => {
    const r = await call('tvbhgia', 'POST', `/vehicle-sales/${sale1}/deliver`, HO, randomUUID());
    expect(r.status).toBe(201);
    expect(await acct('ar_finance', fcA)).toBe('30000000');
    expect(await acct('ar_customer')).toBe('0');
  });

  it('đơn 2: đổi số tiền trả góp trước khi giao (ngân hàng duyệt khác), chưa giao thì chưa chia tiền về được', async () => {
    sale2 = randomUUID();
    expect((await call('tvbhgia', 'POST', '/vehicle-sales', order({ vin: VIN2, installment: { financeCompanyId: fcA, amount: '25000000' }, payments: [{ method: 'cash', amount: '10000000' }] }), sale2)).status).toBe(201);
    expect((await call('tvbhgia', 'POST', `/vehicle-sales/${sale2}/installment`, { installment: { financeCompanyId: fcA, amount: '41000000' } })).body.code).toBe('FINANCE_OVER_TOTAL');
    const ch = await call('tvbhgia', 'POST', `/vehicle-sales/${sale2}/installment`, { installment: { financeCompanyId: fcA, amount: '40000000' } });
    expect(ch.body.financeAmount).toBe('40000000');
    // QA 14/12 lỗi 1: trả góp chưa có số hợp đồng → giao xe như cho nợ (cần duyệt); ghi số hợp đồng rồi giao không cần duyệt.
    const noContract = await call('tvbhgia', 'POST', `/vehicle-sales/${sale2}/deliver`, HO, randomUUID());
    expect([noContract.status, noContract.body.code]).toEqual([403, 'VEHICLE_SALE_NOT_PAID']);
    expect(noContract.body.approval.amount).toBe('40000000');
    expect((await call('tvbhgia', 'POST', `/vehicle-sales/${sale2}/installment`, { installment: { financeCompanyId: fcA, amount: '40000000', contractNo: 'HD-GIA-002' } })).status).toBe(201);
    const log = await pool.query(`select before->>'financeAmount' b, after->>'financeAmount' a from audit_log where action = 'set_installment' and entity_id = $1`, [sale2]);
    expect(log.rows.slice(0, 1)).toEqual([{ b: '25000000', a: '40000000' }]);
    const early = await call('quanlygia', 'POST', '/finance/receipts', { financeCompanyId: fcA, amount: '40000000', bankRef: 'FT26348GIA001', receivedOn: today(), lines: [{ vehicleSaleId: sale2, amount: '40000000' }] }, randomUUID());
    expect(early.body.code).toBe('FINANCE_SALE_NOT_DELIVERED');
    expect((await call('tvbhgia', 'POST', `/vehicle-sales/${sale2}/deliver`, HO, randomUUID())).status).toBe(201);
    expect(await acct('ar_finance', fcA)).toBe('70000000');
    const sum = await call('quanlygia', 'GET', '/finance/summary');
    const a = sum.body.find((x: any) => x.id === fcA);
    expect([a.owed, a.owedCount, a.bookBalance]).toEqual(['70000000', 2, '70000000']);
  });

  it('tiền về gộp 2 xe: tổng phải khớp, không quá số còn nợ, sai đơn vị bị chặn; bấm 2 lần ghi 1 lần', async () => {
    const lines = [
      { vehicleSaleId: sale1, amount: '30000000' },
      { vehicleSaleId: sale2, amount: '40000000' },
    ];
    const base = { financeCompanyId: fcA, bankRef: 'FT26348GIA001', receivedOn: today() };
    expect((await call('quanlygia', 'POST', '/finance/receipts', { ...base, amount: '69000000', lines }, randomUUID())).body.code).toBe('FINANCE_SPLIT_MISMATCH');
    expect((await call('quanlygia', 'POST', '/finance/receipts', { ...base, amount: '71000000', lines: [lines[0], { vehicleSaleId: sale2, amount: '41000000' }] }, randomUUID())).body.code).toBe('FINANCE_OVER_REMAINING');
    expect((await call('quanlygia', 'POST', '/finance/receipts', { ...base, financeCompanyId: fcB, amount: '70000000', lines }, randomUUID())).body.code).toBe('FINANCE_SALE_NOT_FOUND');
    expect((await call('tvbhgia', 'POST', '/finance/receipts', { ...base, amount: '70000000', lines }, randomUUID())).status).toBe(403);
    receipt = randomUUID();
    const r = await call('quanlygia', 'POST', '/finance/receipts', { ...base, amount: '70000000', lines }, receipt);
    expect(r.status).toBe(201);
    expect(r.body.docNo).toMatch(/^TG-/);
    expect((await call('quanlygia', 'POST', '/finance/receipts', { ...base, amount: '70000000', lines }, receipt)).body.duplicate).toBe(true);
    expect(await acct('ar_finance', fcA)).toBe('0');
    expect(await acct('bank')).toBe('70000000');
    const pay = await pool.query(`select direction, method, amount::text, source, bank_ref from payments where source = 'finance_payment'`);
    expect(pay.rows).toEqual([{ direction: 'in', method: 'bank', amount: '70000000', source: 'finance_payment', bank_ref: 'FT26348GIA001' }]);
    // Cùng mã giao dịch ghi lần nữa (gõ lại tin nhắn cũ) bị chặn.
    const again = await call('quanlygia', 'POST', '/finance/receipts', { ...base, amount: '1000', lines: [{ vehicleSaleId: sale1, amount: '1000' }] }, randomUUID());
    expect(again.status).toBeGreaterThanOrEqual(400);
    const list = await call('quanlygia', 'GET', `/finance/receipts?financeCompanyId=${fcA}`);
    expect(list.body).toHaveLength(1);
    expect(list.body[0].lines.map((l: any) => [l.vin, l.amount])).toEqual([
      [VIN1, '30000000'],
      [VIN2, '40000000'],
    ]);
    const sales = await call('quanlygia', 'GET', `/finance/sales?financeCompanyId=${fcA}&open=1`);
    expect(sales.body).toEqual([]);
    expect((await call('tvbhgia', 'GET', `/vehicle-sales/${sale1}`)).body.financeCollected).toBe('30000000');
  });

  it('tiền đã về thì không nhận lại xe; hủy phiếu ghi nhầm (quản lý) → nợ trả góp hiện lại, mã giao dịch dùng lại được', async () => {
    expect((await call('quanlygia', 'POST', `/vehicle-sales/${sale1}/return-delivery`, { reason: 'khách trả xe thử' }, randomUUID())).body.code).toBe('VEHICLE_SALE_FINANCE_PAID');
    expect((await call('tvbhgia', 'POST', `/finance/receipts/${receipt}/cancel`, { reason: 'ghi nhầm' }, randomUUID())).status).toBe(403);
    // QA 14/12 lỗi 6: người ghi phiếu không tự hủy; quản lý khác hủy được.
    expect((await call('quanlygia', 'POST', `/finance/receipts/${receipt}/cancel`, { reason: 'ghi nhầm' }, randomUUID())).body.code).toBe('FINANCE_CANCEL_SELF');
    const key = randomUUID();
    const c = await call('quanly2gia', 'POST', `/finance/receipts/${receipt}/cancel`, { reason: 'ghi nhầm số tiền' }, key);
    expect(c.status).toBe(201);
    expect((await call('quanly2gia', 'POST', `/finance/receipts/${receipt}/cancel`, { reason: 'ghi nhầm số tiền' }, key)).body.duplicate).toBe(true);
    expect(await acct('ar_finance', fcA)).toBe('70000000');
    expect(await acct('bank')).toBe('0');
    expect((await call('quanlygia', 'GET', `/finance/receipts`)).body[0].cancelled).toBe(true);
    // Kiểm tra 14/12 (vòng 19, lỗi 1): dùng lại khóa của lần HỦY để ghi phiếu mới → bị chặn (trước: không ghi sổ mà xe vẫn hiện "đã về tiền").
    const fake = await call('quanlygia', 'POST', '/finance/receipts', { financeCompanyId: fcA, amount: '40000000', bankRef: 'FT26348GIA777', receivedOn: today(), lines: [{ vehicleSaleId: sale2, amount: '40000000' }] }, key);
    expect([fake.status, fake.body.code]).toEqual([409, 'IDEMPOTENCY_CONFLICT']);
    expect((await pool.query(`select count(*)::int n from finance_receipts where id = $1`, [key])).rows[0].n).toBe(0);
    expect(await acct('ar_finance', fcA)).toBe('70000000');
    // Ghi lại đúng: chỉ xe 1, cùng mã giao dịch.
    const r = await call('quanlygia', 'POST', '/finance/receipts', { financeCompanyId: fcA, amount: '30000000', bankRef: 'FT26348GIA001', receivedOn: today(), lines: [{ vehicleSaleId: sale1, amount: '30000000' }] }, randomUUID());
    expect(r.status).toBe(201);
    const sales = await call('quanlygia', 'GET', `/finance/sales?financeCompanyId=${fcA}&open=1`);
    expect(sales.body.map((s: any) => [s.vin, s.remaining])).toEqual([[VIN2, '40000000']]);
    const a = (await call('quanlygia', 'GET', '/finance/summary')).body.find((x: any) => x.id === fcA);
    expect([a.owed, a.owedCount, a.collected, a.bookBalance]).toEqual(['40000000', 1, '30000000', '40000000']);
  });

  // Kiểm tra 14/12 (vòng 18, lỗi 2): màn Hóa đơn tính "Còn nợ" = tổng − khách trả, nên xe trả góp hiện như khách nợ 30–40tr.
  it('màn Hóa đơn: phần trả góp không tính là khách còn nợ', async () => {
    const all = await call('quanlygia', 'GET', '/reports/invoices?kinds=vehicle');
    expect(all.status).toBe(200);
    const row = all.body.rows.find((x: any) => x.id === sale1);
    expect([row.total, row.paid, row.financed]).toEqual(['50000000', '20000000', '30000000']);
    expect(all.body.summary.due).toBe('0');
    // Vòng 26: báo cáo cuối ngày có dòng đơn vị trả góp nợ thêm (70tr giao xe − 30tr đã về trong ngày).
    const daily = await call('quanlygia', 'GET', `/reports/daily?day=${today()}`);
    expect([daily.status, daily.body.newFinanceDebt, daily.body.newCustomerDebt]).toEqual([200, '40000000', '0']);
    const debt = await call('quanlygia', 'GET', '/reports/invoices?methods=debt');
    expect(debt.body.rows.map((x: any) => x.id)).not.toContain(sale1);
    expect(debt.body.rows.map((x: any) => x.id)).not.toContain(sale2);
  });

  it('trả thẳng như cũ: khách còn thiếu vẫn là nợ khách (cần duyệt cho nợ)', async () => {
    const id = randomUUID();
    expect((await call('tvbhgia', 'POST', '/vehicle-sales', order({ vin: VIN3, payments: [{ method: 'cash', amount: '20000000' }] }), id)).body.sale.paymentMode).toBe('full');
    expect((await call('tvbhgia', 'POST', `/vehicle-sales/${id}/deliver`, HO, randomUUID())).status).toBe(403);
  });
});

function today() {
  return new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);
}
