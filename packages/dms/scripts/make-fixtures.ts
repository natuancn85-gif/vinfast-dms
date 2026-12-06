/**
 * Sinh file DMS GIẢ cho từng màn hình (quy ước 05 mục 6), tiêu đề cột lấy từ hồ sơ màn hình (Từ điển trường).
 * Không có dữ liệu khách thật. Chạy: pnpm --filter @vin/dms fixtures
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import ExcelJS from 'exceljs';
import { SCREENS } from '../src/screens.js';

const PARTS_SCREENS = ['as_parts_stock', 'report_minmax', 'poso'];
const VINS = ['RPXV6AAA000000001', 'RPXV6AAA000000002', 'RNMV6BBB000000003'];
const sample: Record<string, (i: number, screen: string) => unknown> = {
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
  category: (i, screen) => (PARTS_SCREENS.includes(screen) ? (i === 2 ? 'Pin' : 'Phụ tùng xe máy điện') : 'Xe máy điện'),
  productCode: (i, screen) => (PARTS_SCREENS.includes(screen) ? `PTGIA${String(i + 1).padStart(6, '0')}` : 'EH9M_2026_BLK'),
  productName: (i, screen) => (PARTS_SCREENS.includes(screen) ? `Phụ tùng giả ${i + 1}` : 'Xe giả mẫu EH9M'),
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
  dmsWcNo: (i) => `WC-N64703-26-12-01-00-000${i + 1}`,
  warrantyType: () => 'Bảo hành thường',
  claimType: () => 'Sửa chữa',
  laborAmountRequested: () => '100.000',
  partsAmountRequested: () => '400.000',
  totalRequested: () => '500.000',
  approvedAmount: (i) => (i === 1 ? '450.000' : '500.000'),
  approvedAt: () => '03/12/2026',
  locked: () => 'Không',
  reason: () => '',
  dmsWcsNo: (i, screen) => (screen === 'wcs' ? `N64703-WCS-26-11-000${i + 1}` : i === 0 ? 'N64703-WCS-26-11-0001' : ''),
  settlementPeriod: () => '11/2026',
  wcsLaborTotal: () => '1.000.000',
  wcsPartsTotal: () => '4.000.000',
  requestStatus: () => 'Mở',
  lockStatus: () => 'Không khoá',
  dmsDcNo: (i) => `N64703DC261200${i + 1}`,
  txnDate: () => '01/11/2026',
  claimTotal: () => '37.000.000',
  ocrStatus: () => 'Không khớp',
  lastApprovedAt: () => '',
  dmsGsmNo: (i) => `GSM-GIA-000${i + 1}`,
  paymentPeriod: () => '11/2026',
  gsmAmountPreVat: () => '1.000.000',
  gsmAmount: () => '1.080.000',
  invoiceNoToVf: () => '',
  dmsSapFiDoc: () => '',
  stockQty: (i) => [5, 0, 2][i],
  qtyOrdered: (i) => [6, 4, 2][i],
  qtyConfirmed: (i) => [6, 3, 2][i],
  orderType: () => 'Dự trữ',
  desiredDate: () => '10/12/2026',
  engineNo: (i) => `ENGGIA0000${i + 1}`,
  batterySerial: (i) => `PINGIA0000${i + 1}`,
  dmsWarehouse: () => 'Kho chính',
  stockInAt: () => '05/12/2026',
  retailPrice: (i) => ['120.000', '45.000', '3.900.000'][i],
  minQty: () => 1,
  maxQty: () => 6,
  onRoQty: (i) => (i === 1 ? 1 : 0),
  onOrderQty: () => 0,
  avgMonthlySales: () => '2,5',
  reorderPoint: () => 2,
  suggestedOrderQty: (i) => [0, 6, 4][i],
};

const out = join(import.meta.dirname, '../fixtures');
mkdirSync(out, { recursive: true });
for (const s of SCREENS) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Sheet1');
  ws.addRow([`DỮ LIỆU GIẢ — ${s.dmsScreen}`]);
  ws.addRow(s.fields.map((f) => f.headers[0]));
  for (let i = 0; i < 3; i++) ws.addRow(s.fields.map((f) => sample[f.key]?.(i, s.code) ?? ''));
  await wb.xlsx.writeFile(join(out, `${s.code}_N64703_GIA.xlsx`));
  console.log('Đã tạo', `${s.code}_N64703_GIA.xlsx`);
}
