/** T12B qua HTTP thật: chính sách, file Danh sách đơn hàng claim, mở đợt tuần, thả PDF, bộ hồ sơ, đã gửi (CL), bị từ chối → mở lại, GSM (GS). */
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import ExcelJS from 'exceljs';
import { PDFDocument } from 'pdf-lib';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { screenByCode } from '@vin/dms';
import { dmsLabel, type DmsFieldKey } from '@vin/shared';
import { freshDb, TEST_DB_URL } from '../../../test-kit/db.js';
import { hashPassword } from '../../platform/index.js';

const VIN1 = 'RPXV6AAA000000011';
const VIN2 = 'RPXV6AAA000000012';
const VIN3 = 'RPXV6AAA000000013';

async function pdf(text: string) {
  const d = await PDFDocument.create();
  // Cố định ngày tạo: cùng nội dung → cùng bytes, không phụ thuộc giây đồng hồ
  d.setCreationDate(new Date(0));
  d.setModificationDate(new Date(0));
  d.addPage([200, 200]).drawText(text, { x: 10, y: 100, size: 10 });
  return Buffer.from(await d.save());
}
const dmy = (d: Date) => `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;

describe.skipIf(!TEST_DB_URL)('T12B: claim DC, GSM', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let base: string;
  let env: Awaited<ReturnType<typeof freshDb>>;
  const tokens: Record<string, string> = {};
  const sale: Record<string, string> = {};
  let batchId = '';

  beforeAll(async () => {
    env = await freshDb();
    pool = env.pool;
    process.env.DATABASE_URL = TEST_DB_URL;
    process.env.AUTH_SECRET = 's'.repeat(40);
    const h = await hashPassword('matkhau-gia-1');
    for (const [user, role] of [
      ['ketoangia', 'accountant'],
      ['tvbhgia', 'sales'],
      ['quanlygia', 'manager'],
      ['chugia', 'owner'],
    ]) {
      const u = await pool.query(`insert into users (username, full_name, password_hash, must_change_password) values ($1, $1, $2, false) returning id`, [user, h]);
      await pool.query(`insert into user_branch_roles select $1, $2, id from roles where code = $3`, [u.rows[0].id, env.hb.branchId, role]);
    }
    await pool.query(`update branches set dms_alerts_from = '2026-01-01' where id = $1`, [env.hb.branchId]);
    const company = (await pool.query(`select company_id from branches where id = $1`, [env.hb.branchId])).rows[0].company_id;
    const cus = (await pool.query(`insert into customers (company_id, name, phone) values ($1, 'Khách Giả', '0900000011') returning id`, [company])).rows[0].id;
    // Ba xe đã giao, đã xuất hóa đơn (dữ liệu giả, ghi thẳng để thử phần claim).
    for (const [k, vin, so, daysAgo] of [
      ['s1', VIN1, 'N64703VSO26129001', 3],
      ['s2', VIN2, 'N64703VSO26129002', 2],
      ['s3', VIN3, 'N64703VSO26129003', 2],
    ] as const) {
      const id = randomUUID();
      await pool.query(
        `insert into vehicle_sales (id, branch_id, customer_id, status, product_code, model, battery_service, price_date, list_price, total, vat_rate, paid, vin, delivered_at, dms_so_code, dms_status, dms_invoiced_at)
         values ($1, $2, $3, 'delivered', 'EH9M_2026_BLK', 'EH9M_2026', 'Thuê 1 Pin', current_date, 30000000, 30000000, 10, 30000000, $4, now(), $5, 'Đã giao xe', now() - ($6 || ' days')::interval)`,
        [id, env.hb.branchId, cus, vin, so, String(daysAgo)],
      );
      sale[k] = id;
    }
    const { AppModule } = await import('../../../app.module.js');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost') + '/api/v1';
    for (const n of ['ketoangia', 'tvbhgia', 'quanlygia', 'chugia']) {
      const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: n, password: 'matkhau-gia-1' }) });
      tokens[n] = ((await r.json()) as { token: string }).token;
    }
  });
  afterAll(async () => {
    await app?.close();
    await pool?.end();
  });

  const auth = (user: string) => ({ authorization: `Bearer ${tokens[user]}`, 'x-branch-id': env.hb.branchId });
  const call = async (user: string, method: string, path: string, body?: unknown, key?: string) => {
    const r = await fetch(`${base}${path}`, {
      method,
      headers: { ...auth(user), ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(key ? { 'idempotency-key': key } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, body: (await r.json().catch(() => null)) as any };
  };
  const acct = async (a: string) => (await pool.query(`select coalesce(sum(amount),0)::text s from money_ledger where account = $1`, [a])).rows[0].s;
  const alerts = async (code: string) => (await pool.query(`select coalesce(ref_id::text, dms_ref) r from alerts where code = $1 and resolved_at is null order by 1`, [code])).rows.map((r) => r.r);
  const dropDms = async (code: string, rows: Partial<Record<DmsFieldKey, string>>[]) => {
    const screen = screenByCode(code)!;
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Sheet1');
    ws.addRow(screen.fields.map((f) => dmsLabel(f.key as DmsFieldKey)));
    for (const v of rows) ws.addRow(screen.fields.map((f) => v[f.key as DmsFieldKey] ?? ''));
    const fd = new FormData();
    fd.append('file', new Blob([(await wb.xlsx.writeBuffer()) as ArrayBuffer]), `${code}_N64703_GIA.xlsx`);
    const r = await fetch(`${base}/dms-imports`, { method: 'POST', headers: auth('ketoangia'), body: fd });
    const j = (await r.json()) as any;
    expect([r.status, j.screen, j.errorRows]).toEqual([201, code, []]);
    return j;
  };
  const upload = async (kind: string, files: [string, Buffer][]) => {
    const fd = new FormData();
    for (const [n, b] of files) fd.append('files', new Blob([b]), n);
    const r = await fetch(`${base}/claim-files?kind=${kind}`, { method: 'POST', headers: auth('ketoangia'), body: fd });
    return { status: r.status, body: (await r.json()) as any };
  };

  it('chính sách + file Danh sách đơn hàng claim: đơn đã tạo trên DMS không vào đợt; báo đơn lâu chưa claim', async () => {
    expect((await call('tvbhgia', 'GET', '/claim-batches')).status).toBe(403);
    const pol = { code: 'HT-EH9M-12', name: 'Hỗ trợ EH9M tháng 12 (giả)', modelPrefix: 'eh9m', amount: '1500000', validFrom: '2026-01-01', needsThanks: true };
    // W43 (người thử 09/12): tiền chương trình VinFast không tính vào ngưỡng ưu đãi → quản lý / kế toán tạo chương trình giả = tự giảm giá.
    // Thêm mới, đổi tiền / mẫu xe / ngày: chủ đại lý duyệt.
    for (const who of ['ketoangia', 'quanlygia']) {
      const no = await call(who, 'PUT', '/claim-policies', pol);
      expect([who, no.status, no.body.code, no.body.approval?.level]).toEqual([who, 403, 'VF_PROGRAM_NEEDS_OWNER', 'owner']);
    }
    const p = await call('chugia', 'PUT', '/claim-policies', pol);
    expect([p.status, p.body.modelPrefix]).toEqual([200, 'EH9M']);
    // Chỉ sửa tên, ghi chú: không cần duyệt. Đổi tiền: lại cần.
    expect((await call('quanlygia', 'PUT', '/claim-policies', { ...pol, name: 'Hỗ trợ EH9M T12 (giả)', note: 'số TB giả' })).status).toBe(200);
    expect((await call('quanlygia', 'PUT', '/claim-policies', { ...pol, amount: '9000000' })).body.code).toBe('VF_PROGRAM_NEEDS_OWNER');
    const up = { ...pol, code: 'HT-EH9M-12B', amount: '900000' };
    const need = await call('quanlygia', 'PUT', '/claim-policies', up);
    expect(need.body.code).toBe('VF_PROGRAM_NEEDS_OWNER');
    const ask = await call('quanlygia', 'POST', '/approvals/requests', need.body.approval, randomUUID());
    expect((await call('quanlygia', 'POST', `/approvals/requests/${ask.body.id}/decision`, { approve: true })).status).toBe(403);
    expect((await call('chugia', 'POST', `/approvals/requests/${ask.body.id}/decision`, { approve: true })).status).toBeLessThan(300);
    // Duyệt 900.000 không dùng được cho 9.000.000; dùng đúng thì lưu được.
    expect((await call('quanlygia', 'PUT', '/claim-policies', { ...up, amount: '9000000', approvalId: ask.body.id })).body.code).toBe('APPROVAL_INVALID');
    expect((await call('quanlygia', 'PUT', '/claim-policies', { ...up, approvalId: ask.body.id })).status).toBe(200);
    const now = new Date();
    const old = new Date(now.getTime() - 20 * 86_400_000);
    await dropDms('claim_orders', [
      { dealerCode: 'N64703', dmsSoCode: 'N64703VSO26129001', vin: VIN1, claimStatus: 'Chưa tạo', claimAmount: '1.500.000', dmsEinvoiceNo: '0000101', invoicedAt: dmy(now) },
      { dealerCode: 'N64703', dmsSoCode: 'N64703VSO26129002', vin: VIN2, claimStatus: 'Chưa tạo', claimAmount: '2.000.000', dmsEinvoiceNo: '0000102', invoicedAt: dmy(now) },
      { dealerCode: 'N64703', dmsSoCode: 'N64703VSO26129003', vin: VIN3, claimStatus: 'Đã tạo', claimAmount: '1.500.000', dmsDcNo: 'DCGIA-OLD', dmsEinvoiceNo: '0000103', invoicedAt: dmy(now) },
      { dealerCode: 'N64703', dmsSoCode: 'N64703VSO26129009', claimStatus: 'Chưa tạo', claimAmount: '1.500.000', invoicedAt: dmy(old) },
    ]);
    expect(await alerts('CLAIM_ORDER_NO_DC')).toEqual(['N64703VSO26129009']);
    const el = await call('ketoangia', 'GET', '/claim-batches/eligible');
    expect(el.body.map((x: any) => x.vin)).toEqual([VIN1, VIN2]);
  });

  it('mở đợt: tick sẵn, tổng tiền; thiếu file thì không tạo hồ sơ; khác số DMS thì báo', async () => {
    const key = randomUUID();
    const c = await call('ketoangia', 'POST', '/claim-batches', {}, key);
    expect([c.status, c.body.duplicate, c.body.batch.total, c.body.batch.batchNo]).toEqual([201, false, '3000000', expect.stringMatching(/^DC-N64703-\d{4}-01$/)]);
    batchId = c.body.batch.id;
    expect((await call('ketoangia', 'POST', '/claim-batches', {}, key)).body.duplicate).toBe(true);
    expect(await alerts('CLAIM_ORDER_NO_DC')).toEqual(['N64703VSO26129009']);
    const v = await call('ketoangia', 'GET', `/claim-batches/${batchId}`);
    expect(v.body.ready).toBe(false);
    expect(v.body.lines.map((l: any) => [l.vin, l.invoiceNo, l.problems.length])).toEqual([
      [VIN1, '0000101', 2],
      [VIN2, '0000102', 3],
    ]);
    expect((await call('ketoangia', 'POST', `/claim-batches/${batchId}/dossier`)).body.code).toBe('CLAIM_DOSSIER_INCOMPLETE');
    expect((await call('ketoangia', 'POST', '/claim-batches', {}, randomUUID())).body.code).toBe('CLAIM_NOTHING_ELIGIBLE');
  });

  it('thả PDF hàng loạt: tự gắn theo số hóa đơn / số khung; bộ hồ sơ đúng thứ tự, tải được', async () => {
    const inv = await upload('invoice', [
      ['HD_0000102.pdf', await pdf('hoa don 102')],
      ['HD_0000101.pdf', await pdf('hoa don 101')],
      ['khong-ro.pdf', await pdf('x')],
      ['ghi-chu.pdf', Buffer.from('khong phai pdf')],
    ]);
    expect(inv.body.files.map((f: any) => f.status)).toEqual(['linked', 'linked', 'unmatched', 'not_pdf']);
    expect((await upload('invoice', [['HD_0000101-lan2.pdf', await pdf('hoa don 101')]])).body.files[0].status).toBe('duplicate');
    const th = await upload('thanks', [[`tri-an-${VIN1}.pdf`, await pdf('tri an 1')]]);
    expect(th.body.files[0].status).toBe('linked');
    // Xe 2 chưa có tri ân, gắn tay file chưa nhận ra
    expect((await call('ketoangia', 'POST', `/claim-batches/${batchId}/dossier`)).body.code).toBe('CLAIM_DOSSIER_INCOMPLETE');
    const th2 = await upload('thanks', [['anh-chup.pdf', await pdf('tri an 2')]]);
    expect(th2.body.files[0].status).toBe('unmatched');
    const ln = await call('ketoangia', 'POST', `/claim-files/${th2.body.files[0].fileId}/link`, { batchId, vehicleSaleId: sale.s2 });
    expect([ln.body.ready, ln.body.lines[1].problems]).toEqual([true, ['Số tiền khác DMS (2000000)']]);
    const b = await call('ketoangia', 'POST', `/claim-batches/${batchId}/dossier`);
    expect(b.body.files.map((f: any) => f.name.replace(/DC-N64703-\d{4}-01/, 'X'))).toEqual(['01-Bang-ke-X.xlsx', '02-De-nghi-thanh-toan-X.xlsx', '03-Hoa-don-X.pdf', '04-Tri-an-X.pdf']);
    const r = await fetch(`${base}/claim-batches/${batchId}/dossier/${b.body.files[2].name}`, { headers: auth('ketoangia') });
    expect(r.status).toBe(200);
    const merged = await PDFDocument.load(new Uint8Array(await r.arrayBuffer()));
    expect(merged.getPageCount()).toBe(2);
    const x = await fetch(`${base}/claim-batches/${batchId}/dossier/${b.body.files[0].name}`, { headers: auth('ketoangia') });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await x.arrayBuffer()) as ArrayBuffer);
    const ws = wb.worksheets[0]!;
    expect([ws.getRow(5).getCell(3).value, ws.getRow(6).getCell(3).value, ws.getRow(7).getCell(8).value]).toEqual([VIN1, VIN2, 3000000]);
  });

  it('đã gửi trên DMS → ghi VinFast nợ; HO từ chối → mở lại (đảo), bỏ xe lệch, gửi lại', async () => {
    const key = randomUUID();
    const s = await call('ketoangia', 'POST', `/claim-batches/${batchId}/sent`, {}, key);
    expect([s.status, s.body.batch.status]).toEqual([201, 'sent']);
    expect((await call('ketoangia', 'POST', `/claim-batches/${batchId}/sent`, {}, key)).body.duplicate).toBe(true);
    expect([await acct('ar_vf_dc'), await acct('revenue_vehicle')]).toEqual(['3000000', '-3000000']);
    expect((await call('ketoangia', 'POST', `/claim-batches/${batchId}/lines`, { lines: [{ vehicleSaleId: sale.s2, included: false }] })).body.code).toBe('CLAIM_BATCH_LOCKED');

    const now = new Date();
    await dropDms('claim_dc', [{ dealerCode: 'N64703', dmsDcNo: 'DCGIA0001', dmsStatus: 'Bị HO từ chối', createdAt: dmy(now), claimTotal: '3.000.000', reason: 'Sai số tiền xe 2' }]);
    await dropDms('claim_orders', [
      { dealerCode: 'N64703', dmsSoCode: 'N64703VSO26129001', vin: VIN1, claimStatus: 'Đã tạo', claimAmount: '1.500.000', dmsDcNo: 'DCGIA0001', dmsEinvoiceNo: '0000101', invoicedAt: dmy(now) },
      { dealerCode: 'N64703', dmsSoCode: 'N64703VSO26129002', vin: VIN2, claimStatus: 'Đã tạo', claimAmount: '2.000.000', dmsDcNo: 'DCGIA0001', dmsEinvoiceNo: '0000102', invoicedAt: dmy(now) },
    ]);
    let v = await call('ketoangia', 'GET', `/claim-batches/${batchId}`);
    expect([v.body.batch.status, v.body.batch.dmsDcNo, v.body.batch.dmsReason]).toEqual(['rejected', 'DCGIA0001', 'Sai số tiền xe 2']);
    expect(await alerts('CLAIM_AMOUNT_DIFF')).toEqual(['N64703VSO26129002']);

    const ro = await call('ketoangia', 'POST', `/claim-batches/${batchId}/reopen`, { reason: 'HO từ chối, sửa xe 2' }, randomUUID());
    expect([ro.body.batch.status, ro.body.batch.dmsDcNo]).toEqual(['draft', null]); // W21: bỏ mã đề nghị cũ (bị từ chối)
    expect(await acct('ar_vf_dc')).toBe('0');
    v = await call('ketoangia', 'POST', `/claim-batches/${batchId}/lines`, { lines: [{ vehicleSaleId: sale.s2, included: false }] });
    expect(v.body.batch.total).toBe('1500000');
    expect(await alerts('CLAIM_AMOUNT_DIFF')).toEqual(['N64703VSO26129002']); // vẫn lệch tới khi chính sách / DMS sửa xong
    await call('ketoangia', 'POST', `/claim-batches/${batchId}/dossier`);
    // W21: gửi lại không gõ mã đề nghị mới; file DMS cũ (xe 1 vẫn ghi DCGIA0001) không kéo đợt về "bị từ chối".
    const s2 = await call('ketoangia', 'POST', `/claim-batches/${batchId}/sent`, {}, randomUUID());
    expect([s2.body.batch.status, s2.body.batch.sendCount, s2.body.batch.dmsDcNo]).toEqual(['sent', 2, null]);
    expect(await acct('ar_vf_dc')).toBe('1500000');
    await dropDms('claim_dc', [{ dealerCode: 'N64703', dmsDcNo: 'DCGIA0001', dmsStatus: 'Bị HO từ chối', createdAt: dmy(now), claimTotal: '3.000.000', reason: 'Sai số tiền xe 2 (file cũ)' }]);
    v = await call('ketoangia', 'GET', `/claim-batches/${batchId}`);
    expect([v.body.batch.status, v.body.batch.dmsDcNo]).toEqual(['sent', null]);
    await dropDms('claim_orders', [
      { dealerCode: 'N64703', dmsSoCode: 'N64703VSO26129001', vin: VIN1, claimStatus: 'Đã tạo', claimAmount: '1.500.000', dmsDcNo: 'DCGIA0002', dmsEinvoiceNo: '0000101', invoicedAt: dmy(now) },
    ]);
    await dropDms('claim_dc', [{ dealerCode: 'N64703', dmsDcNo: 'DCGIA0002', dmsStatus: 'SAP phê duyệt', createdAt: dmy(now), claimTotal: '1.500.000' }]);
    v = await call('ketoangia', 'GET', `/claim-batches/${batchId}`);
    expect(v.body.batch.status).toBe('approved');
    expect((await call('ketoangia', 'POST', `/claim-batches/${batchId}/cancel`, { reason: 'thử' }, randomUUID())).body.code).toBe('CLAIM_BATCH_STATE');
    // Xe 2 bỏ ra khỏi đợt → đủ điều kiện cho đợt sau? Không: DMS đã "Đã tạo" (DCGIA0001).
    expect((await call('ketoangia', 'GET', '/claim-batches/eligible')).body).toEqual([]);
  });

  it('GSM: đã duyệt mới ghi sổ VinFast nợ; chỉ ghi một lần; nhắc xuất hóa đơn', async () => {
    await pool.query(
      `insert into dms_gsm_claims (dms_gsm_no, branch_id, dms_status, payment_period, amount) values
        ('GSMGIA01', $1, 'Đã duyệt', '11/2026', 2200000), ('GSMGIA02', $1, 'Chờ duyệt', '11/2026', 1100000)`,
      [env.hb.branchId],
    );
    const l = await call('ketoangia', 'GET', '/gsm-claims');
    expect(l.body.map((g: any) => [g.dmsGsmNo, g.step])).toEqual(
      expect.arrayContaining([
        ['GSMGIA01', 'Kế toán xuất hóa đơn cho VinFast, ghi Số HĐ trên DMS'],
        ['GSMGIA02', 'Chờ VinFast duyệt'],
      ]),
    );
    expect((await call('ketoangia', 'POST', '/gsm-claims/GSMGIA02/book', undefined, randomUUID())).body.code).toBe('GSM_NOT_APPROVED');
    const b = await call('ketoangia', 'POST', '/gsm-claims/GSMGIA01/book', undefined, randomUUID());
    expect([b.status, b.body.duplicate]).toEqual([201, false]);
    expect((await call('ketoangia', 'POST', '/gsm-claims/GSMGIA01/book', undefined, randomUUID())).body.duplicate).toBe(true);
    expect([await acct('ar_vf_gsm'), await acct('dealer_expense')]).toEqual(['2200000', '-2200000']);
  });
  it('W51 vòng 8 (2.19): hủy đợt nháp, bấm lại cùng khóa → vẫn "đã hủy", không thêm chứng từ; mở lại bấm hai lần không báo lỗi', async () => {
    const [b] = (await pool.query(`insert into claim_batches (id, branch_id, batch_no, up_to) values (gen_random_uuid(), $1, 'DC-GIA-HUY', current_date) returning id`, [env.hb.branchId])).rows;
    const key = randomUUID();
    const docs = async () => (await pool.query(`select count(*)::int n from documents`)).rows[0].n;
    const n0 = await docs();
    const c1 = await call('ketoangia', 'POST', `/claim-batches/${b.id}/cancel`, { reason: 'mở nhầm đợt' }, key);
    expect([c1.status, c1.body.batch.status, c1.body.duplicate]).toEqual([201, 'cancelled', false]);
    const c2 = await call('ketoangia', 'POST', `/claim-batches/${b.id}/cancel`, { reason: 'mở nhầm đợt' }, key);
    expect([c2.status, c2.body.batch.status, c2.body.duplicate]).toEqual([201, 'cancelled', true]);
    expect(await docs()).toBe(n0);
    // Mở lại đợt đã tạo hồ sơ (chưa ghi nợ): lần hai cùng khóa, cùng lý do trả đợt nháp như lần đầu.
    const [r] = (await pool.query(`insert into claim_batches (id, branch_id, batch_no, up_to, status) values (gen_random_uuid(), $1, 'DC-GIA-MO', current_date, 'built') returning id`, [env.hb.branchId])).rows;
    const k2 = randomUUID();
    const o1 = await call('ketoangia', 'POST', `/claim-batches/${r.id}/reopen`, { reason: 'thiếu file tri ân' }, k2);
    const o2 = await call('ketoangia', 'POST', `/claim-batches/${r.id}/reopen`, { reason: 'thiếu file tri ân' }, k2);
    expect([o1.status, o1.body.batch.status, o2.status, o2.body.batch.status]).toEqual([201, 'draft', 201, 'draft']);
    // Đợt nháp chưa từng mở lại: bấm "mở lại" vẫn bị từ chối như cũ.
    const [d] = (await pool.query(`insert into claim_batches (id, branch_id, batch_no, up_to) values (gen_random_uuid(), $1, 'DC-GIA-NHAP', current_date) returning id`, [env.hb.branchId])).rows;
    expect((await call('ketoangia', 'POST', `/claim-batches/${d.id}/reopen`, { reason: 'thử' }, randomUUID())).body.code).toBe('CLAIM_BATCH_STATE');
  });

});
