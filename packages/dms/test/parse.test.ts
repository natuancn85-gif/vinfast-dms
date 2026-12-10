import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { DetectError, parseDmsFile, parseGrid } from '../src/parse.js';

// Dữ liệu giả, theo tên trường DMS trong Quy chuẩn dữ liệu. Thay bằng file xuất thật (đã che khách) khi có.
const VIN1 = 'RPXV6AAA000000001';
const VIN2 = 'RPXV6AAA000000002';

describe('nhận diện màn hình theo tên cột', () => {
  it('Lệnh sửa chữa: bỏ qua dòng tiêu đề phía trên, cột xáo thứ tự, cột lạ', () => {
    const grid = [
      ['DANH SÁCH LỆNH SỬA CHỮA'],
      ['Từ ngày 01/12/2026 đến 06/12/2026'],
      [],
      ['STT', 'Trạng thái', 'Số khung', 'Số LSC', 'Biển số xe', 'Loại dịch vụ', 'Ngày mở LSC', 'Tổng tiền', 'Cột mới VinFast thêm'],
      [1, 'Phát hành', VIN1.toLowerCase(), 'N64703-WO-261206-0001', '28 MĐ1 123.45', 'Bảo dưỡng', '06/12/2026 08:10', '350.000', 'x'],
      [2, 'Hoàn thành thanh toán', VIN2, 'N64703-WO-261205-0003', '', 'Sửa chữa chung', '05/12/2026 14:00', 1200000, ''],
      ['Tổng cộng', '', '', '', '', '', '', 1550000],
    ];
    const r = parseGrid(grid, { fileName: 'LenhSuaChua_N64703_2026-12-06.xlsx' });
    expect(r.screen.code).toBe('work_orders');
    expect(r.headerRowNo).toBe(4);
    expect(r.dealerCode).toBe('N64703');
    expect(r.rows).toHaveLength(2);
    expect(r.rows[0]!.errors).toEqual([]);
    expect(r.rows[0]!.data).toMatchObject({ dmsRoNo: 'N64703-WO-261206-0001', vin: VIN1, dmsStatus: 'Phát hành', plateNo: '28MĐ1123.45' });
    expect(String(r.rows[0]!.data.totalAmount)).toBe('350000');
    expect(r.unknownColumns).toEqual(['Cột mới VinFast thêm']);
    expect(r.missingRequired).toEqual([]);
  });

  it('W10b: dòng tổng dạng "Tổng: 2", "Tổng số", "Cộng" bị bỏ, không thành dòng lỗi', () => {
    const head = ['STT', 'Trạng thái', 'Số khung', 'Số LSC', 'Biển số xe', 'Loại dịch vụ', 'Ngày mở LSC', 'Tổng tiền'];
    const row = [1, 'Phát hành', VIN1, 'N64703-WO-261206-0001', '', 'Bảo dưỡng', '06/12/2026 08:10', '350.000'];
    for (const total of ['Tổng: 1', 'Tổng số', 'Cộng', 'TỔNG CỘNG:']) {
      const r = parseGrid([head, row, [total, '', '', '', '', '', '', 350000]], { fileName: 'LenhSuaChua_N64703.xlsx' });
      expect(r.rows).toHaveLength(1);
      expect(r.rows.filter((x) => x.errors.length)).toEqual([]);
    }
  });

  it('W44 vòng 6: dòng thật bắt đầu bằng "Cộng…"/"Tổng…" mà có lỗi vẫn hiện lỗi, không bị bỏ như dòng tổng', () => {
    const head = ['STT', 'Trạng thái', 'Số khung', 'Số LSC', 'Biển số xe', 'Loại dịch vụ', 'Ngày mở LSC', 'Tổng tiền'];
    const row = [1, 'Phát hành', VIN1, 'N64703-WO-261206-0001', '', 'Bảo dưỡng', '06/12/2026 08:10', '350.000'];
    for (const first of ['Cộng tác viên A', 'Tổng kho 1']) {
      const r = parseGrid([head, row, [first, 'Phát hành', '', '', '', '', '', 'abc']], { fileName: 'LenhSuaChua_N64703.xlsx' });
      expect(r.rows).toHaveLength(2);
      expect(r.rows[1]!.errors.length).toBeGreaterThan(0);
    }
    const ok = parseGrid([head, row, ['Tổng: 15 xe', '', '', '', '', '', '', 350000]], { fileName: 'LenhSuaChua_N64703.xlsx' });
    expect(ok.rows).toHaveLength(1);
  });

  it('W10b: tiền dạng chữ có 3 số lẻ sau dấu khác loại không nhân 1.000 lần', () => {
    const head = ['STT', 'Trạng thái', 'Số khung', 'Số LSC', 'Biển số xe', 'Loại dịch vụ', 'Ngày mở LSC', 'Tổng tiền'];
    const r = parseGrid([head, [1, 'Phát hành', VIN1, 'N64703-WO-261206-0001', '', 'Bảo dưỡng', '06/12/2026 08:10', '28.500.000,000']], { fileName: 'LenhSuaChua_N64703.xlsx' });
    expect(String(r.rows[0]!.data.totalAmount)).toBe('28500000');
  });

  it('Đơn giao hàng giữ Số đơn giao hàng dạng chữ', () => {
    const r = parseGrid([
      ['Số đơn giao hàng', 'Số phiếu xuất', 'Mã sản phẩm', 'Số lượng giao', 'Số khung', 'Ngày xuất kho thực tế (PGI)', 'Trạng thái'],
      [6013069398, '4900012345', 'EH9M_2026_BLK', 1, VIN1, '05/12/2026', 'PGI'],
    ]);
    expect(r.screen.code).toBe('delivery_orders');
    expect(r.rows[0]!.data).toMatchObject({ dmsDoNo: '6013069398', vin: VIN1, qtyDelivered: 1, dmsStatus: 'PGI' });
  });

  it('Đơn hàng XMĐ & Pin', () => {
    const r = parseGrid([
      ['Mã đơn hàng', 'Trạng thái', 'Mẫu xe', 'Dịch vụ pin', 'SĐT', 'Số khung', 'Tổng tiền', 'Ngày tạo'],
      ['N64702VSO26120011', 'Đã ghép xe', 'EH9M_2026', 'Thuê 1 Pin', '0912 345 678', VIN2, '35.900.000', '04/12/2026'],
    ]);
    expect(r.screen.code).toBe('sales_orders_scooter');
    expect(r.rows[0]!.data).toMatchObject({ dmsSoCode: 'N64702VSO26120011', customerPhone: '0912345678' });
    expect(String(r.rows[0]!.data.totalAmount)).toBe('35900000');
  });

  it('Số khung sai thì báo lỗi ở dòng, không dừng cả file', () => {
    const r = parseGrid([
      ['Số LSC', 'Trạng thái', 'Số khung', 'Loại dịch vụ', 'Biển số xe', 'Ngày mở LSC'],
      ['N64703-WO-261206-0001', 'Báo giá', 'SAI', 'Bảo dưỡng', '', '06/12/2026'],
      ['N64703-WO-261206-0002', 'Báo giá', VIN1, 'Bảo dưỡng', '', '06/12/2026'],
    ]);
    expect(r.rows[0]!.errors[0]!.field).toBe('Số khung');
    expect(r.rows[1]!.errors).toEqual([]);
  });

  it('File lạ báo lỗi dễ hiểu', () => {
    expect(() => parseGrid([['Cột A', 'Cột B'], [1, 2]])).toThrow(DetectError);
  });
});

it('đọc được file .xlsx thật (sinh bằng exceljs)', async () => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Sheet1');
  ws.addRow(['Số LSC', 'Trạng thái', 'Số khung', 'Loại dịch vụ', 'Biển số xe', 'Ngày mở LSC']);
  ws.addRow(['N64703-WO-261206-0001', 'Quyết toán', VIN1, 'Bảo dưỡng', '', new Date(Date.UTC(2026, 11, 6, 9, 0))]);
  const buf = new Uint8Array(await wb.xlsx.writeBuffer());
  const r = await parseDmsFile('LSC.xlsx', buf);
  expect(r.screen.code).toBe('work_orders');
  // Excel ghi 09:00 "trên tường" → hiểu là 09:00 giờ Việt Nam.
  expect((r.rows[0]!.data.roOpenedAt as Date).toISOString()).toBe('2026-12-06T02:00:00.000Z');
});

it('chặn file không phải Excel', async () => {
  await expect(parseDmsFile('x.xlsx', new TextEncoder().encode('không phải zip'))).rejects.toThrow(/không đúng định dạng/);
});

describe('file DMS giả trong fixtures/ (sinh từ hồ sơ màn hình)', async () => {
  const { readdirSync, readFileSync } = await import('node:fs');
  const { join } = await import('node:path');
  const dir = join(import.meta.dirname, '../fixtures');
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.xlsx'))) {
    it(`nhận đúng ${f}`, async () => {
      const r = await parseDmsFile(f, new Uint8Array(readFileSync(join(dir, f))));
      expect(f.startsWith(r.screen.code + '_')).toBe(true);
      expect(r.dealerCode).toBe('N64703');
      expect(r.missingRequired).toEqual([]);
      expect(r.rows.flatMap((x) => x.errors)).toEqual([]);
    });
  }
});
