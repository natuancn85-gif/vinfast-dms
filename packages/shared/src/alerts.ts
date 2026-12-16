/**
 * Danh mục cảnh báo cho Bảng lệch (T14). BẢN TẠM tự đặt theo 06 (ai làm việc gì) và các mã các việc trước đã dùng —
 * đối chiếu lại với `04-danh-muc-canh-bao.md` khi có. Mã chưa có ở đây vẫn hiện trên Bảng lệch (nhóm "Khác", người xử lý: quản lý).
 *
 * - area: nhóm trên Bảng lệch.
 * - severity: red = mất tiền / mất hàng / sai với VinFast, xử lý trong ngày; yellow = cần làm, chưa gấp.
 * - owners: mã vai trò (DEFAULT_ROLES) thấy cảnh báo này trong "Việc của tôi". Chủ đại lý thấy hết.
 * - manual: được bấm "Đã xử lý" bằng tay (mã tự đóng khi hết lệch thì không cần: bấm tay sẽ bị mở lại ở lần kiểm sau nếu vẫn lệch).
 */
export const ALERT_AREAS = {
  dms: 'File DMS',
  stock: 'Kho',
  receiving: 'Nhận hàng',
  purchasing: 'Đặt phụ tùng',
  sales: 'Bán xe',
  cash: 'Thu tiền, kết ca',
  workshop: 'Xưởng',
  warranty: 'Bảo hành',
  claims: 'Claim VinFast',
  vf: 'Công nợ VinFast',
  other: 'Khác',
} as const;
export type AlertArea = keyof typeof ALERT_AREAS;
export type AlertSeverity = 'red' | 'yellow';

export interface AlertDef {
  title: string;
  area: AlertArea;
  severity: AlertSeverity;
  owners: string[];
  /** Việc cần làm, một câu. */
  todo: string;
  manual?: boolean;
}

const A = (area: AlertArea, severity: AlertSeverity, owners: string[], title: string, todo: string, manual = false): AlertDef => ({ area, severity, owners, title, todo, manual });

export const ALERT_CATALOG: Record<string, AlertDef> = {
  // Kho
  VEH_DMS_NOT_IN_STOCK: A('stock', 'red', ['warehouse', 'manager'], 'Xe có trên DMS, không có trong kho PM', 'Quét lại xe; nhận hàng nếu xe đã về.'),
  VEH_STOCK_NOT_IN_DMS: A('stock', 'red', ['warehouse', 'manager'], 'Xe có trong kho PM, DMS không có', 'Kiểm xe đã bán / chuyển trên DMS chưa.'),
  VEH_DEALER_MISMATCH: A('stock', 'yellow', ['warehouse', 'manager'], 'Xe khác Mã đại lý giữa PM và DMS', 'Làm điều chuyển trên DMS hoặc chuyển kho trên PM.'),
  PART_STOCK_MISMATCH: A('stock', 'yellow', ['warehouse'], 'Tồn phụ tùng khác DMS', 'Đếm lại mã này; lệch thật thì điều chỉnh.'),
  COUNT_DIFF_PENDING: A('stock', 'yellow', ['manager'], 'Kiểm kê lệch chờ duyệt', 'Quản lý duyệt hoặc cho đếm lại.'),
  TRANSFER_STUCK: A('stock', 'yellow', ['warehouse'], 'Phiếu chuyển kho chưa nhận', 'Bên nhận quét nhận hàng.'),
  TRANSFER_SCAN_MISMATCH: A('stock', 'red', ['warehouse', 'manager'], 'Nhận chuyển kho thiếu / sai', 'Kiểm hàng hai đầu.'),
  // W51 vòng 4 (tiêu chí 2.17): tự đối soát sổ (chạy định kỳ, tự đóng khi hết lệch).
  SELF_SERIAL_BAD: A('stock', 'red', ['warehouse', 'manager'], 'Sổ kho: một số khung nhập / xuất lệch', 'Mở thẻ kho số khung này, tìm chứng từ ghi trùng hoặc thiếu; báo người kỹ thuật.'),
  SELF_STOCK_NEGATIVE: A('stock', 'red', ['warehouse', 'manager'], 'Sổ kho: tồn âm', 'Kiểm phiếu nhập / xuất gần nhất của mã này; báo người kỹ thuật.'),
  SELF_DOC_UNBALANCED: A('cash', 'red', ['manager'], 'Sổ tiền: chứng từ không cân Nợ / Có', 'Báo người kỹ thuật ngay, không sửa tay CSDL.'),
  SELF_AUDIT_CHAIN: A('other', 'red', ['owner'], 'Nhật ký thao tác bị sửa / xóa ngoài phần mềm', 'Chuỗi băm nhật ký đứt: có người sửa CSDL trực tiếp. Không sửa thêm; chụp lại, báo người kỹ thuật, đối chiếu bản sao lưu.'),
  // Nhận hàng
  DO_NOT_RECEIVED: A('receiving', 'yellow', ['warehouse'], 'DO VinFast đã giao, chưa nhận trên PM', 'Nhận hàng trên PM.'),
  DO_NOT_CONFIRMED_DMS: A('receiving', 'yellow', ['warehouse', 'dms_clerk'], 'Đã nhận trên PM, chưa xác nhận trên DMS', 'Xác nhận nhận hàng trên app DMS.'),
  RECEIPT_QTY_DIFF: A('receiving', 'red', ['warehouse', 'manager'], 'Nhận hàng lệch số lượng DO', 'Báo VinFast; kiểm lại thùng.'),
  VEH_STUB_PENDING: A('receiving', 'yellow', ['warehouse', 'accountant'], 'Xe nhận tạm chưa có giá vốn', 'Mở phiếu nhập, gõ giá nhập cho xe (hoặc thả file DO có giá).'),
  // W52 (anh dặn 16/12/2026): giá nhập xe gõ tay; file DO về chỉ để đối chiếu, lệch thì báo.
  VEH_COST_DIFF: A('receiving', 'red', ['warehouse', 'accountant', 'manager'], 'Giá nhập xe khác giá trên DO VinFast', 'Kiểm lại giá: gõ sai trên PM thì hủy phiếu nhập, nhập lại đúng giá; VinFast ghi sai thì báo VinFast.'),
  // Đặt phụ tùng
  PO_SHORT_CONFIRMED: A('purchasing', 'yellow', ['warehouse'], 'VinFast xác nhận thiếu so với đặt', 'Đặt bù hoặc báo khách chờ.'),
  PO_NOT_CONFIRMED: A('purchasing', 'yellow', ['warehouse'], 'Đơn đặt chưa được VinFast xác nhận', 'Kiểm đơn trên DMS.'),
  PO_LATE: A('purchasing', 'yellow', ['warehouse'], 'Đơn đặt quá hạn chưa về', 'Hỏi VinFast.'),
  PR_NO_PO: A('purchasing', 'yellow', ['warehouse'], 'File đặt đã tạo, DMS chưa có đơn', 'Tải file đặt lên DMS.'),
  // Bán xe
  SALE_NOT_IN_DMS: A('sales', 'red', ['sales', 'dms_clerk'], 'Đơn bán trên PM chưa có trên DMS', 'Tạo đơn trên DMS theo bảng chép.'),
  DMS_SALE_NOT_IN_APP: A('sales', 'red', ['sales', 'manager'], 'Đơn trên DMS chưa có trên PM', 'Tạo đơn trên PM (thu tiền đúng chỗ).'),
  SALE_DMS_MISMATCH: A('sales', 'yellow', ['sales'], 'Đơn bán khác DMS (giá, xe, khách)', 'Sửa bên sai.'),
  MAX_ADJ_NOT_APPROVED: A('sales', 'yellow', ['manager'], 'Ưu đãi vượt ngưỡng chờ duyệt', 'Quản lý duyệt hoặc từ chối.'),
  DEPOSIT_DUE: A('sales', 'yellow', ['sales', 'cashier'], 'Khách đặt cọc quá hạn chưa trả đủ', 'Gọi khách.'),
  LEAD_NOT_CONTACTED: A('sales', 'red', ['sales', 'manager'], 'Khách để lại thông tin trên web chưa được gọi', 'Gọi khách ngay.'),
  PAID_NOT_DELIVERED: A('sales', 'yellow', ['sales'], 'Khách trả đủ chưa giao xe', 'Hẹn giao xe.'),
  // Tiền
  // W51 vòng 5 (tiêu chí 1.24): sự kiện an ninh, báo chủ đại lý.
  SEC_NEW_DEVICE: A('other', 'yellow', ['owner'], 'Đăng nhập từ máy lạ', 'Hỏi nhân viên có đúng là họ không. Không phải: Nhân viên → đăng xuất mọi thiết bị, đặt lại mật khẩu.', true),
  SEC_LOGIN_LOCKED: A('other', 'red', ['owner'], 'Tài khoản bị khóa tạm vì sai nhiều lần', 'Hỏi nhân viên có quên mật khẩu không. Không phải họ: có người đoán mật khẩu, đổi mật khẩu và xem Lịch sử thao tác.', true),
  SEC_ROLE_CHANGED: A('other', 'yellow', ['owner'], 'Quyền nhân viên vừa thay đổi', 'Xem Lịch sử thao tác: ai đổi, đổi gì. Không đúng ý anh thì sửa lại vai trò.', true),
  SHIFT_CASH_DIFF: A('cash', 'red', ['manager'], 'Kết ca lệch tiền mặt', 'Quản lý duyệt ca.'),
  PAYMENT_FIXED_TO_BANK: A('cash', 'red', ['owner', 'accountant'], 'Tiền mặt sửa thành chuyển khoản', 'Tiền mặt rời két theo phiếu sửa hình thức: dán sao kê, thấy đúng khoản chuyển với mã này thì bấm Đã xử lý (ghi lý do).', true),
  BANK_REF_SPLIT: A('cash', 'yellow', ['manager', 'accountant'], 'Một mã chuyển khoản cho nhiều phiếu', 'Dán sao kê / xem tài khoản: tổng các phiếu cùng mã phải đúng số tiền khách chuyển. Khớp thì bấm Đã xử lý.', true),
  SHIFT_REOPENED: A('cash', 'red', ['manager'], 'Ca kết lệch được cho đếm lại', 'Xem lần đếm lại có khớp không; ca sau có thu bù không.', true),
  SHIFT_OPENING_GAP: A('cash', 'red', ['manager'], 'Mở ca có tiền (khác 0đ)', 'Hỏi người mở ca: tiền ở đâu ra, có phiếu không. Xong bấm Đã xử lý.', true),
  // W40 (anh chốt 08/12/2026): tiền mặt cuối ca nộp kế toán trong ngày.
  SHIFT_CASH_NOT_HANDED: A('cash', 'red', ['accountant', 'manager'], 'Tiền ca chưa nộp kế toán', 'Thu ngân nộp tiền mặt; kế toán nhận rồi bấm Duyệt nộp ở màn Thu ngân, ca (quỹ tiền mặt hoặc ngân hàng theo chi nhánh).'),
  // Xưởng
  RO_LATE: A('workshop', 'yellow', ['service_advisor'], 'Lệnh sửa chữa quá hẹn', 'Báo khách, đẩy KTV.'),
  WS_DEBT_OPEN: A('workshop', 'yellow', ['service_advisor', 'cashier'], 'Khách nợ tiền xưởng', 'Thu nợ.'),
  RO_NOT_IN_DMS: A('workshop', 'red', ['service_advisor', 'dms_clerk'], 'Lệnh trên PM chưa có LSC trên DMS', 'Mở LSC trên DMS theo bảng chép.'),
  DMS_RO_NOT_IN_APP: A('workshop', 'red', ['service_advisor', 'manager'], 'LSC trên DMS không có lệnh PM', 'Lập lệnh trên PM (kho chưa trừ).'),
  RO_DMS_NOT_CLOSED: A('workshop', 'yellow', ['service_advisor', 'dms_clerk'], 'Lệnh đã trả xe, LSC DMS chưa quyết toán', 'Quyết toán LSC trên DMS.'),
  RO_DMS_MISMATCH: A('workshop', 'yellow', ['service_advisor'], 'Lệnh khác LSC DMS', 'Sửa bên sai.'),
  // Bảo hành
  WTY_NO_CLAIM: A('warranty', 'red', ['service_advisor'], 'Lệnh bảo hành chưa có ĐXBH', 'Tạo ĐXBH trên DMS theo hồ sơ PM.'),
  SCRAP_MISSING: A('warranty', 'red', ['service_advisor', 'warehouse'], 'Thiếu phụ tùng cũ bảo hành', 'Quét phụ tùng cũ vào kho xác.'),
  SCRAP_AGING: A('warranty', 'yellow', ['warehouse'], 'Phụ tùng xác để quá lâu', 'Trả VinFast / hủy theo hướng dẫn.'),
  APV_WTY_DIFF: A('warranty', 'yellow', ['manager'], 'Duyệt bảo hành ngoài điều kiện', 'Theo dõi kết quả VinFast.'),
  WTY_REJECTED: A('warranty', 'red', ['manager', 'service_advisor'], 'ĐXBH bị từ chối / khóa', 'Quyết: khách trả hay đại lý chịu.'),
  WTY_NOT_IN_WCS: A('warranty', 'yellow', ['service_advisor', 'accountant'], 'ĐXBH đã duyệt chưa vào WCS', 'Đưa vào yêu cầu thanh toán.'),
  WTY_APPROVED_LESS: A('warranty', 'yellow', ['manager'], 'ĐXBH duyệt thiếu', 'Quyết phần thiếu.'),
  WCS_OPEN_LATE: A('warranty', 'yellow', ['accountant'], 'WCS chưa có tiền', 'Hỏi VinFast.'),
  // Claim
  DC_REJECTED: A('claims', 'red', ['accountant'], 'Đề nghị hỗ trợ bán xe bị từ chối', 'Mở lại đợt claim, sửa theo lý do, gửi lại.'),
  DC_WAITING_LONG: A('claims', 'yellow', ['accountant'], 'Đề nghị hỗ trợ chờ duyệt lâu', 'Hỏi VinFast.'),
  DC_OCR_MISMATCH: A('claims', 'yellow', ['accountant'], 'AI DMS báo hồ sơ không khớp', 'Kiểm thứ tự hóa đơn, chứng từ.'),
  CLAIM_ORDER_NO_DC: A('claims', 'yellow', ['accountant'], 'Xe đã xuất hóa đơn chưa claim', 'Đưa vào đợt claim tuần.'),
  CLAIM_AMOUNT_DIFF: A('claims', 'yellow', ['accountant'], 'Tiền hỗ trợ DMS khác chính sách PM', 'Kiểm chính sách.'),
  GSM_NO_INVOICE: A('claims', 'yellow', ['accountant'], 'GSM đã duyệt chưa xuất hóa đơn cho VinFast', 'Xuất hóa đơn, ghi số trên DMS.'),
  // Công nợ VinFast
  RECON_DUE: A('vf', 'yellow', ['accountant'], 'Đối soát chưa trả lời', 'Bấm Đồng ý / Không đồng ý trên DMS.'),
  RECON_RECHECK: A('vf', 'yellow', ['accountant'], 'Đối soát chờ kiểm lại', 'Khi VinFast gửi lại, dán lại.'),
  RECON_VF_ONLY: A('vf', 'red', ['accountant'], 'VinFast ghi khoản sổ đại lý không có', 'Kiểm đã nhận hàng / ghi nhận chưa.'),
};

const FALLBACK: AlertDef = { area: 'other', severity: 'yellow', owners: ['manager'], title: 'Cảnh báo khác', todo: 'Xem nội dung.', manual: true };
export const alertDef = (code: string): AlertDef => ALERT_CATALOG[code] ?? { ...FALLBACK, title: code };

/**
 * Duyệt theo mức (T14, W10 — ngưỡng TẠM, chờ anh chốt): số tiền tới `managerUpTo` thì quản lý duyệt (hoặc tự làm),
 * vượt thì phải chủ đại lý (quyền `approve.owner`). Chặn ở máy chủ: duyệt ca, ưu đãi xe, kiểm kê, phiếu xin duyệt và
 * khi quản lý tự làm việc vượt ngưỡng. `null` = quản lý luôn duyệt được.
 */
export const APPROVAL_LEVELS: Record<string, { managerUpTo: string | null }> = {
  /** Lệch tiền mặt kết ca (đồng). */
  shift_cash_diff: { managerUpTo: '2000000' },
  /** Mở ca với tiền đầu ca ít hơn tiền đếm cuối ca trước (tiền rời két giữa hai ca). */
  shift_open_gap: { managerUpTo: '2000000' },
  /** Ưu đãi bán xe (đồng). */
  vehicle_discount: { managerUpTo: '5000000' },
  /** Giá trị lệch kiểm kê (đồng, giá vốn, cộng cả thiếu và thừa). */
  count_diff: { managerUpTo: '5000000' },
  /** Phiếu chi vượt hạn mức ngày (số tiền phiếu). */
  expense: { managerUpTo: '5000000' },
  /** Nộp tiền mặt vào ngân hàng: tiền không ra khỏi đại lý. */
  deposit_bank: { managerUpTo: null },
  /** Trả lại tiền cọc / trả trước cho khách. */
  deposit_refund: { managerUpTo: '10000000' },
  /** Bán quầy giảm giá / cho nợ (số giảm + số nợ). */
  pos_sale: { managerUpTo: '2000000' },
  /** Khách trả lại hàng bán quầy (số tiền trả lại). */
  pos_return: { managerUpTo: '2000000' },
  /** Kiểm tra 13/12: xuất hủy / xuất dùng nội bộ (giá vốn, cộng dồn trong ngày của chi nhánh). */
  stock_issue: { managerUpTo: '5000000' },
  /** Kiểm tra 13/12: trả tiền VinFast (số tiền phiếu). */
  vf_pay: { managerUpTo: '20000000' },
  /** W40: phiếu chi trả nợ nhà cung cấp (số tiền phiếu). */
  supplier_pay: { managerUpTo: '20000000' },
  /** Lệnh xưởng: giảm giá, giá gõ tay, dòng nội bộ (phần chênh so với giá niêm yết). */
  ro_price: { managerUpTo: '2000000' },
  /** Đóng lệnh xưởng cho khách nợ. */
  ro_debt: { managerUpTo: '5000000' },
  /** Giao xe khi khách chưa trả đủ. */
  vehicle_debt: { managerUpTo: '20000000' },
  /** Bán xe lấy giá ngày cũ (phần chênh). */
  price_date: { managerUpTo: '5000000' },
  /** W43 (người thử 09/12): thêm / sửa tiền, mẫu xe, ngày của chương trình VinFast (tiền giảm mỗi xe).
   *  Tiền giảm theo chương trình không tính vào ngưỡng ưu đãi (VinFast trả lại) → chương trình giả = giảm giá không ai duyệt. Luôn chủ đại lý. */
  vf_program: { managerUpTo: '0' },
};
export type ApprovalKind = 'shift_cash_diff' | 'vehicle_discount' | 'count_diff';

/** Việc này cần chủ đại lý (vượt ngưỡng quản lý)? Không có số tiền thì quản lý duyệt. */
export function needsOwner(kind: string, amount: { abs(): { gt(n: string): boolean } } | null | undefined): boolean {
  const lim = APPROVAL_LEVELS[kind]?.managerUpTo;
  return !!amount && lim != null && amount.abs().gt(lim);
}
