/**
 * Sinh file DMS GIẢ cho từng màn hình (quy ước 05 mục 6), tiêu đề cột lấy từ hồ sơ màn hình (Từ điển trường).
 * Không có dữ liệu khách thật. Chạy: pnpm --filter @vin/dms fixtures
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import ExcelJS from 'exceljs';
import { SCREENS } from '../src/screens.js';

const VINS = ['RPXV6AAA000000001', 'RPXV6AAA000000002', 'RNMV6BBB000000003'];
const sample: Record<string, (i: number) => unknown> = {
  dealerCode: () => 'N64703',
  dmsStatus: () => 'Phát hành',
  lineNo: (i) => i + 1,
  vin: (i) => VINS[i % VINS.length],
  createdAt: () => '06/12/2026 08:00',
  dmsDoNo: () => '6000000001',
  dmsPosoNo: () => 'N64703SO2612010001',
  dmsPoNo: () => 'N64703PO26120101',
  dmsIssueNo: () => '4900000001',
  dmsSapDocNo: () => '5000000001',
  dmsEinvoiceNo: () => '0000001',
  pgiAt: () => '05/12/2026',
  category: () => 'Xe máy điện',
  productCode: () => 'EH9M_2026_BLK',
  productName: () => 'Xe giả mẫu EH9M',
  uom: () => 'PC',
  qtyDelivered: () => 1,
  wholesalePrice: () => '28.500.000',
  receivedAt: () => '',
  dmsSoCode: (i) => `N64703VSO2612000${i + 1}`,
  priceDate: () => '06/12/2026',
  customerName: (i) => `Khách Giả ${i + 1}`,
  customerPhone: (i) => `090000000${i}`,
  customerType: () => 'Cá nhân',
  salesperson: () => 'TVBH Giả',
  orderSource: () => 'Offline',
  model: () => 'EH9M_2026',
  exteriorColor: () => 'Đen',
  batteryService: () => 'Thuê 1 Pin',
  paymentMethod: () => 'Tiền mặt',
  deposit: () => '1.000.000',
  dealerDiscount: () => '0',
  totalAmount: () => '350.000',
  invoicedAt: () => '',
  deliveredAt: () => '',
  dmsRoNo: (i) => `N64703-WO-261206-000${i + 1}`,
  plateNo: () => '28MĐ1-000.00',
  serviceType: () => 'Bảo dưỡng',
  roOpenedAt: () => '06/12/2026 08:20',
  settledAt: () => '',
  roCompletedAt: () => '',
  driverPhone: () => '0900000009',
  technician: () => 'KTV Giả',
  lineType: () => 'Công việc',
  itemCode: () => 'BD-01',
  itemName: () => 'Bảo dưỡng định kỳ',
  payType: () => 'Khách hàng',
  campaign: () => '',
  qty: () => '1',
  qtyIssued: () => 0,
  qtyReturned: () => 0,
  unitPrice: () => '350.000',
  discount: () => '0',
  vatRate: () => '8',
  lineAmount: () => '350.000',
};

const out = join(import.meta.dirname, '../fixtures');
mkdirSync(out, { recursive: true });
for (const s of SCREENS) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Sheet1');
  ws.addRow([`DỮ LIỆU GIẢ — ${s.dmsScreen}`]);
  ws.addRow(s.fields.map((f) => f.headers[0]));
  for (let i = 0; i < 3; i++) ws.addRow(s.fields.map((f) => sample[f.key]?.(i) ?? ''));
  await wb.xlsx.writeFile(join(out, `${s.code}_N64703_GIA.xlsx`));
  console.log('Đã tạo', `${s.code}_N64703_GIA.xlsx`);
}
