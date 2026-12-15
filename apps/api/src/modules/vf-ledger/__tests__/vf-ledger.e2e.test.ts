/** T13 qua HTTP thật: ghi nhận bảo hành duyệt (BV), khoản còn mở, tiền VinFast trả / trả VinFast / bù trừ (TV), sổ theo kỳ, đối soát dán bảng. */
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Decimal, vnDay } from '@vin/shared';
import { freshDb, TEST_DB_URL } from '../../../test-kit/db.js';
import { PostingEngine } from '../../ledger/index.js';
import { hashPassword } from '../../platform/index.js';

const VIN = 'RPXV6AAA000000021';
const tsv = (rows: string[][]) => rows.map((r) => r.join('\t')).join('\n');

describe.skipIf(!TEST_DB_URL)('T13: sổ công nợ VinFast, đối soát', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let base: string;
  let env: Awaited<ReturnType<typeof freshDb>>;
  const tokens: Record<string, string> = {};
  let clNo = '';
  const period = (() => {
    const d = vnDay(new Date());
    return `${d.slice(5, 7)}/${d.slice(0, 4)}`;
  })();

  beforeAll(async () => {
    env = await freshDb();
    pool = env.pool;
    process.env.DATABASE_URL = TEST_DB_URL;
    process.env.AUTH_SECRET = 's'.repeat(40);
    const h = await hashPassword('matkhau-gia-1');
    for (const [user, role] of [
      ['ketoangia', 'accountant'],
      ['tvbhgia', 'sales'],
      ['chugia', 'owner'],
    ]) {
      const u = await pool.query(`insert into users (username, full_name, password_hash, must_change_password) values ($1, $1, $2, false) returning id`, [user, h]);
      await pool.query(`insert into user_branch_roles select $1, $2, id from roles where code = $3`, [u.rows[0].id, env.hb.branchId, role]);
    }
    const b = env.hb.branchId;
    const wh = (await pool.query(`select id from warehouses where branch_id = $1 and kind = 'main'`, [b])).rows[0].id;
    const company = (await pool.query(`select company_id from branches where id = $1`, [b])).rows[0].company_id;
    await pool.query(`insert into items (company_id, kind, product_code, name, tracking, source) values ($1, 'vehicle', 'EH9M_2026_BLK', 'EH9M', 'serial', 'manual')`, [company]);
    const eng = new PostingEngine(env.db);
    const D = (n: number) => new Decimal(n);
    // Nhận xe (DO giả), nhận phụ tùng (DO giả), đợt claim DC đã gửi, giá vốn bảo hành chờ VinFast.
    await eng.post({ id: randomUUID(), docType: 'GRN', branchId: b, createdBy: null, stock: [{ warehouseId: wh, itemKind: 'vehicle', productCode: 'EH9M_2026_BLK', serial: VIN, qty: D(1), value: D(25_000_000) }], money: [{ account: 'inventory', amount: D(25_000_000), dmsRef: 'DOGIA01' }, { account: 'ap_vf', partner: 'VinFast', amount: D(-25_000_000), dmsRef: 'DOGIA01' }] });
    await eng.post({ id: randomUUID(), docType: 'GRN', branchId: b, createdBy: null, stock: [], money: [{ account: 'inventory', amount: D(3_000_000), dmsRef: 'DOGIA02' }, { account: 'ap_vf', partner: 'VinFast', amount: D(-3_000_000), dmsRef: 'DOGIA02' }] });
    const cl = await eng.post({ id: randomUUID(), docType: 'CL', branchId: b, createdBy: null, stock: [], money: [{ account: 'ar_vf_dc', amount: D(1_500_000) }, { account: 'revenue_vehicle', amount: D(-1_500_000) }] });
    clNo = cl.doc.docNo;
    await eng.post({ id: randomUUID(), docType: 'DV', branchId: b, createdBy: null, stock: [], money: [{ account: 'wty_pending', amount: D(400_000) }, { account: 'inventory', amount: D(-400_000) }] });
    const ro = (await pool.query(`insert into repair_orders (ro_no, branch_id, vin, opened_at, status, dms_ro_no) values ('RO-GIA-1', $1, $2, now(), 'closed', 'LSCGIA01') returning id`, [b, VIN])).rows[0].id;
    await pool.query(
      `insert into repair_order_lines (ro_id, line_no, line_type, product_code, name, pay_type, qty, unit_price, discount, amount, vat_rate, qty_issued, qty_returned, cost)
       values ($1, 1, 'part', 'PT-GIA', 'Phụ tùng giả', 'warranty', 1, 1000000, 0, 1000000, 10, 1, 0, 400000)`,
      [ro],
    );
    await pool.query(
      `insert into dms_warranty_claims (dms_wc_no, branch_id, dms_status, dms_ro_no, total_requested, approved_amount) values
        ('WCGIA01', $1, 'Đã duyệt', 'LSCGIA01', 1000000, 800000), ('WCGIA02', $1, 'Từ chối', 'LSCGIA01', 500000, null)`,
      [b],
    );
    const { AppModule } = await import('../../../app.module.js');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost') + '/api/v1';
    for (const n of ['ketoangia', 'tvbhgia', 'chugia']) {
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

  it('bảo hành VinFast duyệt: chờ ghi sổ → ghi một lần (doanh thu, giá vốn phần duyệt)', async () => {
    const p = await call('ketoangia', 'GET', '/vf-ledger/pending');
    expect(p.body.warranty.map((w: any) => w.dmsWcNo)).toEqual(['WCGIA01']);
    expect((await call('ketoangia', 'POST', '/vf-ledger/warranty/WCGIA02/book', undefined, randomUUID())).body.code).toBe('WTY_NOT_APPROVED');
    const b = await call('ketoangia', 'POST', '/vf-ledger/warranty/WCGIA01/book', undefined, randomUUID());
    // W40 (Gemini vòng 7): giá vốn 400.000đ chia theo tổng đề nghị cả hai ĐXBH (1.000.000 + 500.000 bị từ chối) → 400.000 × 800.000 / 1.500.000.
    expect([b.status, b.body.booking.cost]).toEqual([201, '213333']);
    expect((await call('ketoangia', 'POST', '/vf-ledger/warranty/WCGIA01/book', undefined, randomUUID())).body.duplicate).toBe(true);
    expect([await acct('ar_vf_warranty'), await acct('revenue_service'), await acct('cogs'), await acct('wty_pending')]).toEqual(['800000', '-800000', '213333', '186667']);
    expect((await call('ketoangia', 'GET', '/vf-ledger/pending')).body.warranty).toEqual([]);
  });

  it('khoản còn mở; tiền VinFast trả, trả VinFast, bù trừ — không vượt số còn mở', async () => {
    const o = await call('ketoangia', 'GET', '/vf-ledger/open');
    expect(o.body.map((x: any) => [x.account, x.ref, x.open])).toEqual([
      ['ap_vf', 'DOGIA01', '25000000'],
      ['ap_vf', 'DOGIA02', '3000000'],
      ['ar_vf_dc', clNo, '1500000'],
      ['ar_vf_warranty', 'WCGIA01', '800000'],
    ]);
    expect((await call('tvbhgia', 'POST', '/vf-payments', { kind: 'in', lines: [{ account: 'ar_vf_warranty', ref: 'WCGIA01', amount: '800000' }] }, randomUUID())).status).toBe(403);
    expect((await call('ketoangia', 'POST', '/vf-payments', { kind: 'in', lines: [{ account: 'ar_vf_warranty', ref: 'WCGIA01', amount: '900000' }] }, randomUUID())).body.code).toBe('VF_PAYMENT_OVER_OPEN');
    expect((await call('ketoangia', 'POST', '/vf-payments', { kind: 'in', lines: [{ account: 'ap_vf', ref: 'DOGIA01', amount: '1' }] }, randomUUID())).body.code).toBe('VF_PAYMENT_ACCOUNT');
    expect((await call('ketoangia', 'POST', '/vf-payments', { kind: 'in', lines: [{ account: 'ar_vf_gsm', ref: 'KHONGCO', amount: '1' }] }, randomUUID())).body.code).toBe('VF_ITEM_NOT_OPEN');
    const key = randomUUID();
    const pin = await call('ketoangia', 'POST', '/vf-payments', { kind: 'in', bankRef: 'UNCGIA01', lines: [{ account: 'ar_vf_warranty', ref: 'WCGIA01', amount: '800000' }] }, key);
    expect([pin.status, pin.body.docNo]).toEqual([201, expect.stringMatching(/^TV-/)]);
    expect((await call('ketoangia', 'POST', '/vf-payments', { kind: 'in', bankRef: 'UNCGIA01', lines: [{ account: 'ar_vf_warranty', ref: 'WCGIA01', amount: '800000' }] }, key)).body.duplicate).toBe(true);
    expect(
      (await call('ketoangia', 'POST', '/vf-payments', { kind: 'offset', lines: [{ account: 'ap_vf', ref: 'DOGIA02', amount: '1000000' }, { account: 'ar_vf_dc', ref: clNo, amount: '1500000' }] }, randomUUID())).body.code,
    ).toBe('VF_OFFSET_UNBALANCED');
    expect((await call('ketoangia', 'POST', '/vf-payments', { kind: 'offset', lines: [{ account: 'ap_vf', ref: 'DOGIA02', amount: '1500000' }, { account: 'ar_vf_dc', ref: clNo, amount: '1500000' }] }, randomUUID())).status).toBe(201);
    // Kiểm tra 13/12 (vòng 3, lỗi 1): trả tiền VinFast phải được duyệt; quá ngưỡng quản lý thì chủ đại lý duyệt.
    const outBody = { kind: 'out', bankRef: 'UNCGIA02', lines: [{ account: 'ap_vf', ref: 'DOGIA01', amount: '25000000' }] };
    const outKey = randomUUID();
    const need = await call('ketoangia', 'POST', '/vf-payments', outBody, outKey);
    expect([need.status, need.body.code, need.body.approval.level]).toEqual([403, 'VF_PAY_NEEDS_APPROVAL', 'owner']);
    const ask = await call('ketoangia', 'POST', '/approvals/requests', need.body.approval, randomUUID());
    expect((await call('chugia', 'POST', `/approvals/requests/${ask.body.id}/decision`, { approve: true })).body.status).toBe('approved');
    expect((await call('ketoangia', 'POST', '/vf-payments', { ...outBody, approvalId: ask.body.id }, outKey)).status).toBe(201);
    expect((await call('ketoangia', 'GET', '/vf-ledger/open')).body.map((x: any) => [x.ref, x.open])).toEqual([['DOGIA02', '1500000']]);
    expect([await acct('bank'), await acct('ap_vf'), await acct('ar_vf_dc')]).toEqual(['-24200000', '-1500000', '0']);
    const l = await call('ketoangia', 'GET', `/vf-ledger?period=${period}`);
    expect(l.body.accounts.find((a: any) => a.account === 'ap_vf')).toMatchObject({ opening: '0', debit: '26500000', credit: '28000000', closing: '-1500000' });
    const x = await fetch(`${base}/vf-ledger/export?period=${period}`, { headers: { authorization: `Bearer ${tokens.ketoangia}`, 'x-branch-id': env.hb.branchId } });
    expect([x.status, x.headers.get('content-type')]).toEqual([200, expect.stringContaining('spreadsheetml')]);
  });

  it('đối soát: dán bảng → so từng dòng, soạn câu trả lời; đã trả lời Không đồng ý → chờ kiểm lại; dán lại khớp → hết cảnh báo', async () => {
    const text = tsv([
      ['STT', 'Số chứng từ', 'Ngày chứng từ', 'Diễn giải', 'Phát sinh nợ', 'Phát sinh có'],
      ['1', 'DOGIA01', '01/12/2026', 'Xuất xe', '25.000.000', ''],
      ['2', 'UNCGIA02', '02/12/2026', 'Đại lý thanh toán', '', '25.000.000'],
      ['3', 'DOGIAX', '03/12/2026', 'Xuất xe khác', '30.000.000', ''],
      ['', 'Tổng cộng', '', '', '55.000.000', '25.000.000'],
    ]);
    expect((await call('ketoangia', 'POST', '/vf-recons', { period, group: 'vehicle', text: 'không phải bảng' })).body.code).toBe('RECON_PASTE_NO_HEADER');
    const r = await call('ketoangia', 'POST', '/vf-recons', { period, group: 'vehicle', text });
    expect(r.status).toBe(201);
    expect(r.body.lines.map((l: any) => [l.ref, l.result])).toEqual([
      ['DOGIA01', 'match'],
      ['UNCGIA02', 'match'],
      ['DOGIAX', 'vf_only'],
      [clNo, 'pm_only'],
    ]);
    expect(r.body.recon.answer.split('\n')[0]).toBe('Không đồng ý. Số theo sổ đại lý: -1.500.000; VinFast: 30.000.000.');
    expect(await alerts('RECON_VF_ONLY')).toEqual(['DOGIAX']);
    const a = await call('ketoangia', 'POST', `/vf-recons/${r.body.recon.id}/answered`, { agree: false });
    expect(a.body.recon.status).toBe('answered');
    expect(await alerts('RECON_RECHECK')).toEqual([r.body.recon.id]);
    expect((await call('ketoangia', 'POST', `/vf-recons/${r.body.recon.id}/answered`, { agree: false })).body.code).toBe('RECON_NOT_OPEN');

    const parts = tsv([
      ['Số chứng từ', 'Phát sinh nợ', 'Phát sinh có'],
      ['DOGIA02', '3.000.000', ''],
      ['WCGIA01', '', '800.000'],
      ['UNCGIA01', '800.000', ''],
    ]);
    const p = await call('ketoangia', 'POST', '/vf-recons', { period, group: 'parts', text: parts });
    expect([p.body.recon.agreeAll, p.body.recon.answer]).toEqual([true, 'Đồng ý. Số theo sổ đại lý: 3.000.000.']);

    // VinFast gửi lại kỳ xe (đã bỏ DOGIAX): lần cũ thay thế, hết cảnh báo cũ; để quá hạn chưa trả lời → RECON_DUE.
    const r2 = await call('ketoangia', 'POST', '/vf-recons', { period, group: 'vehicle', text: tsv([['Số chứng từ', 'Số tiền'], ['DOGIA01', '25.000.000'], ['UNCGIA02', '-25.000.000'], [clNo, '-1.500.000']]) });
    expect(r2.body.recon.agreeAll).toBe(true);
    expect([await alerts('RECON_VF_ONLY'), await alerts('RECON_RECHECK')]).toEqual([[], []]);
    await pool.query(`update vf_recons set created_at = now() - interval '5 days' where id = $1`, [r2.body.recon.id]);
    await call('ketoangia', 'GET', '/vf-recons');
    expect(await alerts('RECON_DUE')).toEqual(expect.arrayContaining([r2.body.recon.id]));
  });
  it('W51 vòng 8 (2.19): hủy phiếu tiền với VinFast, bấm lại cùng khóa → đúng một chứng từ đảo', async () => {
    const [tv] = (await pool.query(`select d.id, d.doc_no from documents d where d.doc_type = 'TV' and not exists (select 1 from documents r where r.reverses_id = d.id) order by d.created_at limit 1`)).rows;
    const key = randomUUID();
    const c1 = await call('chugia', 'POST', `/vf-payments/${tv.id}/cancel`, { reason: 'ghi nhầm khoản' }, key);
    expect([c1.status, !!c1.body.docNo]).toEqual([201, true]);
    const c2 = await call('chugia', 'POST', `/vf-payments/${tv.id}/cancel`, { reason: 'ghi nhầm khoản' }, key);
    expect([c2.status, c2.body.duplicate, c2.body.docNo]).toEqual([201, true, c1.body.docNo]);
    expect((await pool.query(`select count(*)::int n from documents where reverses_id = $1`, [tv.id])).rows[0].n).toBe(1);
  });

});
