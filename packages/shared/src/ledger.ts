/**
 * Sổ (T01). Chỉ bộ ghi sổ ghi. Sổ tiền/công nợ ghi kép: mỗi chứng từ tổng `amount` = 0 (dương = Nợ, âm = Có).
 * Tài khoản BẢN TẠM theo 00 (điểm 16: một sổ chung `money_ledger`, tài khoản ap_vf, ar_vf_*) — đối chiếu khi có file 01.
 */
export const MONEY_ACCOUNTS = {
  cash: 'Tiền mặt',
  bank: 'Tiền gửi ngân hàng',
  ar_customer: 'Khách hàng nợ',
  /** W47: đơn vị trả góp còn nợ phần tiền xe của khách vay (đối tác = id đơn vị trả góp). */
  ar_finance: 'Đơn vị trả góp nợ',
  customer_deposit: 'Tiền cọc của khách',
  ap_vf: 'Phải trả VinFast',
  ap_supplier: 'Phải trả nhà cung cấp khác',
  ar_vf_warranty: 'VinFast nợ: bảo hành',
  ar_vf_dc: 'VinFast nợ: hỗ trợ bán xe (DC)',
  ar_vf_gsm: 'VinFast nợ: hỗ trợ GSM',
  ar_vf_other: 'VinFast nợ: khoản khác',
  inventory: 'Giá trị hàng tồn',
  revenue_vehicle: 'Doanh thu bán xe',
  revenue_retail: 'Doanh thu bán quầy',
  revenue_service: 'Doanh thu xưởng',
  cogs: 'Giá vốn hàng bán',
  wip_service: 'Phụ tùng đã xuất cho lệnh sửa chữa chưa đóng',
  wty_pending: 'Phụ tùng bảo hành chờ VinFast duyệt (giá vốn)',
  vat_output: 'Thuế GTGT đầu ra',
  dealer_expense: 'Chi phí đại lý chịu',
  other_income: 'Thu nhập khác (phiếu thu khác)',
  opening_balance: 'Đối ứng số dư đầu kỳ (khi chuyển từ KiotViet)',
} as const;
export type MoneyAccount = keyof typeof MONEY_ACCOUNTS;

/** Loại hàng trong sổ kho. Xe theo số khung, pin theo serial, phụ tùng theo mã. */
export const STOCK_ITEM_KINDS = ['vehicle', 'battery', 'part', 'accessory', 'external'] as const;
export type StockItemKind = (typeof STOCK_ITEM_KINDS)[number];

/**
 * Loại chứng từ (mã ngắn dùng trong số chứng từ `<mã>-<Mã đại lý>-<YYMM>-<số>`).
 * Mỗi việc sau thêm loại của mình ở đây (và ở file 01).
 */
export const DOC_TYPES = {
  OB: 'Số dư đầu kỳ',
  ADJ: 'Điều chỉnh kho',
  TRF: 'Chuyển kho',
  GRN: 'Nhập kho',
  GRV: 'Bổ sung giá vốn xe nhận tạm',
  BL: 'Bán lẻ tại quầy',
  PT: 'Phiếu thu',
  PC: 'Phiếu chi',
  KC: 'Lệch tiền kết ca',
  TX: 'Thu cọc / tiền xe',
  HX: 'Hoàn cọc xe',
  BX: 'Bán xe (giao xe)',
  XL: 'Xuất phụ tùng theo lệnh sửa chữa',
  TL: 'Trả phụ tùng thừa từ lệnh về kho',
  DV: 'Đóng lệnh sửa chữa: thu tiền, doanh thu xưởng',
  XC: 'Nhập kho xác phụ tùng bảo hành cũ',
  QB: 'Quyết định khi bảo hành bị từ chối / duyệt thiếu',
  CL: 'Gửi đợt claim hỗ trợ bán xe (DC) cho VinFast',
  GS: 'Ghi nhận hỗ trợ GSM VinFast đã duyệt',
  BV: 'Ghi nhận bảo hành VinFast đã duyệt',
  TV: 'Tiền VinFast trả, trả tiền VinFast, bù trừ với VinFast',
  TH: 'Khách trả lại hàng bán quầy (một phần)',
  SK: 'Sửa hình thức thu/chi (tiền mặt ↔ chuyển khoản)',
  GC: 'Giữ tiền khách đã trả thành tiền cọc (mở lại lệnh xưởng đã đóng)',
  XN: 'Xuất dùng nội bộ',
  XH: 'Xuất hủy',
  TG: 'Tiền đơn vị trả góp chuyển về',
} as const;
export type DocType = keyof typeof DOC_TYPES | (string & {});
export const REVERSAL_SUFFIX = '-HUY';
