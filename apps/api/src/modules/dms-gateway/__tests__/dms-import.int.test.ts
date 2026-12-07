/**
 * Test tích hợp: cần PostgreSQL. Đặt TEST_DATABASE_URL (CSDL trống, test tự chạy migration và xóa dữ liệu).
 * Không có TEST_DATABASE_URL thì bỏ qua.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import ExcelJS from 'exceljs';
import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { schema } from '@vin/db';
import { DmsEventBus, dmsEventName } from '../../../common/dms-events.js';
import { matchLsc } from '../../workshop/index.js';
import { DmsImportError, DmsImportService } from '../services/dms-import.service.js';

const url = process.env.TEST_DATABASE_URL;
const V1 = 'RPXV6AAA000000001';
const V2 = 'RPXV6AAA000000002';

async function xlsx(rows: unknown[][]): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Sheet1');
  rows.forEach((r) => ws.addRow(r));
  return new Uint8Array(await wb.xlsx.writeBuffer());
}

describe.skipIf(!url)('Cổng DMS: nhận file', () => {
  let pool: pg.Pool;
  let svc: DmsImportService;
  let branchId: string;

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url });
    await pool.query('drop schema public cascade; create schema public;');
    const dir = join(import.meta.dirname, '../../../../../../packages/db/migrations');
    for (const f of readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) {
      for (const stmt of readFileSync(join(dir, f), 'utf8').split('--> statement-breakpoint')) if (stmt.trim()) await pool.query(stmt);
    }
    const bus = new DmsEventBus();
    bus.on(dmsEventName('work_orders'), matchLsc);
    svc = new DmsImportService(drizzle(pool, { schema }), bus, () => new Date('2026-12-07T01:00:00Z'));
  });
  afterAll(() => pool?.end());
  beforeEach(async () => {
    await pool.query('truncate alerts, repair_orders, dms_import_rows, dms_import_batches, dms_work_orders, dms_work_order_lines, dms_sales_orders, dms_delivery_order_lines, branches, companies cascade');
    const r = await pool.query(
      `with c as (insert into companies (tax_code, name) values ('0100000000','Công ty giả') returning id)
       insert into branches (company_id, dms_dealer_code, name, has_workshop, dms_alerts_from) select id,'N64703','Hòa Bình',true,'2026-12-01' from c returning id`,
    );
    branchId = r.rows[0].id;
  });

  const lscFile = () =>
    xlsx([
      ['Số LSC', 'Trạng thái', 'Số khung', 'Loại dịch vụ', 'Biển số xe', 'Ngày mở LSC', 'Tổng tiền'],
      ['N64703-WO-261206-0001', 'Phát hành', V1, 'Bảo dưỡng', '', '06/12/2026 08:20', '350.000'],
      ['N64703-WO-261206-0002', 'Phát hành', V2, 'Sửa chữa chung', '', '06/12/2026 10:00', '900.000'],
    ]);

  it('nhận file LSC: lưu bản sao, tự gắn Số LSC, báo LSC chỉ có trên DMS', async () => {
    await pool.query(
      `insert into repair_orders (ro_no, branch_id, vin, opened_at, status, total_amount) values ('LSC-PM-1', $1, $2, '2026-12-06T01:00:00Z', 'in_progress', 350000)`,
      [branchId, V1],
    );
    const r = await svc.importFile('LenhSuaChua_N64703_2026-12-07.xlsx', await lscFile());
    expect(r).toMatchObject({ screen: 'work_orders', dealerCode: 'N64703', rowCount: 2, linked: 1, duplicate: false });
    expect(r.alerts.map((a: { code: string }) => a.code)).toEqual(['DMS_RO_NOT_IN_APP']);

    const ro = await pool.query(`select dms_ro_no, dms_status from repair_orders`);
    expect(ro.rows[0]).toEqual({ dms_ro_no: 'N64703-WO-261206-0001', dms_status: 'Phát hành' });
    const al = await pool.query(`select code, dms_ref from alerts where resolved_at is null`);
    expect(al.rows).toEqual([{ code: 'DMS_RO_NOT_IN_APP', dms_ref: 'N64703-WO-261206-0002' }]);
  });

  it('thả lại cùng file không nhập hai lần', async () => {
    const f = await lscFile();
    await svc.importFile('a_N64703.xlsx', f);
    const again = await svc.importFile('a_N64703.xlsx', f);
    expect(again.duplicate).toBe(true);
    expect((await pool.query('select count(*)::int n from dms_import_batches')).rows[0].n).toBe(1);
  });

  it('cảnh báo tự đóng khi lần sau đã khớp', async () => {
    await svc.importFile('a_N64703.xlsx', await lscFile());
    await pool.query(
      `insert into repair_orders (ro_no, branch_id, vin, opened_at, status) values ('LSC-PM-2', $1, $2, '2026-12-06T02:50:00Z', 'in_progress')`,
      [branchId, V2],
    );
    const f2 = await xlsx([
      ['Số LSC', 'Trạng thái', 'Số khung', 'Loại dịch vụ', 'Biển số xe', 'Ngày mở LSC'],
      ['N64703-WO-261206-0002', 'Quyết toán', V2, 'Sửa chữa chung', '', '06/12/2026 10:00'],
    ]);
    await svc.importFile('b_N64703.xlsx', f2);
    // LSC ...0002 đã có lệnh phần mềm → cảnh báo tự đóng; ...0001 vẫn chưa có lệnh → còn mở.
    const open = await pool.query(`select dms_ref from alerts where resolved_at is null`);
    expect(open.rows).toEqual([{ dms_ref: 'N64703-WO-261206-0001' }]);
    const ro = await pool.query(`select dms_ro_no, dms_status from repair_orders`);
    expect(ro.rows[0]).toEqual({ dms_ro_no: 'N64703-WO-261206-0002', dms_status: 'Quyết toán' });
  });

  it('cảnh báo không mở trùng khi chạy lại với file mới cùng nội dung', async () => {
    await svc.importFile('a_N64703.xlsx', await lscFile());
    const f = await xlsx([
      ['Số LSC', 'Trạng thái', 'Số khung', 'Loại dịch vụ', 'Biển số xe', 'Ngày mở LSC', 'Tổng tiền', 'Ghi chú'],
      ['N64703-WO-261206-0001', 'Phát hành', V1, 'Bảo dưỡng', '', '06/12/2026 08:20', '350.000', 'lần 2'],
      ['N64703-WO-261206-0002', 'Phát hành', V2, 'Sửa chữa chung', '', '06/12/2026 10:00', '900.000', ''],
    ]);
    await svc.importFile('a2_N64703.xlsx', f);
    expect((await pool.query(`select count(*)::int n from alerts`)).rows[0].n).toBe(2);
  });

  it('mã đại lý lạ thì không nhận', async () => {
    const f = await xlsx([
      ['Số LSC', 'Trạng thái', 'Số khung', 'Loại dịch vụ', 'Biển số xe', 'Ngày mở LSC', 'Mã đại lý'],
      ['N99999-WO-1', 'Phát hành', V1, 'Bảo dưỡng', '', '06/12/2026', 'N99999'],
    ]);
    await expect(svc.importFile('x.xlsx', f)).rejects.toBeInstanceOf(DmsImportError);
  });

  it('nhận file Đơn giao hàng, giữ tiền dạng số nguyên', async () => {
    const f = await xlsx([
      ['Số đơn giao hàng', 'Số phiếu xuất', 'Mã sản phẩm', 'Số lượng giao', 'Số khung', 'Đơn giá bán buôn', 'Trạng thái'],
      ['6013069398', '4900012345', 'EH9M_2026_BLK', 1, V1, '28.500.000', 'PGI'],
    ]);
    await svc.importFile('DonGiaoHang_N64703_2026-12-07.xlsx', f);
    const r = await pool.query(`select dms_do_no, vin, wholesale_price from dms_delivery_order_lines`);
    expect(r.rows).toEqual([{ dms_do_no: '6013069398', vin: V1, wholesale_price: '28500000' }]);
  });

  it('danh sách file thả gần đây của chi nhánh kèm tên màn hình DMS (W1)', async () => {
    await svc.importFile('LSC_N64703.xlsx', await lscFile(), { branchId });
    const r = await svc.recent(branchId);
    expect(r.items).toHaveLength(1);
    expect(r.items[0]).toMatchObject({ screen: 'work_orders', fileName: 'LSC_N64703.xlsx', rowCount: 2, errorRowCount: 0 });
    expect(r.items[0]!.dmsScreen).toBeTruthy();
    expect(r.screens.some((s) => s.code === 'work_orders' && s.schedule.includes('morning'))).toBe(true);
    const other = await pool.query(`insert into branches (company_id, dms_dealer_code, name) select company_id,'N64702','Khác' from branches limit 1 returning id`);
    expect((await svc.recent(other.rows[0].id)).items).toHaveLength(0);
  });

  it('W11: file có nhiều Mã đại lý thì không nhận, báo lọc từng đại lý', async () => {
    const f = await xlsx([
      ['Số LSC', 'Trạng thái', 'Số khung', 'Loại dịch vụ', 'Biển số xe', 'Ngày mở LSC', 'Mã đại lý'],
      ['N64703-WO-1', 'Phát hành', V1, 'Bảo dưỡng', '', '06/12/2026', 'N64703'],
      ['N64702-WO-1', 'Phát hành', V2, 'Bảo dưỡng', '', '06/12/2026', 'N64702'],
    ]);
    const e = await svc.importFile('x.xlsx', f).catch((x) => x);
    expect([e.code, e.message]).toEqual(['DMS_FILE_MULTI_DEALER', expect.stringContaining('N64703, N64702')]);
    expect((await pool.query('select count(*)::int n from dms_import_batches')).rows[0].n).toBe(0);
  });

  it('W11: cùng một file thả ở chi nhánh khác vẫn nhận (chống trùng theo từng chi nhánh)', async () => {
    const other = (await pool.query(`insert into branches (company_id, dms_dealer_code, name) select company_id,'N64702','Khác' from branches limit 1 returning id`)).rows[0].id;
    const f = await xlsx([
      ['Số đơn giao hàng', 'Số phiếu xuất', 'Mã sản phẩm', 'Số lượng giao', 'Số khung', 'Đơn giá bán buôn', 'Trạng thái'],
      ['6013069399', '4900012346', 'EH9M_2026_BLK', 1, V2, '28.500.000', 'PGI'],
    ]);
    expect((await svc.importFile('DonGiaoHang.xlsx', f, { branchId })).duplicate).toBe(false);
    expect((await svc.importFile('DonGiaoHang.xlsx', f, { branchId })).duplicate).toBe(true);
    expect((await svc.importFile('DonGiaoHang.xlsx', f, { branchId: other })).duplicate).toBe(false);
  });

  it('W11: hai lần đồng bộ cùng lúc không mở trùng một cảnh báo', async () => {
    const ins = () => pool.query(`insert into alerts (branch_id, code, message, dms_ref) values ($1, 'DMS_RO_NOT_IN_APP', 'thử', 'N64703-WO-X') on conflict do nothing`, [branchId]);
    await Promise.all([ins(), ins(), ins()]);
    expect((await pool.query(`select count(*)::int n from alerts where dms_ref = 'N64703-WO-X'`)).rows[0].n).toBe(1);
  });
});
