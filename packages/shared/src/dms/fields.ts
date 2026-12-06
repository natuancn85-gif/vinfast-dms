/**
 * Từ điển trường DMS (00 mục 5). Nhãn giao diện, tiêu đề cột Excel, bảng chép khai DMS ĐỀU đọc từ đây.
 *
 * BẢN TẠM: viết tay từ thẻ Quy chuẩn dữ liệu (QC-01..QC-07), chỉ gồm các trường Cổng DMS đang đọc.
 * Khi có `02-tu-dien-truong-dms.csv`: sinh lại file này từ CSV (giữ nguyên `key` đã dùng, sửa `dmsLabel` cho đúng).
 */
export type FieldKind = 'text' | 'status' | 'code' | 'vin' | 'phone' | 'money' | 'qty' | 'date';
/** Lấy về: DMS sinh ra · Đẩy lên: nhập ở PM, chép sang DMS · Khớp: hai bên phải giống · Riêng: chỉ PM. */
export type SyncDirection = 'pull' | 'push' | 'match' | 'local';

export interface DmsField {
  key: string;
  /** Chữ đúng như trên DMS, có dấu. */
  dmsLabel: string;
  kind: FieldKind;
  direction: SyncDirection;
  /** Tên khác đã gặp (tên cột Excel có thể khác nhãn màn hình). */
  aliases?: string[];
}

const F = (key: string, dmsLabel: string, kind: FieldKind, direction: SyncDirection, aliases?: string[]): DmsField => ({ key, dmsLabel, kind, direction, aliases });

export const DMS_FIELDS = {
  dealerCode: F('dealerCode', 'Mã đại lý', 'code', 'pull', ['Đại lý']),
  dmsStatus: F('dmsStatus', 'Trạng thái', 'status', 'pull'),
  lineNo: F('lineNo', 'STT', 'qty', 'pull', ['Dòng']),
  vin: F('vin', 'Số khung', 'vin', 'match', ['Số khung xe', 'VIN']),
  createdAt: F('createdAt', 'Ngày tạo', 'date', 'pull', ['Ngày tạo đơn', 'Ngày đặt hàng']),

  // QC-01, QC-02, QC-03: đặt hàng, đơn giao hàng
  dmsDoNo: F('dmsDoNo', 'Số đơn giao hàng', 'code', 'pull', ['Số DO', 'Mã đơn giao hàng']),
  dmsPosoNo: F('dmsPosoNo', 'Số đơn bán hàng POSO', 'code', 'pull', ['Mã SO', 'Số POSO']),
  dmsPoNo: F('dmsPoNo', 'Số đơn mua hàng PO', 'code', 'pull', ['Số đơn (PO)', 'Số PO']),
  dmsIssueNo: F('dmsIssueNo', 'Số phiếu xuất', 'code', 'pull'),
  dmsSapDocNo: F('dmsSapDocNo', 'Số chứng từ SAP', 'code', 'pull'),
  dmsEinvoiceNo: F('dmsEinvoiceNo', 'Số hóa đơn điện tử', 'code', 'pull', ['Số hoá đơn điện tử']),
  pgiAt: F('pgiAt', 'Ngày xuất kho thực tế (PGI)', 'date', 'pull', ['Ngày xuất kho thực tế', 'Ngày PGI']),
  category: F('category', 'Ngành hàng', 'status', 'pull'),
  productCode: F('productCode', 'Mã sản phẩm', 'code', 'match', ['Mã phụ tùng']),
  productName: F('productName', 'Tên sản phẩm', 'text', 'pull', ['Tên phụ tùng']),
  uom: F('uom', 'Đơn vị tính', 'code', 'pull', ['Đơn vị']),
  qtyDelivered: F('qtyDelivered', 'Số lượng giao', 'qty', 'pull', ['Số lượng']),
  wholesalePrice: F('wholesalePrice', 'Đơn giá bán buôn', 'money', 'pull', ['Giá bán buôn', 'Đơn giá']),
  receivedAt: F('receivedAt', 'Thời gian nhận hàng', 'date', 'match', ['Ngày nhận hàng']),

  // QC-04: bán xe
  dmsSoCode: F('dmsSoCode', 'Mã đơn hàng', 'code', 'pull', ['Số đơn hàng']),
  priceDate: F('priceDate', 'Ngày lấy giá', 'date', 'push', ['Ngày bảng giá']),
  customerName: F('customerName', 'Tên khách hàng', 'text', 'push', ['Khách hàng']),
  customerPhone: F('customerPhone', 'SĐT', 'phone', 'push', ['Số điện thoại', 'SĐT khách hàng']),
  customerType: F('customerType', 'Loại khách hàng', 'status', 'push'),
  salesperson: F('salesperson', 'Tư vấn bán hàng', 'text', 'push', ['TVBH']),
  orderSource: F('orderSource', 'Nguồn đơn hàng', 'status', 'push'),
  model: F('model', 'Mẫu xe', 'code', 'match'),
  exteriorColor: F('exteriorColor', 'Màu ngoại thất', 'text', 'match'),
  batteryService: F('batteryService', 'Dịch vụ pin', 'status', 'push', ['Hình thức sử dụng pin']),
  paymentMethod: F('paymentMethod', 'Hình thức thanh toán', 'status', 'match'),
  deposit: F('deposit', 'Cọc đặt trước', 'money', 'match', ['Tiền cọc']),
  dealerDiscount: F('dealerDiscount', 'Ưu đãi từ đại lý', 'money', 'match'),
  totalAmount: F('totalAmount', 'Tổng tiền', 'money', 'match', ['Tổng tiền thanh toán']),
  invoicedAt: F('invoicedAt', 'Ngày xuất hóa đơn', 'date', 'pull', ['Ngày xuất hoá đơn']),
  deliveredAt: F('deliveredAt', 'Ngày giao xe', 'date', 'pull'),

  // QC-06: xưởng
  dmsRoNo: F('dmsRoNo', 'Số LSC', 'code', 'pull', ['Số lệnh sửa chữa', 'Mã LSC']),
  plateNo: F('plateNo', 'Biển số xe', 'code', 'push', ['Biển số']),
  serviceType: F('serviceType', 'Loại dịch vụ', 'status', 'push'),
  roOpenedAt: F('roOpenedAt', 'Ngày mở LSC', 'date', 'push', ['Ngày tạo', 'Ngày tiếp nhận', 'Ngày vào xưởng']),
  settledAt: F('settledAt', 'Ngày quyết toán', 'date', 'pull'),
  roCompletedAt: F('roCompletedAt', 'Ngày hoàn thành LSC', 'date', 'pull', ['Ngày hoàn thành']),
  driverPhone: F('driverPhone', 'SĐT lái xe', 'phone', 'push', ['Số điện thoại']),
  technician: F('technician', 'KTV', 'text', 'push', ['Kỹ thuật viên']),
  lineType: F('lineType', 'Loại dòng', 'status', 'match', ['Loại']),
  itemCode: F('itemCode', 'Mã công việc', 'code', 'match', ['Mã phụ tùng', 'Mã']),
  itemName: F('itemName', 'Công việc', 'text', 'match', ['Tên phụ tùng', 'Tên']),
  payType: F('payType', 'Phân loại TT', 'status', 'match'),
  campaign: F('campaign', 'Chiến dịch', 'code', 'match'),
  qty: F('qty', 'Số lượng', 'text', 'match', ['Giờ công']),
  qtyIssued: F('qtyIssued', 'Số lượng xuất kho', 'qty', 'match'),
  qtyReturned: F('qtyReturned', 'Số lượng trả lại', 'qty', 'match'),
  unitPrice: F('unitPrice', 'Đơn giá', 'money', 'match', ['Đơn giá bán buôn']),
  discount: F('discount', 'Giảm giá', 'money', 'match'),
  vatRate: F('vatRate', 'VAT', 'text', 'match', ['% Thuế', 'Thuế']),
  lineAmount: F('lineAmount', 'Thành tiền', 'money', 'match', ['Tổng tiền']),
} as const satisfies Record<string, DmsField>;

export type DmsFieldKey = keyof typeof DMS_FIELDS;

/** Nhãn DMS của một trường (dùng cho giao diện, Excel, bảng chép). */
export const dmsLabel = (k: DmsFieldKey): string => DMS_FIELDS[k].dmsLabel;
