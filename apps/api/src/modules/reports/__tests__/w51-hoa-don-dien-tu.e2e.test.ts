/**
 * W51 (tiêu chí 2.11): nối phần mềm hóa đơn điện tử bằng file. Dữ liệu giả.
 * Đơn chưa có số → file Excel (tổng trước thuế + thuế mỗi thuế suất = sổ) → file trả về có số hóa đơn → PM ghi số.
 */
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import ExcelJS from 'exceljs';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Decimal } from '@vin/shared';
import { freshDb, TEST_DB_URL } from '../../../test-kit/db.js';
import { PostingEngine } from '../../ledger/index.js';
import { hashPassword } from '../../platform/index.js';
import { einvoiceLines } from '../services/einvoice.service.js';

describe('einvoiceLines', () => {
  it('tổng trước thuế, tiền thuế mỗi thuế suất đúng bằng bản in; giảm giá cả đơn ra dòng âm', () => {
    const rows = einvoiceLines({
      lines: [
        { code: 'A', name: 'A', qty: '3', unitPrice: '333333', discount: '1', amount: '999998', vatRate: 10 },
        { code: 'B', name: 'B (thùng)', qty: '1', unitPrice: '125000', discount: '0', amount: '125000', vatRate: 10 },
      ],
      vat: [{ rate: 10, net: '1018180', vat: '101818' }],
      total: '1119998',
    });
    expect(rows.map((r) => r.code)).toEqual(['A', 'B', 'CK']);
    expect(rows[2]!.amount).toBe('-5000');
    const net = rows.reduce((a, r) => a.plus(r.net), new Decimal(0));
    const vat = rows.reduce((a, r) => a.plus(r.vat), new Decimal(0));
    expect([net.toFixed(0), vat.toFixed(0), net.plus(vat).toFixed(0)]).toEqual(['1018180', '101818', '1119998']);
  });
});

describe.skipIf(!TEST_DB_URL)('W51: hóa đơn điện tử qua file', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let base: string;
  let env: Awaited<ReturnType<typeof freshDb>>;
  const tokens: Record<string, string> = {};
  let wh = '';
  let customerId = '';

  beforeAll(async () => {
    env = await freshDb();
    pool = env.pool;
    process.env.DATABASE_URL = TEST_DB_URL;
    process.env.AUTH_SECRET = 's'.repeat(40);
    const h = await hashPassword('matkhau-gia-1');
    for (const [user, role, branch] of [
      ['quanly', 'manager', env.hb.branchId],
      ['quanlykb', 'manager', env.kb.branchId],
    ] as const) {
      const u = await pool.query(`insert into users (username, full_name, password_hash, must_change_password) values ($1, $1, $2, false) returning id`, [user, h]);
      await pool.query(`insert into user_branch_roles select $1, $2, id from roles where code = $3`, [u.rows[0].id, branch, role]);
    }
    await pool.query(`update roles set permissions = permissions || '{cash.collect,sales.manage,invoice.view,customer.phone,invoice.update_extra}' where code = 'manager'`);
    wh = (await pool.query(`select id from warehouses where branch_id = $1 and kind = 'main'`, [env.hb.branchId])).rows[0].id;
    const company = (await pool.query(`select company_id from branches where id = $1`, [env.hb.branchId])).rows[0].company_id;
    for (const [code, price] of [
      ['PT-IN1', '333333'],
      ['PT-IN2', '125000'],
    ]) {
      const it = await pool.query(`insert into items (company_id, kind, product_code, name, tracking, source) values ($1, 'part', $2, $2, 'qty', 'manual') returning id`, [company, code]);
      await pool.query(`insert into item_prices (item_id, kind, price, effective_from, source) values ($1, 'retail', $2, now() - interval '1 day', 'manual')`, [it.rows[0].id, price]);
    }
    const car = await pool.query(`insert into items (company_id, kind, product_code, name, tracking, source) values ($1, 'vehicle', 'EVO_IN_GIA', 'EVO_IN_GIA', 'serial', 'manual') returning id`, [company]);
    await pool.query(`insert into item_prices (item_id, kind, price, effective_from, source) values ($1, 'retail', '18900000', now() - interval '1 day', 'manual')`, [car.rows[0].id]);
    await new PostingEngine(env.db).post({
      id: randomUUID(),
      docType: 'OB',
      branchId: env.hb.branchId,
      createdBy: null,
      // Tồn đầu kỳ ghi cả giá trị vào sổ tiền (như màn Chuyển từ KiotViet), để đối chiếu cuối tháng khớp.
      money: [
        { account: 'inventory', amount: new Decimal(3_000_000) },
        { account: 'opening_balance', amount: new Decimal(-3_000_000) },
      ],
      stock: [
        { warehouseId: wh, itemKind: 'part', productCode: 'PT-IN1', qty: new Decimal(20), value: new Decimal(2_000_000) },
        { warehouseId: wh, itemKind: 'part', productCode: 'PT-IN2', qty: new Decimal(20), value: new Decimal(1_000_000) },
      ],
    });
    const { AppModule } = await import('../../../app.module.js');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost') + '/api/v1';
    for (const n of ['quanly', 'quanlykb']) {
      const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: n, password: 'matkhau-gia-1' }) });
      tokens[n] = ((await r.json()) as { token: string }).token;
    }
    await call('quanly', 'POST', '/cash/shifts', { openingCash: '0' }, randomUUID());
    customerId = (await call('quanly', 'POST', '/customers', { name: 'Khách In Giả', phone: '0901000051' })).body.id;
  });
  afterAll(async () => {
    await app?.close();
    await pool?.end();
  });

  const call = async (user: string, method: string, path: string, body?: unknown, key?: string, branch = user === 'quanlykb' ? env.kb.branchId : env.hb.branchId) => {
    const r = await fetch(`${base}${path}`, {
      method,
      headers: { authorization: `Bearer ${tokens[user]}`, 'x-branch-id': branch, ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(key ? { 'idempotency-key': key } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, body: (await r.json().catch(() => null)) as any };
  };

  const perms = (p: string) => pool.query(`update roles set permissions = permissions || '{${p}}' where code = 'manager'`);
  const upload = async (rows: (string | number)[][], branch = env.hb.branchId) => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('KQ');
    ws.addRow(['Danh sách hóa đơn đã phát hành']);
    for (const r of rows) ws.addRow(r);
    const fd = new FormData();
    fd.append('file', new Blob([new Uint8Array(await wb.xlsx.writeBuffer())]), 'ket-qua.xlsx');
    const r = await fetch(`${base}/reports/einvoice/import`, { method: 'POST', headers: { authorization: `Bearer ${tokens.quanly}`, 'x-branch-id': branch }, body: fd });
    return { status: r.status, body: (await r.json()) as any };
  };

  let saleId = '';
  let saleNo = '';
  let roId = '';

  it('đơn khách lấy hóa đơn và lệnh xưởng đã đóng hiện trong danh sách chờ xuất', async () => {
    const s = await call('quanly', 'POST', '/pos/sales', { warehouseId: wh, customerId, invoiceRequested: true, lines: [{ productCode: 'PT-IN1', qty: '3', discount: '1' }, { productCode: 'PT-IN2', qty: '1' }], discount: '5000', payments: [{ method: 'cash', amount: '1119998' }] }, randomUUID());
    expect(s.status).toBe(201);
    saleId = s.body.sale.id;
    await pool.query(`update retail_sales set invoice_requested = true where id = $1`, [saleId]);
    saleNo = (await pool.query(`select d.doc_no from retail_sales s join documents d on d.id = s.doc_id where s.id = $1`, [saleId])).rows[0].doc_no;
    const ro = await pool.query(
      `insert into repair_orders (branch_id, vin, ro_no, opened_at, closed_at, status, customer_id, customer_total, paid) values ($1, 'VINGIA0000000051', 'RO-GIA-51', now(), now(), 'closed', $2, 330000, 330000) returning id`,
      [env.hb.branchId, customerId],
    );
    roId = ro.rows[0].id;
    await pool.query(
      `insert into repair_order_lines (ro_id, line_no, line_type, product_code, name, qty, unit_price, discount, amount, vat_rate, pay_type) values ($1, 1, 'labor', 'CONG', 'Công thay má phanh', 1, 220000, 0, 220000, 8, 'customer'), ($1, 2, 'part', 'PT-IN2', 'Má phanh', 1, 110000, 0, 110000, 10, 'customer')`,
      [roId],
    );
    const p = await call('quanly', 'GET', '/reports/einvoice/pending');
    expect(p.status).toBe(200);
    expect(p.body.map((x: { id: string }) => x.id).sort()).toEqual([saleId, roId].sort());
  });

  it('file Excel: mỗi dòng một mặt hàng, tổng trước thuế + thuế khớp bản in (= sổ) từng thuế suất', async () => {
    const r = await fetch(`${base}/reports/einvoice/export`, {
      method: 'POST',
      headers: { authorization: `Bearer ${tokens.quanly}`, 'x-branch-id': env.hb.branchId, 'content-type': 'application/json' },
      body: JSON.stringify({ items: [{ kind: 'goods', id: saleId }, { kind: 'workshop', id: roId }] }),
    });
    expect(r.status).toBe(201);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await r.arrayBuffer());
    const ws = wb.getWorksheet('Hoa don')!;
    const head = (ws.getRow(1).values as string[]).slice(1);
    expect(head).toContain('Mã tham chiếu');
    const col = (h: string) => head.indexOf(h) + 1;
    const rows = [] as ExcelJS.Row[];
    ws.eachRow((row, n) => n > 1 && rows.push(row));
    for (const [ref, kind, id] of [[saleNo, 'goods', saleId], ['RO-GIA-51', 'workshop', roId]] as const) {
      const pr = (await call('quanly', 'GET', `/reports/invoices/${kind}/${id}/print`)).body;
      const mine = rows.filter((x) => x.getCell(col('Mã tham chiếu')).text === ref);
      expect(mine.length).toBeGreaterThan(0);
      const sum = (h: string) => mine.reduce((a, x) => a.plus(Number(x.getCell(col(h)).value)), new Decimal(0)).toFixed(0);
      expect(sum('Thành tiền sau thuế')).toBe(pr.total);
      expect(sum('Tiền thuế')).toBe(pr.vat.reduce((a: Decimal, v: { vat: string }) => a.plus(v.vat), new Decimal(0)).toFixed(0));
      for (const v of pr.vat) {
        const byRate = mine.filter((x) => Number(x.getCell(col('Thuế suất (%)')).value) === v.rate).reduce((a, x) => a.plus(Number(x.getCell(col('Thành tiền trước thuế')).value)), new Decimal(0));
        expect(byRate.toFixed(0)).toBe(v.net);
      }
      expect(mine[0]!.getCell(col('Tên người mua')).text).toBe('Khách In Giả');
    }
    // Lệnh xưởng hai thuế suất (8% công, 10% phụ tùng).
    expect(new Set(rows.filter((x) => x.getCell(col('Mã tham chiếu')).text === 'RO-GIA-51').map((x) => Number(x.getCell(col('Thuế suất (%)')).value)))).toEqual(new Set([8, 10]));
  });

  it('nhập file trả về: ghi số hóa đơn, chạy lại không đổi, mã lạ báo không thấy; đơn đã có số thì không xuất lại', async () => {
    const r = await upload([['STT', 'Ký hiệu', 'Số hóa đơn', 'Mã tham chiếu'], [1, '1C26TAA', '0000123', saleNo], [2, '1C26TAA', '0000124', 'RO-GIA-51'], [3, '1C26TAA', '0000125', 'KHONG-CO']]);
    expect(r.status).toBe(201);
    expect(r.body.linked).toBe(2);
    expect(r.body.rows.find((x: { ref: string }) => x.ref === 'KHONG-CO').status).toBe('not_found');
    expect((await pool.query(`select invoice_no from retail_sales where id = $1`, [saleId])).rows[0].invoice_no).toBe('0000123');
    expect((await pool.query(`select invoice_no from repair_orders where id = $1`, [roId])).rows[0].invoice_no).toBe('0000124');
    const again = await upload([['Số hóa đơn', 'Mã tham chiếu'], ['0000123', saleNo]]);
    expect(again.body.rows[0].status).toBe('same');
    expect((await call('quanly', 'GET', `/reports/invoices/workshop/${roId}/print`)).body.invoiceNo).toBe('0000124');
    expect((await call('quanly', 'GET', '/reports/einvoice/pending')).body).toEqual([]);
    const ex = await call('quanly', 'POST', '/reports/einvoice/export', { items: [{ kind: 'goods', id: saleId }] });
    expect(ex.body.code).toBe('EINVOICE_DONE');
  });


  it('vòng 4 (2.16): trả hàng của đơn đã có HĐĐT → chờ lập hóa đơn điều chỉnh (dòng âm, ghi số HĐ gốc) → nhập số điều chỉnh', async () => {
    perms('invoice.cancel,sales.return,pos.return');
    const r = await call('quanly', 'POST', `/pos/sales/${saleId}/return`, { lines: [{ productCode: 'PT-IN2', qty: '1' }], method: 'cash', reason: 'Khách trả giả' }, randomUUID());
    expect([r.status, r.body.code]).toEqual([201, undefined]);
    const thNo = r.body.docNo as string;
    const pend = (await call('quanly', 'GET', '/reports/einvoice/pending')).body as { kind: string; id: string; no: string; original?: string }[];
    const ret = pend.find((x) => x.kind === 'return')!;
    expect([ret.no, ret.original]).toEqual([thNo, '0000123']);
    const ex = await fetch(`${base}/reports/einvoice/export`, {
      method: 'POST',
      headers: { authorization: `Bearer ${tokens.quanly}`, 'x-branch-id': env.hb.branchId, 'content-type': 'application/json' },
      body: JSON.stringify({ items: [{ kind: 'return', id: ret.id }] }),
    });
    expect(ex.status).toBe(201);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await ex.arrayBuffer());
    const ws = wb.getWorksheet('Hoa don')!;
    const head = (ws.getRow(1).values as string[]).slice(1);
    const row = ws.getRow(2);
    const cell = (h: string) => row.getCell(head.indexOf(h) + 1);
    expect(cell('Điều chỉnh cho hóa đơn số').text).toBe('0000123');
    // Tiền trước thuế + thuế âm, bằng đúng sổ của phiếu trả hàng.
    const led = (await pool.query(`select coalesce(sum(amount) filter (where account = 'revenue_retail'), 0)::text n, coalesce(sum(amount) filter (where account = 'vat_output'), 0)::text v from money_ledger m join documents d on d.id = m.doc_id where d.doc_no = $1`, [thNo])).rows[0];
    expect([Number(cell('Thành tiền trước thuế').value), Number(cell('Tiền thuế').value)]).toEqual([-Number(led.n), -Number(led.v)]);
    const up = await upload([['Mã tham chiếu', 'Số hóa đơn'], [thNo, '0000130']]);
    expect(up.body.linked).toBe(1);
    expect((await pool.query(`select invoice_no from einvoice_adjustments a join documents d on d.id = a.doc_id where d.doc_no = $1`, [thNo])).rows[0].invoice_no).toBe('0000130');
    expect(((await call('quanly', 'GET', '/reports/einvoice/pending')).body as unknown[]).length).toBe(0);
  });

  it('vòng 4 (2.15): bảng kê bán ra theo thuế suất: phần bán đồ + trả hàng khớp thuế trên sổ', async () => {
    perms('report.daily');
    const day = new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);
    const v = await call('quanly', 'GET', `/reports/vat-listing?from=${day}&to=${day}`);
    expect(v.status).toBe(200);
    const goodsVat = (v.body.rows as { kind: string; vat: string }[]).filter((r) => r.kind === 'goods' || r.kind === 'return').reduce((a, r) => a + Number(r.vat), 0);
    const led = (await pool.query(`select coalesce(-sum(m.amount), 0)::text v from money_ledger m join documents d on d.id = m.doc_id where d.branch_id = $1 and d.doc_type in ('BL', 'TH') and m.account = 'vat_output'`, [env.hb.branchId])).rows[0].v;
    expect(goodsVat).toBe(Number(led));
    expect(v.body.totals.map((t: { rate: number }) => t.rate)).toEqual([8, 10]);
    const x = await fetch(`${base}/reports/vat-listing?from=${day}&to=${day}&format=xlsx`, { headers: { authorization: `Bearer ${tokens.quanly}`, 'x-branch-id': env.hb.branchId } });
    expect(x.headers.get('content-type')).toContain('spreadsheetml');
  });

  it('vòng 4 (2.17): tự đối soát: sổ đúng thì không cảnh báo; chứng từ sổ tiền lệch thì mở cảnh báo, cân lại thì tự đóng', async () => {
    expect((await call('quanly', 'POST', '/reports/self-check')).body.issues).toBe(0);
    const doc = (await pool.query(`select d.id, d.branch_id from documents d where d.doc_no = (select doc_no from documents where doc_type = 'BL' limit 1)`)).rows[0];
    await pool.query(`insert into money_ledger (doc_id, line_no, branch_id, account, amount, txn_time) values ($1, 900, $2, 'cash', 7, now())`, [doc.id, doc.branch_id]);
    const a = await call('quanly', 'POST', '/reports/self-check');
    expect([a.body.issues, a.body.opened]).toEqual([1, 1]);
    expect((await pool.query(`select count(*)::int n from alerts where code = 'SELF_DOC_UNBALANCED' and resolved_at is null`)).rows[0].n).toBe(1);
    await pool.query(`insert into money_ledger (doc_id, line_no, branch_id, account, amount, txn_time) values ($1, 901, $2, 'cash', -7, now())`, [doc.id, doc.branch_id]);
    expect((await call('quanly', 'POST', '/reports/self-check')).body.closed).toBe(1);
  });

  it('vòng 7 (2.20): đối chiếu cuối tháng khớp trên sổ thật; dòng tồn kho ghi lệch thì báo đúng mục, có file Excel', async () => {
    const month = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 7);
    const r = await call('quanly', 'GET', `/reports/month-close?month=${month}`);
    expect(r.status).toBe(200);
    expect(r.body.checks.filter((c: { ok: boolean }) => !c.ok)).toEqual([]);
    expect(r.body.checks.find((c: { key: string }) => c.key === 'inventory').left).not.toBe('0');
    const doc = (await pool.query(`select id, branch_id from documents where doc_type = 'BL' and branch_id = $1 limit 1`, [env.hb.branchId])).rows[0];
    await pool.query(`insert into money_ledger (doc_id, line_no, branch_id, account, amount, txn_time) values ($1, 950, $2, 'inventory', 1000, now()), ($1, 951, $2, 'dealer_expense', -1000, now())`, [doc.id, doc.branch_id]);
    const bad = await call('quanly', 'GET', `/reports/month-close?month=${month}`);
    expect(bad.body.ok).toBe(false);
    expect(bad.body.checks.filter((c: { ok: boolean }) => !c.ok).map((c: { key: string; diff: string }) => [c.key, c.diff])).toEqual([['inventory', '-1000']]);
    await pool.query(`insert into money_ledger (doc_id, line_no, branch_id, account, amount, txn_time) values ($1, 952, $2, 'inventory', -1000, now()), ($1, 953, $2, 'dealer_expense', 1000, now())`, [doc.id, doc.branch_id]);
    const x = await fetch(`${base}/reports/month-close?month=${month}&format=xlsx`, { headers: { authorization: `Bearer ${tokens.quanly}`, 'x-branch-id': env.hb.branchId } });
    expect(x.headers.get('content-type')).toContain('spreadsheetml');
    expect((await call('quanly', 'GET', '/reports/month-close?month=2026-13')).body.code).toBe('VALIDATION_FAILED');
  });

  it('chi nhánh khác không thấy, không ghi được số cho đơn chi nhánh này; file thiếu cột báo rõ', async () => {
    const other = await call('quanlykb', 'POST', '/reports/einvoice/export', { items: [{ kind: 'goods', id: saleId }] });
    expect(other.status).toBe(404);
    const bad = await upload([['Ký hiệu', 'Ghi chú'], ['1C26TAA', 'x']]);
    expect(bad.body.code).toBe('EINVOICE_FILE_COLUMNS');
  });
});
