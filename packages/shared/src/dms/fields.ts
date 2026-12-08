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
  productName: F('productName', 'Tên sản phẩm', 'text', 'pull', ['Tên phụ tùng', 'Tên phiên bản']),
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
  // Chỉ có trên form Tạo mới (bảng chép T08), không có trong file Đơn hàng XMĐ & Pin
  customerIdNo: F('customerIdNo', 'Số CCCD', 'code', 'push', ['CCCD', 'Số giấy tờ']),
  customerBirthDate: F('customerBirthDate', 'Ngày sinh', 'date', 'push'),
  customerGender: F('customerGender', 'Giới tính', 'status', 'push'),
  customerProvince: F('customerProvince', 'Tỉnh/Thành phố', 'text', 'push'),
  customerWard: F('customerWard', 'Phường/Xã', 'text', 'push'),
  customerAddress: F('customerAddress', 'Địa chỉ', 'text', 'push', ['Địa chỉ chi tiết']),
  batterySaleAmount: F('batterySaleAmount', 'Bán pin', 'money', 'push'),

  // QC-06: xưởng
  dmsRoNo: F('dmsRoNo', 'Số LSC', 'code', 'pull', ['Số lệnh sửa chữa', 'Mã LSC']),
  plateNo: F('plateNo', 'Biển số xe', 'code', 'push', ['Biển số']),
  serviceType: F('serviceType', 'Loại dịch vụ', 'status', 'push'),
  roOpenedAt: F('roOpenedAt', 'Ngày mở LSC', 'date', 'push', ['Ngày tạo', 'Ngày tiếp nhận', 'Ngày vào xưởng']),
  settledAt: F('settledAt', 'Ngày quyết toán', 'date', 'pull'),
  roCompletedAt: F('roCompletedAt', 'Ngày hoàn thành LSC', 'date', 'pull', ['Ngày hoàn thành']),
  odometer: F('odometer', 'Số km', 'qty', 'push', ['Km', 'Số Km hiện tại']),
  driverName: F('driverName', 'Tên lái xe', 'text', 'push', ['Người mang xe đến']),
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
  // QC-07: bảo hành — ĐXBH, WCS
  dmsWcNo: F('dmsWcNo', 'Đề xuất bảo hành', 'code', 'pull', ['Mã đề xuất bảo hành', 'Số ĐXBH', 'Mã ĐXBH']),
  warrantyType: F('warrantyType', 'Loại hình bảo hành', 'status', 'push'),
  claimType: F('claimType', 'Loại yêu cầu', 'status', 'push'),
  laborAmountRequested: F('laborAmountRequested', 'Số tiền công yêu cầu', 'money', 'match'),
  partsAmountRequested: F('partsAmountRequested', 'Số tiền phụ tùng yêu cầu', 'money', 'match'),
  faultCode: F('faultCode', 'Mã hư hỏng', 'code', 'push', ['Mã lỗi']),
  partSerialNew: F('partSerialNew', 'Serial phụ tùng mới', 'code', 'push'),
  partSerialOld: F('partSerialOld', 'Serial phụ tùng cũ', 'code', 'push'),
  totalRequested: F('totalRequested', 'Tổng tiền yêu cầu', 'money', 'match'),
  approvedAmount: F('approvedAmount', 'Số tiền phê duyệt', 'money', 'pull'),
  approvedAt: F('approvedAt', 'Ngày phê duyệt', 'date', 'pull'),
  locked: F('locked', 'Bị khóa', 'status', 'pull', ['Bị khoá']),
  reason: F('reason', 'Lý do', 'text', 'pull', ['Lý do từ chối']),
  dmsWcsNo: F('dmsWcsNo', 'Mã yêu cầu', 'code', 'pull', ['Mã yêu cầu thanh toán', 'Mã WCS']),
  settlementPeriod: F('settlementPeriod', 'Kỳ quyết toán', 'text', 'pull'),
  wcsLaborTotal: F('wcsLaborTotal', 'Tổng tiền nhân công (trước VAT)', 'money', 'pull', ['Tổng tiền nhân công']),
  wcsPartsTotal: F('wcsPartsTotal', 'Tổng tiền phụ tùng (trước VAT)', 'money', 'pull', ['Tổng tiền phụ tùng']),
  requestStatus: F('requestStatus', 'Trạng thái yêu cầu', 'status', 'pull'),
  lockStatus: F('lockStatus', 'Trạng thái khoá', 'status', 'pull', ['Trạng thái khóa']),

  // QC-08: hỗ trợ bán xe (DC)
  dmsDcNo: F('dmsDcNo', 'Mã đề nghị', 'code', 'pull', ['Mã đề nghị thanh toán']),
  txnDate: F('txnDate', 'Ngày giao dịch', 'date', 'push'),
  claimTotal: F('claimTotal', 'Tổng tiền claim', 'money', 'match'),
  ocrStatus: F('ocrStatus', 'Trạng thái OCR', 'status', 'pull', ['Kết quả OCR']),
  lastApprovedAt: F('lastApprovedAt', 'Ngày VHKD duyệt lần cuối', 'date', 'pull'),
  // T12B: Danh sách đơn hàng claim (TẠM: tên cột chưa so file thật)
  claimStatus: F('claimStatus', 'Trạng thái claim', 'status', 'pull', ['Trạng thái đề nghị']),
  programName: F('programName', 'Chương trình hỗ trợ', 'text', 'pull', ['Chính sách', 'Chương trình']),
  claimAmount: F('claimAmount', 'Số tiền hỗ trợ', 'money', 'match', ['Số tiền claim', 'Tiền hỗ trợ']),

  // QC-09: GSM
  dmsGsmNo: F('dmsGsmNo', 'Mã hồ sơ', 'code', 'pull'),
  paymentPeriod: F('paymentPeriod', 'Kỳ thanh toán', 'text', 'pull'),
  gsmAmountPreVat: F('gsmAmountPreVat', 'Tổng tiền hỗ trợ ĐLPP (trước VAT)', 'money', 'match'),
  gsmAmount: F('gsmAmount', 'Tổng tiền hỗ trợ ĐLPP (sau VAT)', 'money', 'match', ['Tổng tiền hỗ trợ ĐLPP']),
  invoiceNoToVf: F('invoiceNoToVf', 'Số HĐ xuất cho VF', 'code', 'push'),
  dmsSapFiDoc: F('dmsSapFiDoc', 'Số SAP FI Doc', 'code', 'pull'),

  // QC-05, QC-10: phụ tùng — Quản lý tồn kho (hậu mãi), Cảnh báo tồn kho Min/Max (thứ Hai; T03 lấy danh mục, giá bán lẻ)
  stockQty: F('stockQty', 'Tồn kho', 'qty', 'pull', ['Số lượng tồn', 'Tồn kho thực tế', 'Tồn']),
  retailPrice: F('retailPrice', 'Giá bán lẻ', 'money', 'pull', ['Đơn giá bán lẻ', 'Giá bán lẻ (VAT)']),
  minQty: F('minQty', 'Min', 'qty', 'pull'),
  maxQty: F('maxQty', 'Max', 'qty', 'pull'),
  onRoQty: F('onRoQty', 'Trên LSC', 'qty', 'pull'),
  onOrderQty: F('onOrderQty', 'Đang đặt', 'qty', 'pull'),
  avgMonthlySales: F('avgMonthlySales', 'TB bán/tháng', 'text', 'pull', ['TB bán / tháng']),
  reorderPoint: F('reorderPoint', 'Điểm đặt lại', 'qty', 'pull'),
  suggestedOrderQty: F('suggestedOrderQty', 'Cần đặt bổ sung', 'qty', 'pull'),

  // QC-02, QC-10: Kho Xe máy điện (thứ Hai, khi có xe về; T04 thẻ xe, so tồn xe)
  engineNo: F('engineNo', 'Số máy', 'code', 'match', ['Số động cơ', 'Số máy 1']),
  batterySerial: F('batterySerial', 'Số pin', 'code', 'match', ['Serial pin', 'Mã pin']),
  dmsWarehouse: F('dmsWarehouse', 'Kho', 'text', 'pull', ['Kho, Vị trí lưu trữ', 'Vị trí lưu trữ']),
  stockInAt: F('stockInAt', 'Ngày nhập kho', 'date', 'pull'),

  // QC-01: Quản lý đơn POSO (thứ Hai, khi có xe về; T06 theo dõi PO → POSO → DO)
  qtyOrdered: F('qtyOrdered', 'Số lượng đặt', 'qty', 'match', ['SL đặt']),
  qtyConfirmed: F('qtyConfirmed', 'Số lượng xác nhận', 'qty', 'pull', ['SL xác nhận', 'Số lượng SAP xác nhận']),
  orderType: F('orderType', 'Phân loại đơn', 'status', 'push', ['Loại đơn']),
  desiredDate: F('desiredDate', 'Ngày mong muốn nhận hàng', 'date', 'push'),
} as const satisfies Record<string, DmsField>;

export type DmsFieldKey = keyof typeof DMS_FIELDS;

/** Nhãn DMS của một trường (dùng cho giao diện, Excel, bảng chép). */
export const dmsLabel = (k: DmsFieldKey): string => DMS_FIELDS[k].dmsLabel;
