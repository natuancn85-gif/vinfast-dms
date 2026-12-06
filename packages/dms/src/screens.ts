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
];

export function screenByCode(code: string): ScreenDef | undefined {
  return SCREENS.find((s) => s.code === code);
}
