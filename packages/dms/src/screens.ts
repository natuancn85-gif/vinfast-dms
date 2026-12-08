/**
 * Hồ sơ nhận diện file DMS (profile) — QT-00, file 06.
 *
 * Đọc theo TÊN CỘT, không theo vị trí (Quy chuẩn C). Tên cột lấy từ Từ điển trường DMS (`@vin/shared` dms/fields.ts),
 * KHÔNG gõ lại nhãn ở đây. `verified: false` = chưa so với file xuất thật (00 mục 3 điểm 12; T02 bước đầu).
 */
import { DMS_FIELDS, type DmsFieldKey, type FieldKind } from '@vin/shared';

export type { FieldKind };

export interface FieldSpec {
  /** Khóa trong Từ điển trường DMS. */
  key: DmsFieldKey;
  /** Tên cột có thể gặp: nhãn DMS trước, rồi các tên khác. */
  headers: string[];
  kind: FieldKind;
  /** Cột bắt buộc: thiếu thì không nhận file. */
  required?: boolean;
}

export type Schedule = 'morning' | 'monday' | 'monthly' | 'on_arrival';

export interface ScreenDef {
  /** Mã màn hình (QT-00). Sự kiện sau khi nhận: `dms.<code>.upserted`. */
  code: string;
  /** Tên màn hình trên DMS, nơi bấm Xuất dữ liệu. */
  dmsScreen: string;
  schedule: Schedule[];
  /** Cột đặc trưng để nhận diện file (khóa từ điển). */
  signature: DmsFieldKey[];
  fields: FieldSpec[];
  verified: boolean;
}

function f(key: DmsFieldKey, opt: { required?: boolean; only?: string[] } = {}): FieldSpec {
  const d = DMS_FIELDS[key];
  const aliases: readonly string[] = 'aliases' in d && d.aliases ? d.aliases : [];
  return { key, headers: opt.only ?? [d.dmsLabel, ...aliases], kind: d.kind, required: opt.required };
}

/** Trạng thái LSC đã thấy trên DMS thật (rà soát 06/12). Chỉ để tham khảo — lưu nguyên chữ, không ép enum. */
export const LSC_STATUSES = ['Báo giá', 'Phát hành', 'Quyết toán', 'Hoàn thành thanh toán'] as const;
export const LSC_STATUS_PAID = 'Hoàn thành thanh toán';

export const SCREENS: ScreenDef[] = [
  // ---------- Sáng (3 file + chi tiết LSC) ----------
  {
    code: 'delivery_orders',
    dmsScreen: 'Quản lý đơn giao hàng (xem theo sản phẩm)',
    schedule: ['morning'],
    signature: ['dmsDoNo', 'qtyDelivered', 'dmsIssueNo'],
    verified: false,
    fields: [
      f('dealerCode'),
      f('dmsDoNo', { required: true }),
      f('lineNo'),
      f('dmsPosoNo'),
      f('dmsPoNo'),
      f('dmsIssueNo'),
      f('dmsSapDocNo'),
      f('dmsEinvoiceNo'),
      f('pgiAt'),
      f('category'),
      f('productCode', { required: true }),
      f('productName'),
      f('uom'),
      f('qtyDelivered', { required: true }),
      f('vin'), // K2: file DO có Số khung (rà soát 06/12)
      f('wholesalePrice'),
      f('dmsStatus'),
      f('receivedAt'),
    ],
  },
  {
    code: 'sales_orders_scooter',
    dmsScreen: 'Đơn hàng XMĐ & Pin',
    schedule: ['morning'],
    signature: ['dmsSoCode', 'model', 'batteryService'],
    verified: false,
    fields: [
      f('dealerCode'),
      f('dmsSoCode', { required: true }),
      f('dmsStatus', { required: true }),
      f('createdAt'),
      f('priceDate'),
      f('customerName'),
      f('customerPhone'),
      f('customerType'),
      f('salesperson'),
      f('orderSource'),
      f('model', { required: true }),
      f('productCode'),
      f('exteriorColor'),
      f('vin'),
      f('batteryService'),
      f('paymentMethod'),
      f('deposit'),
      f('dealerDiscount'),
      f('totalAmount'),
      f('invoicedAt'),
      f('deliveredAt'),
    ],
  },
  {
    code: 'work_orders',
    dmsScreen: 'Lệnh sửa chữa xe máy điện',
    schedule: ['morning'],
    signature: ['dmsRoNo', 'serviceType', 'plateNo'],
    verified: false,
    fields: [
      f('dealerCode'),
      f('dmsRoNo', { required: true }),
      f('dmsStatus', { required: true }),
      f('vin', { required: true }),
      f('plateNo'),
      f('serviceType'),
      f('roOpenedAt', { required: true }),
      f('settledAt'),
      f('roCompletedAt'),
      f('driverPhone'),
      f('technician'),
      f('totalAmount'),
    ],
  },
  {
    // Rà soát 06/12: phiếu thu xưởng không bắt buộc trên DMS → so tiền theo file này.
    code: 'work_order_lines',
    dmsScreen: 'Lệnh sửa chữa xe máy điện — Xuất chi tiết',
    schedule: ['morning'],
    signature: ['dmsRoNo', 'payType'],
    verified: false,
    fields: [
      f('dealerCode'),
      f('dmsRoNo', { required: true }),
      f('lineNo'),
      f('lineType'),
      f('itemCode', { required: true }),
      f('itemName'),
      f('payType', { required: true }),
      f('campaign'),
      f('qty'),
      f('qtyIssued'),
      f('qtyReturned'),
      f('unitPrice'),
      f('discount'),
      f('vatRate'),
      f('lineAmount'),
    ],
  },

  // ---------- Thứ Hai: tiền VinFast còn nợ (T12A) ----------
  {
    code: 'warranty_claims',
    dmsScreen: 'Đề xuất bảo hành',
    schedule: ['monday'],
    signature: ['dmsWcNo', 'totalRequested'],
    verified: false,
    fields: [
      f('dealerCode'),
      f('dmsWcNo', { required: true }),
      f('dmsStatus', { required: true }),
      f('dmsRoNo'),
      f('vin'),
      f('createdAt'),
      f('warrantyType'),
      f('claimType'),
      f('laborAmountRequested'),
      f('partsAmountRequested'),
      f('totalRequested', { required: true }),
      f('approvedAmount'),
      f('approvedAt'),
      f('locked'),
      f('reason'),
      f('dmsWcsNo'), // K5: chưa chắc file ĐXBH có cột này
    ],
  },
  {
    code: 'wcs',
    dmsScreen: 'Yêu cầu thanh toán',
    schedule: ['monday'],
    signature: ['dmsWcsNo', 'settlementPeriod'],
    verified: false,
    fields: [
      f('dealerCode'),
      f('dmsWcsNo', { required: true }),
      f('settlementPeriod', { required: true }),
      f('createdAt'),
      f('wcsLaborTotal'),
      f('wcsPartsTotal'),
      f('requestStatus', { required: true }),
      f('lockStatus'),
    ],
  },
  {
    code: 'claim_dc',
    dmsScreen: 'Đề nghị thanh toán XMĐ',
    schedule: ['monday'],
    signature: ['dmsDcNo', 'claimTotal'],
    verified: false,
    fields: [
      f('dealerCode'),
      f('dmsDcNo', { required: true }),
      f('dmsStatus', { required: true }),
      f('txnDate'),
      f('createdAt'),
      f('claimTotal', { required: true }),
      f('ocrStatus'),
      f('lastApprovedAt'),
      f('reason'),
    ],
  },
  {
    // T12B (QT-08): Danh sách đơn hàng claim — đơn nào đã / chưa tạo đề nghị. TẠM: tên cột tự đặt, chưa so file thật.
    code: 'claim_orders',
    dmsScreen: 'Danh sách đơn hàng claim',
    schedule: ['monday'],
    signature: ['dmsSoCode', 'claimStatus'],
    verified: false,
    fields: [
      f('dealerCode'),
      f('dmsSoCode', { required: true }),
      f('vin'),
      f('customerName'),
      f('programName'),
      f('claimAmount'),
      f('claimStatus', { required: true }),
      f('dmsDcNo'),
      f('dmsEinvoiceNo'),
      f('invoicedAt'),
    ],
  },
  {
    code: 'gsm',
    dmsScreen: 'Hồ sơ hỗ trợ chi phí GSM',
    schedule: ['monday'],
    signature: ['dmsGsmNo', 'gsmAmount'],
    verified: false,
    fields: [
      f('dealerCode'),
      f('dmsGsmNo', { required: true }),
      f('dmsStatus', { required: true }),
      f('paymentPeriod'),
      f('dmsRoNo'),
      f('createdAt'),
      f('gsmAmountPreVat'),
      f('gsmAmount', { required: true }),
      f('invoiceNoToVf'),
      f('dmsSapFiDoc'),
    ],
  },

  // ---------- Thứ Hai: phụ tùng (T03 danh mục + giá bán lẻ; T04 so tồn; T06 gợi ý đặt) ----------
  {
    code: 'as_parts_stock',
    dmsScreen: 'Quản lý tồn kho (hậu mãi)',
    schedule: ['monday'],
    signature: ['productCode', 'stockQty'],
    verified: false,
    fields: [
      f('dealerCode'),
      f('category'),
      f('productCode', { required: true }),
      f('productName', { required: true }),
      f('uom'),
      f('stockQty', { required: true }),
      f('retailPrice'),
    ],
  },
  {
    code: 'report_minmax',
    dmsScreen: 'Cảnh báo tồn kho Min/Max',
    schedule: ['monday'],
    signature: ['productCode', 'reorderPoint', 'suggestedOrderQty'],
    verified: false,
    fields: [
      f('dealerCode'),
      f('productCode', { required: true }),
      f('productName'),
      f('minQty'),
      f('maxQty'),
      f('stockQty'),
      f('onRoQty'),
      f('onOrderQty'),
      f('avgMonthlySales'),
      f('reorderPoint'),
      f('suggestedOrderQty', { required: true }),
      f('retailPrice'),
    ],
  },

  // ---------- Thứ Hai + khi có xe về: Kho Xe máy điện (T04 thẻ xe, so tồn xe; T05 nhận xe) ----------
  {
    code: 'warehouse_scooters',
    dmsScreen: 'Kho Xe máy điện',
    schedule: ['monday', 'on_arrival'],
    signature: ['vin', 'engineNo', 'productCode'],
    verified: false,
    fields: [
      f('dealerCode'),
      f('vin', { required: true }),
      f('engineNo'),
      f('batterySerial'),
      f('productCode', { required: true }),
      f('productName'),
      f('model'),
      f('exteriorColor'),
      f('dmsStatus'),
      f('dmsWarehouse'),
      f('stockInAt'),
    ],
  },

  // ---------- Thứ Hai + khi có xe về: Quản lý đơn POSO (T06; giá vốn xe trước khi xe tới) ----------
  {
    code: 'poso',
    dmsScreen: 'Quản lý đơn POSO',
    schedule: ['monday', 'on_arrival'],
    signature: ['dmsPosoNo', 'qtyConfirmed', 'qtyOrdered'],
    verified: false,
    fields: [
      f('dealerCode'),
      f('dmsPoNo', { required: true }),
      f('dmsPosoNo'),
      f('lineNo'),
      f('createdAt'),
      f('orderType'),
      f('category'),
      f('productCode', { required: true }),
      f('productName'),
      f('qtyOrdered', { required: true }),
      f('qtyConfirmed'),
      f('wholesalePrice'),
      f('desiredDate'),
      f('dmsStatus'),
    ],
  },
];

export function screenByCode(code: string): ScreenDef | undefined {
  return SCREENS.find((s) => s.code === code);
}
