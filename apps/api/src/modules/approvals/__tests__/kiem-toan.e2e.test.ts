/** W9: 15 điểm của báo cáo kiểm toán độc lập — mỗi điểm một kiểm thử, chạy như người dùng thật qua HTTP. */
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

describe.skipIf(!TEST_DB_URL)('W9: sửa theo kiểm toán', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let base: string;
  let env: Awaited<ReturnType<typeof freshDb>>;
  const tokens: Record<string, string> = {};
  let wh = '';
  let company = '';
  let cust = '';

  beforeAll(async () => {
    env = await freshDb();
    pool = env.pool;
    process.env.DATABASE_URL = TEST_DB_URL;
    process.env.AUTH_SECRET = 's'.repeat(40);
    const h = await hashPassword('matkhau-gia-1');
    for (const [user, role] of [
      ['thungan', 'cashier'],
      ['thungan2', 'cashier'],
      ['thungan3', 'cashier'],
      ['quanly', 'manager'],
      ['covan', 'service_advisor'],
      ['thukho', 'warehouse'],
    ]) {
      const u = await pool.query(`insert into users (username, full_name, password_hash, must_change_password) values ($1, $1, $2, false) returning id`, [user, h]);
      await pool.query(`insert into user_branch_roles select $1, $2, id from roles where code = $3`, [u.rows[0].id, env.hb.branchId, role]);
    }
    wh = (await pool.query(`select id from warehouses where branch_id = $1 and kind = 'main'`, [env.hb.branchId])).rows[0].id;
    company = (await pool.query(`select company_id from branches where id = $1`, [env.hb.branchId])).rows[0].company_id;
    for (const [kind, code, price, tracking] of [
      ['part', 'PT-A', '200000', 'qty'],
      ['part', 'PT-DEM', '100000', 'qty'],
      ['part', 'PT-B', '100000', 'qty'],
      ['labor', 'CV-BAODUONG', '500000', 'qty'],
      ['vehicle', 'XE-TEST', '30000000', 'serial'],
    ]) {
      const it = await pool.query(`insert into items (company_id, kind, product_code, name, tracking, source) values ($1, $2, $3, $3, $4, 'manual') returning id`, [company, kind, code, tracking]);
      await pool.query(`insert into item_prices (item_id, kind, price, effective_from, source) values ($1, 'retail', $2, now() - interval '1 day', 'manual')`, [it.rows[0].id, price]);
      // Xe: 30 ngày trước giá 28 triệu (điểm 12).
      if (kind === 'vehicle') await pool.query(`insert into item_prices (item_id, kind, price, effective_from, source) values ($1, 'retail', '28000000', now() - interval '60 day', 'manual')`, [it.rows[0].id]);
    }
    await new PostingEngine(env.db).post({
      id: randomUUID(),
      docType: 'OB',
      branchId: env.hb.branchId,
      createdBy: null,
      money: [],
      stock: [
        { warehouseId: wh, itemKind: 'part', productCode: 'PT-A', qty: new Decimal(100), value: new Decimal(12_000_000) },
        { warehouseId: wh, itemKind: 'part', productCode: 'PT-DEM', qty: new Decimal(10), value: new Decimal(600_000) },
        { warehouseId: wh, itemKind: 'part', productCode: 'PT-B', qty: new Decimal(100), value: new Decimal(6_000_000) },
      ],
    });
    const { AppModule } = await import('../../../app.module.js');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost') + '/api/v1';
    for (const n of ['thungan', 'thungan2', 'thungan3', 'quanly', 'covan', 'thukho']) {
      const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: n, password: 'matkhau-gia-1' }) });
      tokens[n] = ((await r.json()) as { token: string }).token;
    }
    await call('thungan', 'POST', '/cash/shifts', { openingCash: '1000000' }, randomUUID());
    await call('quanly', 'POST', '/cash/shifts', { openingCash: '5000000' }, randomUUID());
    cust = (await call('thungan', 'POST', '/customers', { name: 'Khách giả', phone: '0912345678' })).body.id;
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
  /** Gửi lệnh; bị chặn cần duyệt thì xin duyệt, quản lý duyệt, gửi lại kèm approvalId. */
  const withApproval = async (user: string, method: string, path: string, body: Record<string, unknown>, key = randomUUID()) => {
    const first = await call(user, method, path, body, key);
    if (first.status !== 403 || !first.body?.approval) return { first, final: first };
    const ask = await call(user, 'POST', '/approvals/requests', first.body.approval, randomUUID());
    expect((await call('quanly', 'POST', `/approvals/requests/${ask.body.id}/decision`, { approve: true })).body.status).toBe('approved');
    return { first, final: await call(user, method, path, { ...body, approvalId: ask.body.id }, key) };
  };
  const onHand = async (code: string) => Number((await pool.query(`select coalesce(sum(qty),0) n from stock_ledger where product_code = $1 and warehouse_id = $2`, [code, wh])).rows[0].n);
  const expectedOf = async (user: string) => (await call('quanly', 'GET', '/cash/shifts')).body.find((s: any) => s.cashier === user && s.status === 'open')?.expectedCash;

  it('1. Nộp ngân hàng: phải có mã giao dịch, không quá tiền trong két, quản lý duyệt', async () => {
    expect((await call('thungan', 'POST', '/cash/vouchers', { kind: 'deposit_bank', amount: '500000' }, randomUUID())).body.code).toBe('BANK_REF_REQUIRED');
    expect((await call('thungan', 'POST', '/cash/vouchers', { kind: 'deposit_bank', amount: '5000000', bankRef: 'NOP-GIA-01' }, randomUUID())).body.code).toBe('DEPOSIT_OVER_CASH');
    const r = await withApproval('thungan', 'POST', '/cash/vouchers', { kind: 'deposit_bank', amount: '500000', bankRef: 'NOP-GIA-01' });
    expect([r.first.status, r.first.body.code, r.final.status]).toEqual([403, 'DEPOSIT_NEEDS_APPROVAL', 201]);
    expect(await expectedOf('thungan')).toBe('500000');
  });

  it('2. Hạn mức chi ngày: gửi 8 phiếu cùng lúc không lách được', async () => {
    const rs = await Promise.all(Array.from({ length: 8 }, () => call('thungan', 'POST', '/cash/vouchers', { kind: 'expense', amount: '200000', note: 'mua đồ' }, randomUUID())));
    expect(rs.filter((r) => r.status === 201)).toHaveLength(2);
    expect(rs.filter((r) => r.body?.code === 'EXPENSE_NEEDS_APPROVAL')).toHaveLength(6);
    // Quản lý tự lập phiếu chi được (quyền mặc định), có ghi vào lịch sử duyệt là tự duyệt.
    expect((await call('quanly', 'POST', '/cash/vouchers', { kind: 'expense', amount: '900000', note: 'sửa mái tôn' }, randomUUID())).status).toBe(201);
    const hist = (await call('quanly', 'GET', '/approvals/requests')).body;
    expect(hist.some((h: any) => h.kind === 'expense' && h.self && h.requestedByName === 'quanly')).toBe(true);
  });

  it('3. Chuyển khoản phải có mã giao dịch; đối chiếu sao kê tìm ra dòng "chuyển khoản" không có tiền về', async () => {
    const bad = await call('thungan', 'POST', '/pos/sales', { warehouseId: wh, lines: [{ productCode: 'PT-A', qty: '1' }], payments: [{ method: 'bank', amount: '200000' }] }, randomUUID());
    expect(bad.status).toBe(400);
    for (const ref of ['FT26001', 'FT26002']) expect((await call('thungan', 'POST', '/pos/sales', { warehouseId: wh, lines: [{ productCode: 'PT-A', qty: '1' }], payments: [{ method: 'bank', amount: '200000', ref }] }, randomUUID())).status).toBe(201);
    const rec = await call('quanly', 'POST', '/cash/bank/reconcile', { lines: [{ amount: '200000', text: 'NGUYEN VAN A CK FT26001 mua phu tung' }, { amount: '500000', text: 'Nop tien NOP-GIA-01' }, { amount: '999', text: 'phi' }] });
    expect([rec.body.matched.length, rec.body.unmatched.map((u: any) => u.amount)]).toEqual([2, ['999']]);
    // FT26002 không có trên sao kê: còn trong danh sách chờ khớp để kế toán hỏi thu ngân.
    expect(rec.body.pending.map((x: any) => x.bankRef)).toEqual(['FT26002']);
  });

  it('4. Bán quầy cho khách nợ cần quản lý duyệt', async () => {
    const r = await withApproval('thungan', 'POST', '/pos/sales', { warehouseId: wh, customerId: cust, lines: [{ productCode: 'PT-A', qty: '1' }], payments: [] });
    expect([r.first.body.code, r.final.status, r.final.body.sale.debt]).toEqual(['DEBT_NEEDS_APPROVAL', 201, '200000']);
  });

  it('5. Xưởng: giá công gõ thấp hơn bảng giá, dòng nội bộ phải duyệt; phiếu duyệt đúng số tiền', async () => {
    const body = { vin: 'RLLTEST0000000001', customerId: cust, lines: [{ lineType: 'labor', productCode: 'CV-BAODUONG', qty: '1', unitPrice: '1000' }, { lineType: 'part', productCode: 'PT-A', qty: '2', payType: 'internal' }] };
    const first = await call('covan', 'POST', '/workshop/repair-orders', body, randomUUID());
    expect([first.status, first.body.code, first.body.approval.amount]).toEqual([403, 'RO_PRICE_NEEDS_APPROVAL', String(499_000 + 400_000)]);
    // Duyệt số nhỏ hơn thì không dùng được.
    const small = await call('covan', 'POST', '/approvals/requests', { ...first.body.approval, amount: '1000' }, randomUUID());
    await call('quanly', 'POST', `/approvals/requests/${small.body.id}/decision`, { approve: true });
    expect((await call('covan', 'POST', '/workshop/repair-orders', { ...body, approvalId: small.body.id }, randomUUID())).body.code).toBe('APPROVAL_INVALID');
    const r = await withApproval('covan', 'POST', '/workshop/repair-orders', body);
    expect([r.final.status, r.final.body.ro.customerTotal]).toEqual([201, '1000']);
    // Gõ giá công cho việc đã có giá mà không thấp hơn: không cần duyệt.
    expect((await call('covan', 'POST', '/workshop/repair-orders', { vin: 'RLLTEST0000000002', customerId: cust, lines: [{ lineType: 'labor', productCode: 'CV-BAODUONG', qty: '1', unitPrice: '600000' }] }, randomUUID())).status).toBe(201);
  });

  it('6. Kiểm kê: bán trong lúc đang đếm không bị trừ hai lần', async () => {
    const c = await call('thukho', 'POST', '/inventory/counts', { warehouseId: wh, kind: 'cycle' }, randomUUID());
    expect((await call('thungan', 'POST', '/pos/sales', { warehouseId: wh, lines: [{ productCode: 'PT-DEM', qty: '3' }], payments: [{ method: 'cash', amount: '300000' }] }, randomUUID())).status).toBe(201);
    expect((await call('thukho', 'PUT', `/inventory/counts/${c.body.id}/entries`, { counts: [{ productCode: 'PT-DEM', qty: '7' }] })).status).toBe(200);
    // Bán thêm 1 sau lúc đếm: trên kệ còn 6, sổ 6.
    expect((await call('thungan', 'POST', '/pos/sales', { warehouseId: wh, lines: [{ productCode: 'PT-DEM', qty: '1' }], payments: [{ method: 'cash', amount: '100000' }] }, randomUUID())).status).toBe(201);
    const sub = await call('thukho', 'POST', `/inventory/counts/${c.body.id}/submit`, { blank: 'skip' });
    expect(sub.body.diffs.filter((d: any) => d.productCode === 'PT-DEM')).toEqual([]);
    expect(await onHand('PT-DEM')).toBe(6);
  });

  it('7. Tiền cọc giữ lại sau khi hủy đơn xe: trả lại được (quản lý duyệt)', async () => {
    const s = await call('thungan', 'POST', '/vehicle-sales', { customerId: cust, productCode: 'XE-TEST', model: 'Test', batteryService: 'Thuê pin', payments: [{ method: 'cash', amount: '3000000' }] }, randomUUID());
    expect(s.status).toBe(201);
    expect((await call('quanly', 'POST', `/vehicle-sales/${s.body.sale.id}/cancel`, { reason: 'khách đổi ý', refund: false }, randomUUID())).status).toBe(201);
    expect((await call('thungan', 'GET', `/customers/${cust}`)).body.deposit).toBe('3000000');
    expect((await call('thungan', 'POST', '/cash/vouchers', { kind: 'deposit_refund', amount: '3000001', customerId: cust, note: 'trả cọc' }, randomUUID())).body.code).toBe('DEPOSIT_REFUND_OVER');
    const r = await withApproval('thungan', 'POST', '/cash/vouchers', { kind: 'deposit_refund', amount: '3000000', customerId: cust, note: 'trả cọc khách đổi ý' });
    expect([r.first.body.code, r.final.status, r.final.body.docNo.slice(0, 3)]).toEqual(['DEPOSIT_REFUND_NEEDS_APPROVAL', 201, 'HX-']);
    expect((await call('thungan', 'GET', `/customers/${cust}`)).body.deposit).toBe('0');
  });

  it('8. Quản lý mặc định: lập phiếu chi, hủy đơn có tiền, tự giảm giá; thu ngân xin duyệt giảm giá', async () => {
    const s = await call('thungan', 'POST', '/pos/sales', { warehouseId: wh, lines: [{ productCode: 'PT-A', qty: '1' }], payments: [{ method: 'cash', amount: '200000' }] }, randomUUID());
    expect((await call('quanly', 'POST', `/pos/sales/${s.body.sale.id}/cancel`, { reason: 'khách trả lại' }, randomUUID())).status).toBe(201);
    expect((await call('quanly', 'POST', '/pos/sales', { warehouseId: wh, lines: [{ productCode: 'PT-A', qty: '1', discount: '50000' }], payments: [{ method: 'cash', amount: '150000' }] }, randomUUID())).status).toBe(201);
    const r = await withApproval('thungan', 'POST', '/pos/sales', { warehouseId: wh, lines: [{ productCode: 'PT-A', qty: '1', discount: '50000' }], payments: [{ method: 'cash', amount: '150000' }] });
    expect([r.first.body.code, r.final.status]).toEqual(['DISCOUNT_NEEDS_APPROVAL', 201]);
    // Quản lý không tự duyệt phiếu xin duyệt của chính mình.
    const own = await call('quanly', 'POST', '/approvals/requests', { kind: 'expense', amount: '1', summary: 'thử' }, randomUUID());
    expect((await call('quanly', 'POST', `/approvals/requests/${own.body.id}/decision`, { approve: true })).body.code).toBe('APPROVAL_SELF');
  });

  it('9. Thiếu nhỏ mỗi ca cộng dồn trong tháng: quá ngưỡng thì phải duyệt', async () => {
    const st: string[] = [];
    // W16 két chung: mở ca đúng số người trước để lại (lệch tiền đầu ca cần duyệt), mỗi ca thiếu 49.000.
    for (let i = 0; i < 5; i++) {
      const last = Math.round(Number((await pool.query(`select counted_cash c from cash_shifts where branch_id = $1 and counted_cash is not null order by closed_at desc limit 1`, [env.hb.branchId])).rows[0]?.c ?? 2000000));
      const r = await call('thungan2', 'POST', '/cash/shifts', { openingCash: String(last) }, randomUUID());
      expect(r.status).toBe(201);
      st.push((await call('thungan2', 'POST', '/cash/shifts/close', { countedCash: String(last - 49000) })).body.status);
    }
    // 49.000 × 4 = 196.000 (dưới 200.000) tự đóng; ca thứ 5 cộng dồn 245.000 → chờ duyệt.
    expect(st).toEqual(['closed', 'closed', 'closed', 'closed', 'pending_approval']);
  });

  it('10. Trả lại một phần, gỡ số hóa đơn, hủy phiếu chi, sửa nhầm hình thức thu', async () => {
    const s = await call('thungan', 'POST', '/pos/sales', { warehouseId: wh, lines: [{ productCode: 'PT-B', qty: '3' }], payments: [{ method: 'cash', amount: '300000' }] }, randomUUID());
    const before = await onHand('PT-B');
    const r = await withApproval('thungan', 'POST', `/pos/sales/${s.body.sale.id}/return`, { lines: [{ productCode: 'PT-B', qty: '1' }], reason: 'khách trả 1 cái' });
    expect([r.first.body.code, r.final.status, r.final.body.refund, r.final.body.docNo.slice(0, 3)]).toEqual(['RETURN_NEEDS_APPROVAL', 201, '100000', 'TH-']);
    expect(await onHand('PT-B')).toBe(before + 1);
    expect((await call('quanly', 'POST', `/pos/sales/${s.body.sale.id}/return`, { lines: [{ productCode: 'PT-B', qty: '3' }], reason: 'trả quá' }, randomUUID())).body.code).toBe('RETURN_TOO_MUCH');
    expect((await call('quanly', 'POST', `/pos/sales/${s.body.sale.id}/cancel`, { reason: 'hủy' }, randomUUID())).body.code).toBe('SALE_HAS_RETURNS');
    // Số hóa đơn: thu ngân ghi được, không sửa/gỡ được; quản lý gỡ được.
    expect((await call('thungan', 'PATCH', `/pos/sales/${s.body.sale.id}/invoice`, { invoiceNo: 'HD001' })).status).toBe(200);
    expect((await call('thungan', 'PATCH', `/pos/sales/${s.body.sale.id}/invoice`, { invoiceNo: 'HD002' })).body.code).toBe('INVOICE_LOCKED');
    expect((await call('thungan', 'PATCH', `/pos/sales/${s.body.sale.id}/invoice`, { invoiceNo: null })).status).toBe(403);
    expect((await call('quanly', 'PATCH', `/pos/sales/${s.body.sale.id}/invoice`, { invoiceNo: null })).body.invoiceNo).toBeNull();
    // Hủy phiếu chi lập tay.
    const pc = await call('quanly', 'POST', '/cash/vouchers', { kind: 'expense', amount: '10000', note: 'ghi nhầm' }, randomUUID());
    const pcId = (await pool.query(`select id from documents where doc_no = $1`, [pc.body.docNo])).rows[0].id;
    expect((await call('quanly', 'POST', `/cash/vouchers/${pcId}/cancel`, { reason: 'ghi nhầm' }, randomUUID())).body.docNo).toMatch(/-HUY$/);
    // Thu ngân bấm nhầm "chuyển khoản" mà khách trả tiền mặt: quản lý sửa, két phải có thêm số đó.
    const was = new Decimal(await expectedOf('thungan'));
    const b = await call('thungan', 'POST', '/pos/sales', { warehouseId: wh, lines: [{ productCode: 'PT-B', qty: '1' }], payments: [{ method: 'bank', amount: '100000', ref: 'FT26NHAM01' }] }, randomUUID());
    const payId = (await pool.query(`select id from payments where ref_id = $1`, [b.body.sale.id])).rows[0].id;
    expect((await call('thungan', 'POST', `/cash/payments/${payId}/fix`, { method: 'cash', reason: 'bấm nhầm' }, randomUUID())).status).toBe(403);
    expect((await call('quanly', 'POST', `/cash/payments/${payId}/fix`, { method: 'cash', reason: 'bấm nhầm' }, randomUUID())).body.docNo.slice(0, 3)).toBe('SK-');
    expect(await expectedOf('thungan')).toBe(was.plus(100000).toFixed(0));
    // W12: sửa lần hai trên cùng dòng bị chặn (sẽ đảo số tiền gốc lần nữa).
    expect((await call('quanly', 'POST', `/cash/payments/${payId}/fix`, { method: 'bank', bankRef: 'FT26NHAM02', reason: 'sửa lại' }, randomUUID())).body.code).toBe('PAYMENT_ALREADY_FIXED');
    expect(await expectedOf('thungan')).toBe(was.plus(100000).toFixed(0));
  });

  it('11. Đơn nhiều mã ghi đảo thứ tự gửi cùng lúc: không kẹt khóa', async () => {
    const rs = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        call('thungan', 'POST', '/pos/sales', { warehouseId: wh, lines: i % 2 ? [{ productCode: 'PT-A', qty: '1' }, { productCode: 'PT-B', qty: '1' }] : [{ productCode: 'PT-B', qty: '1' }, { productCode: 'PT-A', qty: '1' }], payments: [{ method: 'cash', amount: '300000' }] }, randomUUID()),
      ),
    );
    expect(rs.map((r) => r.status)).toEqual(Array(10).fill(201));
  });

  it('12. Bán xe lấy giá ngày cũ thấp hơn: cần duyệt phần chênh', async () => {
    const d = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10);
    const r = await withApproval('thungan', 'POST', '/vehicle-sales', { customerId: cust, productCode: 'XE-TEST', model: 'Test', batteryService: 'Thuê pin', priceDate: d });
    expect([r.first.body.code, r.first.body.approval.amount, r.final.status, r.final.body.sale.listPrice]).toEqual(['PRICE_DATE_NEEDS_APPROVAL', '2000000', 201, '28000000']);
  });

  it('14. Kết ca đúng lúc đang thu tiền: khoản thu hoặc vào ca trước khi kết, hoặc bị từ chối', async () => {
    // W15 két chung: tiền đầu ca = số đếm lúc kết ca gần nhất ở chi nhánh.
    const last = (await pool.query(`select counted_cash::text c from cash_shifts where branch_id = $1 and counted_cash is not null order by closed_at desc limit 1`, [env.hb.branchId])).rows[0]?.c ?? '0';
    const opening = Math.round(Number(last));
    expect((await call('thungan3', 'POST', '/cash/shifts', { openingCash: String(opening) }, randomUUID())).status).toBe(201);
    const [sale, close] = await Promise.all([
      call('thungan3', 'POST', '/pos/sales', { warehouseId: wh, lines: [{ productCode: 'PT-B', qty: '1' }], payments: [{ method: 'cash', amount: '100000' }] }, randomUUID()),
      call('thungan3', 'POST', '/cash/shifts/close', { countedCash: '0' }),
    ]);
    const shift = (await pool.query(`select s.id, s.expected_cash from cash_shifts s join users u on u.id = s.user_id where u.username = 'thungan3'`)).rows[0];
    const inShift = (await pool.query(`select coalesce(sum(amount),0)::text s from payments where shift_id = $1`, [shift.id])).rows[0].s;
    expect(close.status).toBe(201);
    if (sale.status === 201) expect(Number(shift.expected_cash) - opening).toBe(Number(inShift));
    else expect([sale.body.code, inShift]).toEqual(['SHIFT_NOT_OPEN', '0']);
  });
});
