/** W19 (Gemini lần 11): đọc số lượng / SĐT từ file KiotViet. */
import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { parseCustomers, parseParts } from '../services/kiotviet-parse.js';

async function xlsx(rows: unknown[][]) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('KiotViet');
  for (const r of rows) ws.addRow(r);
  return new Uint8Array(await wb.xlsx.writeBuffer());
}

describe('W19: file KiotViet', () => {
  it('tồn kho dạng chữ: "1.5" là 1,5 (không phải 15); "1.500" và "2,5" theo kiểu Việt Nam', async () => {
    const buf = await xlsx([
      ['Mã hàng', 'Tên hàng', 'Nhóm hàng(3 Cấp)', 'Giá bán', 'Giá vốn', 'Tồn kho'],
      ['PTGIA0101', 'Dầu giả', 'Phụ tùng', '100000', '50000', '1.5'],
      ['PTGIA0102', 'Ốc giả', 'Phụ tùng', '1000', '500', '1.500'],
      ['PTGIA0103', 'Dây giả', 'Phụ tùng', '1000', '500', '2,5'],
      ['PTGIA0104', 'Lọc giả', 'Phụ tùng', '1000', '500', 3],
    ]);
    const r = await parseParts(buf);
    expect(r.errors).toEqual([]);
    expect(r.rows.map((x) => [x.productCode, x.qty])).toEqual([
      ['PTGIA0101', '1.5'],
      ['PTGIA0102', '1500'],
      ['PTGIA0103', '2.5'],
      ['PTGIA0104', '3'],
    ]);
  });

  it('SĐT máy bàn 11 số giữ lại; SĐT sai dạng vẫn nhập khách nhưng báo ở bản xem trước', async () => {
    const buf = await xlsx([
      ['Mã khách hàng', 'Tên khách hàng', 'Điện thoại', 'Địa chỉ', 'Nợ cần thu hiện tại'],
      ['KH01', 'Khách Giả Một', '0283 8123 456', '', '0'],
      ['KH02', 'Khách Giả Hai', '12345', '', '100000'],
    ]);
    const r = await parseCustomers(buf);
    expect(r.rows.map((x) => x.phone)).toEqual(['02838123456', null]);
    expect(r.badPhones).toEqual([{ rowNo: 3, name: 'Khách Giả Hai', phone: '12345' }]);
  });
});
