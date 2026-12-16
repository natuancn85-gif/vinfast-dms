/**
 * Quyền và vai trò.
 *
 * W42 (anh dặn, theo tài liệu "Phân quyền tài khoản & Lịch sử thao tác" mục 2 — cây quyền KiotViet):
 * quyền chi tiết theo **Nhóm → Thẻ chức năng → Cột hành động** (Xem / Tạo / Chỉnh sửa / Xóa hoặc Hủy / Khác),
 * cộng quyền mức trường (giá vốn, giá nhập, SĐT, sửa giá / giảm giá / người bán trên màn bán, kiểm kho mù).
 * Chỉ giữ các chức năng app có thật (không có Zalo, voucher, chấm công, lương…).
 *
 * Quyền cũ (W33, 27 quyền theo nhóm việc) vẫn đọc được: vai trò lưu quyền cũ tự quy đổi sang các ô mới
 * (LEGACY_PERMISSIONS), nên không ai mất quyền đang có. Lưu vai trò ở form mới thì chỉ còn mã mới.
 * Thêm quyền mới: thêm vào PERMISSIONS + đặt vào thẻ trong PERMISSION_TREE (+ DEFAULT_ROLES nếu vai trò mặc định cần).
 */
export const PERMISSIONS = {
  // ---- Tổng quan
  'dashboard.view': 'Xem tổng quan bán hàng',
  // ---- Hàng hóa
  'product.view': 'Hàng hóa: xem danh sách, thẻ hàng',
  'product.create': 'Hàng hóa: tạo mới, thêm nhóm hàng',
  'product.update': 'Hàng hóa: sửa thông tin',
  'product.cost': 'Hàng hóa: xem giá vốn (không tick thì ẩn giá vốn, lợi nhuận)',
  'product.purchase_price': 'Hàng hóa: xem giá nhập',
  'pricebook.view': 'Thiết lập giá: xem bảng giá',
  'pricebook.create': 'Thiết lập giá: tạo bảng giá',
  'pricebook.update': 'Thiết lập giá: sửa giá, sửa bảng giá',
  'pricebook.export': 'Thiết lập giá: xuất file',
  // ---- Kho hàng
  'stock.view': 'Tồn kho: xem tồn, thẻ kho, tìm số khung',
  'stock.tidy': 'Tồn kho: dọn số khung nằm sai kho',
  'transfer.view': 'Chuyển hàng: xem phiếu chuyển',
  'transfer.create': 'Chuyển hàng: tạo phiếu chuyển',
  'transfer.update': 'Chuyển hàng: sửa phiếu tạm',
  'transfer.complete': 'Chuyển hàng: hoàn thành phiếu (xuất đi)',
  'transfer.receive': 'Chuyển hàng: nhận hàng ở chi nhánh đến',
  'transfer.cancel': 'Chuyển hàng: hủy phiếu',
  'count.view': 'Kiểm kho: xem phiếu kiểm kho',
  'count.view_stock': 'Kiểm kho: xem tồn kho hệ thống (không tick = kiểm mù)',
  'count.create': 'Kiểm kho: tạo phiếu, nhập số đếm',
  'count.complete': 'Kiểm kho: hoàn thành phiếu (gửi kết quả)',
  'issue.view': 'Xuất dùng nội bộ, xuất hủy: xem phiếu',
  'issue.internal': 'Xuất dùng nội bộ: tạo phiếu',
  'issue.scrap': 'Xuất hủy: tạo phiếu',
  'issue.cancel': 'Xuất dùng nội bộ, xuất hủy: hủy phiếu (W45)',
  // ---- Mua hàng
  'supplier.view': 'Nhà cung cấp: xem',
  'supplier.create': 'Nhà cung cấp: tạo mới',
  'supplier.update': 'Nhà cung cấp: sửa',
  'supplier.phone': 'Nhà cung cấp: xem và sửa số điện thoại',
  'supplier_debt.view': 'Công nợ nhà cung cấp: xem',
  'purchase_order.view': 'Đặt phụ tùng: xem phiếu đặt, gợi ý đặt',
  'purchase_order.create': 'Đặt phụ tùng: tạo phiếu đặt',
  'purchase_order.update': 'Đặt phụ tùng: ghép PO DMS',
  'purchase_order.cancel': 'Đặt phụ tùng: hủy phiếu đặt',
  'purchase_order.export': 'Đặt phụ tùng: xuất file đặt',
  'receipt.view': 'Nhập hàng: xem phiếu nhập, DO',
  'receipt.create': 'Nhập hàng: nhập xe, nhập theo DO, hàng ngoài',
  'receipt.cancel': 'Nhập hàng: hủy phiếu nhập (W45)',
  // ---- Bán hàng
  'pos.view_stock': 'Màn bán hàng: xem tồn kho khi tìm hàng',
  'pos.edit_price': 'Màn bán hàng: sửa đơn giá, đổi bảng giá',
  'pos.edit_discount': 'Màn bán hàng: giảm giá',
  'pos.edit_seller': 'Màn bán hàng: đổi người bán',
  'invoice.view': 'Hóa đơn: xem danh sách, chi tiết',
  'invoice.create': 'Hóa đơn: bán quầy (tạo hóa đơn)',
  'invoice.update_extra': 'Hóa đơn: sửa thông tin phụ (xuất hóa đơn đỏ)',
  'invoice.cancel': 'Hóa đơn: hủy',
  'return.create': 'Trả hàng: khách trả hàng bán quầy',
  'vehicle_sale.view': 'Bán xe: xem đơn xe',
  'vehicle_sale.create': 'Bán xe: tạo đơn xe',
  'vehicle_sale.update': 'Bán xe: sửa đơn (gán số khung, giấy tờ)',
  'vehicle_sale.deliver': 'Bán xe: giao xe (hoàn thành đơn)',
  'vehicle_sale.collect': 'Bán xe: thu cọc, thu tiền xe',
  'vehicle_sale.cancel': 'Bán xe: hủy đơn, nhận lại xe đã giao',
  'finance.view': 'Trả góp: xem công nợ đơn vị trả góp, phiếu tiền về (W47)',
  'finance.collect': 'Trả góp: ghi tiền đơn vị trả góp chuyển về, chia vào từng xe (W47)',
  'finance.cancel': 'Trả góp: hủy phiếu tiền về ghi nhầm (W47)',
  'finance.manage': 'Trả góp: thêm, sửa đơn vị trả góp (W47)',
  // ---- Khách hàng
  'customer.view': 'Khách hàng: xem',
  'customer.create': 'Khách hàng: tạo mới, đọc CCCD',
  'customer.update': 'Khách hàng: sửa',
  'customer.owner': 'Khách hàng: đổi người phụ trách',
  'customer.phone': 'Khách hàng: xem và sửa số điện thoại (không tick thì che số)',
  'customer.anonymize': 'Khách hàng: xóa thông tin cá nhân khi khách yêu cầu (NĐ 13/2023)',
  'customer_debt.view': 'Công nợ khách hàng: xem',
  // ---- Sổ quỹ
  'cashbook.view': 'Sổ quỹ: xem phiếu thu chi, tồn quỹ',
  'cashbook.create': 'Sổ quỹ: lập phiếu thu, phiếu chi, thêm loại thu chi',
  'cashbook.update': 'Sổ quỹ: sửa hình thức thu chi (tiền mặt ↔ chuyển khoản)',
  'cashbook.reconcile': 'Sổ quỹ: đối soát tiền về ngân hàng',
  'cashbook.cancel': 'Sổ quỹ: hủy phiếu thu chi',
  'shift.open': 'Ca thu ngân: mở ca, kết ca của mình',
  'shift.view': 'Ca thu ngân: xem phiếu bàn giao ca mọi người (và số tiền phải có trong két: đừng cấp cho thu ngân, mất đếm mù)',
  'shift.handover': 'Ca thu ngân: nhận tiền nộp cuối ca',
  'bank_account.create': 'Tài khoản ngân hàng: thêm',
  'bank_account.update': 'Tài khoản ngân hàng: sửa',
  // ---- Bán online
  'shop.view': 'Xe đăng web: xem',
  'shop.update': 'Xe đăng web: đăng, sửa, gỡ',
  'lead.view': 'Khách để lại thông tin trên web: xem',
  'lead.update': 'Khách để lại thông tin trên web: nhận, đổi trạng thái, tạo khách',
  // ---- Sửa chữa, bảo hành
  'ro.view': 'Lệnh sửa chữa: xem',
  'ro.create': 'Lệnh sửa chữa: lập lệnh (sửa chữa, bảo hành)',
  'ro.update': 'Lệnh sửa chữa: sửa dòng, báo giá, giao thợ, xong việc',
  'ro.close': 'Lệnh sửa chữa: thu tiền, đóng lệnh',
  'ro.cancel': 'Lệnh sửa chữa: hủy lệnh',
  'ro.reopen': 'Lệnh sửa chữa: mở lại lệnh đã đóng',
  'ro.tech': 'Kỹ thuật viên: bắt đầu / kết thúc việc, chụp ảnh, phụ tùng bảo hành cũ',
  'ro.parts': 'Thủ kho xưởng: xuất / trả phụ tùng theo lệnh',
  'service_catalog.update': 'Bảo hành, mẫu dịch vụ: sửa chính sách, mẫu, hàng loại trừ',
  // ---- VinFast
  'claim.view': 'Claim VinFast: xem đợt claim, GSM, chính sách',
  'claim.create': 'Claim VinFast: lập đợt, dòng, hồ sơ, tải file, ghi GSM',
  'claim.send': 'Claim VinFast: đánh dấu đã gửi',
  'claim.cancel': 'Claim VinFast: hủy, mở lại đợt',
  'claim.policy': 'Claim VinFast: sửa chương trình VinFast',
  'vf_ledger.view': 'Công nợ VinFast: xem sổ, đối soát',
  'vf_ledger.update': 'Công nợ VinFast: ghi tiền về / trả, ghi bảo hành duyệt, đối soát',
  'vf_ledger.export': 'Công nợ VinFast: xuất file',
  'dms.view': 'DMS: xem các file đã thả',
  'dms.import': 'DMS: thả file DMS',
  'alert.view': 'Cảnh báo lệch: xem, ghi chú',
  'alert.resolve': 'Cảnh báo lệch: giao việc, hoãn, đóng',
  // ---- Báo cáo
  'report.daily': 'Báo cáo cuối ngày',
  'report.morning': 'Báo sáng',
  'report.commission': 'Báo cáo doanh số, hoa hồng nhân viên',
  'report.bank': 'Báo cáo số dư tài khoản ngân hàng',
  // ---- Nhân viên
  'commission.view': 'Bảng hoa hồng: xem',
  'commission.update': 'Bảng hoa hồng: tạo, sửa, gán cho nhân viên',
  // ---- Duyệt, trợ lý
  'approve.manager': 'Duyệt của quản lý (việc vượt ngưỡng, lệch kho, lệch ca)',
  'approve.owner': 'Duyệt của chủ đại lý (việc vượt ngưỡng quản lý)',
  'agent.use': 'Trợ lý: gửi lệnh nội bộ (lệnh ghi phải có người khác duyệt)',
  // ---- Thiết lập
  'user.view': 'Người dùng: xem danh sách, vai trò, thiết bị',
  'user.create': 'Người dùng: tạo mới, thêm vai trò',
  'user.update': 'Người dùng: sửa, phân quyền, khóa, đặt mật khẩu tạm, sửa vai trò',
  'branch.update': 'Chi nhánh, kho: thêm, sửa, ngừng hoạt động chi nhánh',
  'opening.manage': 'Chuyển từ KiotViet (đầu kỳ)',
  'book_lock.view': 'Khóa sổ: xem',
  'book_lock.update': 'Khóa sổ: đặt, bỏ khóa sổ',
  'audit.view': 'Lịch sử thao tác: xem, xuất file',
} as const;

export type Permission = keyof typeof PERMISSIONS;
export const ALL = '*' as const;
/** Không phải quyền tick: chỉ cần có vai trò ở chi nhánh đang chọn (ô chọn tài khoản NH, tìm hàng khi bán, việc của tôi…). */
export const BRANCH_MEMBER = 'branch.member' as const;
export type PermissionNeed = Permission | typeof BRANCH_MEMBER;

// ================================================================ cây quyền (form vai trò)

export type ActionCol = 'view' | 'create' | 'update' | 'remove' | 'other';
export interface PermItem {
  key: Permission;
  /** Chữ trên ô tick (ngắn, trong thẻ). */
  label: string;
}
export interface PermCard {
  /** Mã thẻ (gợi ý từ mã chức năng KiotViet trong ngoặc vuông). */
  code: string;
  title: string;
  /** Cột thứ 4: danh mục dùng Xóa, chứng từ dùng Hủy. */
  removeKind?: 'delete' | 'cancel';
  cols: Partial<Record<ActionCol, PermItem[]>>;
  note?: string;
}
export interface PermGroup {
  title: string;
  cards: PermCard[];
}

const i = (key: Permission, label: string): PermItem => ({ key, label });

export const PERMISSION_TREE: PermGroup[] = [
  {
    title: 'Tổng quan',
    cards: [{ code: 'DashBoard', title: 'Xem tổng quan', cols: { view: [i('dashboard.view', 'Tổng quan bán hàng')] } }],
  },
  {
    title: 'Hàng hóa',
    cards: [
      {
        code: 'Product',
        title: 'Danh sách hàng hóa',
        cols: {
          view: [i('product.view', 'Hàng hóa')],
          create: [i('product.create', 'Hàng hóa')],
          update: [i('product.update', 'Hàng hóa')],
          other: [i('product.cost', 'Xem giá vốn'), i('product.purchase_price', 'Xem giá nhập')],
        },
      },
      {
        code: 'PriceBook',
        title: 'Thiết lập giá',
        cols: { view: [i('pricebook.view', 'Bảng giá')], create: [i('pricebook.create', 'Bảng giá')], update: [i('pricebook.update', 'Bảng giá, giá bán')], other: [i('pricebook.export', 'Xuất file')] },
      },
    ],
  },
  {
    title: 'Kho hàng',
    cards: [
      { code: 'Stock', title: 'Tồn kho, thẻ kho', cols: { view: [i('stock.view', 'Tồn kho, thẻ kho, số khung')], other: [i('stock.tidy', 'Dọn số khung nằm sai kho')] } },
      {
        code: 'Transfer',
        title: 'Chuyển hàng',
        removeKind: 'cancel',
        cols: {
          view: [i('transfer.view', 'Phiếu chuyển')],
          create: [i('transfer.create', 'Phiếu chuyển')],
          update: [i('transfer.update', 'Phiếu chuyển'), i('transfer.complete', 'Hoàn thành phiếu (xuất đi)'), i('transfer.receive', 'Nhận hàng')],
          remove: [i('transfer.cancel', 'Phiếu chuyển')],
        },
        note: 'Nhận hàng: thủ kho chi nhánh đến chỉ cần quyền này (không cần quyền tạo).',
      },
      {
        code: 'StockTake',
        title: 'Kiểm kho',
        cols: { view: [i('count.view', 'Phiếu kiểm kho'), i('count.view_stock', 'Tồn kho')], create: [i('count.create', 'Phiếu kiểm kho')], update: [i('count.complete', 'Hoàn thành phiếu')] },
        note: 'Không tick "Xem tồn kho" thì nhân viên kiểm mù: chỉ nhập số đếm thực tế, không thấy số trên máy.',
      },
      {
        code: 'InternalUse',
        title: 'Xuất dùng nội bộ, xuất hủy',
        cols: { view: [i('issue.view', 'Phiếu xuất')], create: [i('issue.internal', 'Xuất dùng nội bộ'), i('issue.scrap', 'Xuất hủy')], remove: [i('issue.cancel', 'Phiếu xuất')] },
      },
    ],
  },
  {
    title: 'Mua hàng',
    cards: [
      {
        code: 'Supplier',
        title: 'Danh sách nhà cung cấp',
        cols: { view: [i('supplier.view', 'Nhà cung cấp')], create: [i('supplier.create', 'Nhà cung cấp')], update: [i('supplier.update', 'Nhà cung cấp')], other: [i('supplier.phone', 'Xem và sửa số điện thoại')] },
      },
      { code: 'SupplierAdjustment', title: 'Công nợ nhà cung cấp', cols: { view: [i('supplier_debt.view', 'Công nợ')] } },
      {
        code: 'OrderSupplier',
        title: 'Đặt phụ tùng (đặt hàng nhập)',
        removeKind: 'cancel',
        cols: {
          view: [i('purchase_order.view', 'Phiếu đặt')],
          create: [i('purchase_order.create', 'Phiếu đặt')],
          update: [i('purchase_order.update', 'Ghép PO DMS')],
          remove: [i('purchase_order.cancel', 'Phiếu đặt')],
          other: [i('purchase_order.export', 'Xuất file đặt')],
        },
      },
      { code: 'PurchaseOrder', title: 'Nhập hàng', cols: { view: [i('receipt.view', 'Phiếu nhập, DO')], create: [i('receipt.create', 'Phiếu nhập (xe, DO, hàng ngoài)')], remove: [i('receipt.cancel', 'Phiếu nhập')] } },
    ],
  },
  {
    title: 'Bán hàng',
    cards: [
      {
        code: 'V3PreOderInvoice',
        title: 'Trên màn bán hàng',
        cols: { view: [i('pos.view_stock', 'Tồn kho')], update: [i('pos.edit_price', 'Đơn giá, bảng giá'), i('pos.edit_discount', 'Giảm giá'), i('pos.edit_seller', 'Người bán')] },
        note: 'Quyền mức trường: không tick thì ô bị khóa, máy chủ cũng chặn.',
      },
      {
        code: 'V3InvoiceRelated',
        title: 'Hóa đơn (bán quầy)',
        removeKind: 'cancel',
        cols: {
          view: [i('invoice.view', 'Hóa đơn')],
          create: [i('invoice.create', 'Hóa đơn')],
          update: [i('invoice.update_extra', 'Thông tin phụ (hóa đơn đỏ)')],
          remove: [i('invoice.cancel', 'Hóa đơn')],
        },
      },
      { code: 'Return', title: 'Trả hàng', cols: { create: [i('return.create', 'Đơn trả hàng')] } },
      {
        code: 'VehicleSale',
        title: 'Bán xe',
        removeKind: 'cancel',
        cols: {
          view: [i('vehicle_sale.view', 'Đơn xe')],
          create: [i('vehicle_sale.create', 'Đơn xe')],
          update: [i('vehicle_sale.update', 'Đơn xe (số khung, giấy tờ)'), i('vehicle_sale.deliver', 'Giao xe'), i('vehicle_sale.collect', 'Thu cọc, tiền xe')],
          remove: [i('vehicle_sale.cancel', 'Đơn xe, nhận lại xe')],
        },
      },
      {
        code: 'Installment',
        title: 'Trả góp (công nợ đơn vị trả góp)',
        removeKind: 'cancel',
        cols: {
          view: [i('finance.view', 'Công nợ, phiếu tiền về')],
          create: [i('finance.collect', 'Ghi tiền về')],
          update: [i('finance.manage', 'Đơn vị trả góp')],
          remove: [i('finance.cancel', 'Phiếu tiền về')],
        },
        note: 'Chọn trả góp trên đơn xe chỉ cần quyền tạo / sửa đơn xe.',
      },
    ],
  },
  {
    title: 'Khách hàng',
    cards: [
      {
        code: 'Customer',
        title: 'Danh sách khách hàng',
        cols: {
          view: [i('customer.view', 'Khách hàng')],
          create: [i('customer.create', 'Khách hàng')],
          update: [i('customer.update', 'Khách hàng'), i('customer.owner', 'Người phụ trách')],
          other: [i('customer.phone', 'Xem và sửa số điện thoại'), i('customer.anonymize', 'Xóa thông tin cá nhân (khách yêu cầu)')],
        },
      },
      { code: 'CustomerAdjustment', title: 'Công nợ khách hàng', cols: { view: [i('customer_debt.view', 'Công nợ')] } },
    ],
  },
  {
    title: 'Sổ quỹ',
    cards: [
      {
        code: 'CashFlow',
        title: 'Sổ quỹ',
        removeKind: 'cancel',
        cols: {
          view: [i('cashbook.view', 'Phiếu thu chi')],
          create: [i('cashbook.create', 'Phiếu thu chi')],
          update: [i('cashbook.update', 'Hình thức thu chi'), i('cashbook.reconcile', 'Đối soát ngân hàng')],
          remove: [i('cashbook.cancel', 'Phiếu thu chi')],
        },
      },
      { code: 'V3ShiftManagement', title: 'Ca thu ngân, kết ca', cols: { create: [i('shift.open', 'Mở, kết ca của mình')], other: [i('shift.view', 'Xem phiếu bàn giao ca'), i('shift.handover', 'Nhận tiền nộp ca')] } },
      { code: 'BankAccount', title: 'Tài khoản ngân hàng', cols: { create: [i('bank_account.create', 'Tài khoản ngân hàng')], update: [i('bank_account.update', 'Tài khoản ngân hàng')] } },
    ],
  },
  {
    title: 'Bán online',
    cards: [
      { code: 'ShopListing', title: 'Xe đăng web', cols: { view: [i('shop.view', 'Xe đăng web')], update: [i('shop.update', 'Xe đăng web')] } },
      { code: 'OnlineLead', title: 'Khách để lại thông tin trên web', cols: { view: [i('lead.view', 'Khách web')], update: [i('lead.update', 'Khách web')] } },
    ],
  },
  {
    title: 'Sửa chữa, bảo hành',
    cards: [
      {
        code: 'RepairOrder',
        title: 'Lệnh sửa chữa',
        removeKind: 'cancel',
        cols: {
          view: [i('ro.view', 'Lệnh')],
          create: [i('ro.create', 'Lệnh')],
          update: [i('ro.update', 'Lệnh'), i('ro.close', 'Thu tiền, đóng lệnh'), i('ro.reopen', 'Mở lại lệnh đã đóng')],
          remove: [i('ro.cancel', 'Lệnh')],
        },
      },
      { code: 'Technician', title: 'Kỹ thuật viên, thủ kho xưởng', cols: { update: [i('ro.tech', 'Việc của thợ'), i('ro.parts', 'Xuất / trả phụ tùng')] } },
      { code: 'ServiceCatalog', title: 'Bảo hành, mẫu dịch vụ', cols: { update: [i('service_catalog.update', 'Chính sách, mẫu, hàng loại trừ')] } },
    ],
  },
  {
    title: 'VinFast, DMS',
    cards: [
      {
        code: 'Claim',
        title: 'Claim VinFast, GSM',
        removeKind: 'cancel',
        cols: {
          view: [i('claim.view', 'Đợt claim, GSM')],
          create: [i('claim.create', 'Đợt claim, hồ sơ, GSM')],
          update: [i('claim.send', 'Đã gửi'), i('claim.policy', 'Chương trình VinFast')],
          remove: [i('claim.cancel', 'Đợt claim')],
        },
      },
      { code: 'VfLedger', title: 'Công nợ VinFast', cols: { view: [i('vf_ledger.view', 'Sổ, đối soát')], update: [i('vf_ledger.update', 'Ghi tiền, bảo hành, đối soát')], other: [i('vf_ledger.export', 'Xuất file')] } },
      { code: 'Dms', title: 'File DMS', cols: { view: [i('dms.view', 'File đã thả')], create: [i('dms.import', 'Thả file DMS')] } },
      { code: 'Alert', title: 'Cảnh báo lệch', cols: { view: [i('alert.view', 'Cảnh báo')], update: [i('alert.resolve', 'Giao việc, hoãn, đóng')] } },
    ],
  },
  {
    title: 'Báo cáo',
    cards: [
      {
        code: 'Report',
        title: 'Báo cáo',
        cols: { view: [i('report.daily', 'Cuối ngày'), i('report.morning', 'Báo sáng'), i('report.commission', 'Doanh số, hoa hồng NV'), i('report.bank', 'Số dư ngân hàng')] },
        note: 'Mỗi ô là quyền xem một báo cáo.',
      },
    ],
  },
  {
    title: 'Nhân viên',
    cards: [{ code: 'V3Commission', title: 'Bảng hoa hồng', cols: { view: [i('commission.view', 'Bảng hoa hồng')], update: [i('commission.update', 'Bảng hoa hồng, gán nhân viên')] } }],
  },
  {
    title: 'Duyệt, trợ lý',
    cards: [
      { code: 'Approval', title: 'Duyệt vượt ngưỡng', cols: { other: [i('approve.manager', 'Duyệt của quản lý'), i('approve.owner', 'Duyệt của chủ đại lý')] } },
      { code: 'Agent', title: 'Trợ lý', cols: { other: [i('agent.use', 'Dùng trợ lý')] } },
    ],
  },
  {
    title: 'Thiết lập',
    cards: [
      {
        code: 'User',
        title: 'Danh sách người dùng',
        cols: { view: [i('user.view', 'Người dùng')], create: [i('user.create', 'Người dùng')], update: [i('user.update', 'Người dùng, phân quyền')] },
        note: 'Sửa người dùng là quyền rất mạnh: chỉ chủ đại lý cấp được.',
      },
      { code: 'Branch', title: 'Chi nhánh, kho', cols: { update: [i('branch.update', 'Chi nhánh, kho')] } },
      { code: 'Opening', title: 'Chuyển từ KiotViet', cols: { other: [i('opening.manage', 'Nhập số đầu kỳ')] } },
      { code: 'BookLock', title: 'Khóa sổ', cols: { view: [i('book_lock.view', 'Khóa sổ')], update: [i('book_lock.update', 'Khóa sổ')] } },
      { code: 'AuditTrail', title: 'Lịch sử thao tác', cols: { view: [i('audit.view', 'Lịch sử thao tác')] } },
    ],
  },
];

export const ACTION_COLS: { col: ActionCol; label: (c: PermCard) => string }[] = [
  { col: 'view', label: () => 'Xem' },
  { col: 'create', label: () => 'Tạo' },
  { col: 'update', label: () => 'Chỉnh sửa' },
  { col: 'remove', label: (c) => (c.removeKind === 'delete' ? 'Xóa' : 'Hủy') },
  { col: 'other', label: () => 'Khác' },
];

export const cardKeys = (c: PermCard): Permission[] => Object.values(c.cols).flatMap((xs) => (xs ?? []).map((x) => x.key));
/** Thẻ chứa quyền. */
export const cardOf = (p: string): PermCard | undefined => PERMISSION_TREE.flatMap((g) => g.cards).find((c) => cardKeys(c).includes(p as Permission));

// ================================================================ quyền cũ → quyền mới

/** Quyền cũ (W33) quy đổi sang ô mới: vai trò đang lưu quyền cũ vẫn làm đúng những việc cũ. */
export const LEGACY_PERMISSIONS: Record<string, Permission[]> = {
  'org.manage': ['branch.update', 'bank_account.create', 'bank_account.update', 'opening.manage', 'book_lock.view', 'book_lock.update'],
  'users.manage': ['user.view', 'user.create', 'user.update', 'commission.update'],
  'audit.view': ['audit.view'],
  'alerts.view': ['alert.view'],
  'alerts.resolve': ['alert.resolve'],
  'dms.import': ['dms.view', 'dms.import'],
  'docs.view': ['ro.view', 'book_lock.view'],
  'docs.cancel': ['cashbook.cancel', 'cashbook.update', 'invoice.cancel', 'vehicle_sale.cancel', 'ro.reopen', 'finance.cancel'],
  'stock.view': ['stock.view', 'product.view', 'transfer.view', 'issue.view', 'receipt.view', 'purchase_order.view', 'pos.view_stock', 'supplier.view'],
  'cost.view': ['product.cost', 'product.purchase_price'],
  'money.view': [
    'dashboard.view',
    'cashbook.view',
    'cashbook.reconcile',
    'shift.view',
    'shift.handover',
    'customer_debt.view',
    'supplier_debt.view',
    'supplier.view',
    'report.daily',
    'report.morning',
    'report.commission',
    'report.bank',
    'vf_ledger.view',
    'vf_ledger.export',
    'commission.view',
    'finance.view',
  ],
  'workshop.ro.manage': ['ro.view', 'ro.create', 'ro.update', 'ro.cancel'],
  'workshop.parts.issue': ['ro.view', 'ro.parts'],
  'workshop.tech': ['ro.view', 'ro.tech'],
  'sales.manage': [
    'invoice.view',
    'invoice.create',
    'invoice.update_extra',
    'vehicle_sale.view',
    'vehicle_sale.create',
    'vehicle_sale.update',
    'vehicle_sale.deliver',
    'customer.view',
    'customer.create',
    'customer.update',
    'customer.owner',
    'customer.phone',
    'lead.view',
    'lead.update',
    'pos.view_stock',
    'pos.edit_price',
    'pos.edit_discount',
    'pos.edit_seller',
  ],
  'cash.collect': ['shift.open', 'cashbook.create', 'vehicle_sale.collect', 'return.create', 'ro.close', 'invoice.view'],
  'approve.manager': ['approve.manager'],
  'approve.owner': ['approve.owner'],
  'catalog.manage': ['product.view', 'product.create', 'product.update', 'shop.view', 'shop.update', 'service_catalog.update'],
  'price.manage': ['pricebook.view', 'pricebook.create', 'pricebook.update', 'pricebook.export'],
  'stock.transfer': ['transfer.view', 'transfer.create', 'transfer.update', 'transfer.complete', 'transfer.receive', 'transfer.cancel', 'issue.view', 'issue.internal', 'receipt.view', 'receipt.create', 'stock.tidy'],
  'stock.count': ['count.view', 'count.view_stock', 'count.create', 'count.complete'],
  'purchase.manage': ['purchase_order.view', 'purchase_order.create', 'purchase_order.update', 'purchase_order.cancel', 'purchase_order.export', 'supplier.view', 'supplier.create', 'supplier.update', 'supplier.phone'],
  'claims.manage': ['claim.view', 'claim.create', 'claim.send', 'claim.cancel', 'claim.policy'],
  'agent.use': ['agent.use'],
  'vf.ledger.manage': ['vf_ledger.view', 'vf_ledger.update', 'vf_ledger.export', 'finance.view', 'finance.collect', 'finance.manage'],
};

export const isPermission = (p: string): p is Permission => Object.hasOwn(PERMISSIONS, p);
export const isLegacyPermission = (p: string) => Object.hasOwn(LEGACY_PERMISSIONS, p) && !isPermission(p);

/** Quyền đang có (đã quy đổi quyền cũ sang ô mới). Giữ '*' nếu có. */
export function effectivePermissions(granted: readonly string[]): string[] {
  const out = new Set<string>();
  for (const g of granted) {
    if (g === ALL || isPermission(g)) out.add(g);
    for (const x of LEGACY_PERMISSIONS[g] ?? []) out.add(x);
  }
  // Quyền cũ: xuất hủy là việc của người vừa chuyển kho vừa duyệt quản lý (W26).
  if (granted.includes('stock.transfer') && granted.includes('approve.manager')) out.add('issue.scrap');
  // W45: hủy phiếu nhập / phiếu xuất: quản lý kho (vai trò cũ) có sẵn.
  if (granted.includes('stock.transfer') && granted.includes('approve.manager')) (out.add('issue.cancel'), out.add('receipt.cancel'));
  return [...out];
}

/**
 * Có quyền không. `granted` có thể còn quyền cũ (tự quy đổi). `need` là quyền mới; BRANCH_MEMBER = chỉ cần có vai trò.
 * Hỏi bằng quyền cũ (chỗ chưa đổi) thì đủ khi có một trong các ô mới thuộc quyền cũ đó.
 */
export function hasPermission(granted: readonly string[], need: string): boolean {
  if (granted.includes(ALL) || granted.includes(need)) return true;
  if (need === BRANCH_MEMBER) return granted.length > 0;
  const eff = effectivePermissions(granted);
  if (eff.includes(need)) return true;
  const legacy = LEGACY_PERMISSIONS[need];
  return !!legacy && !isPermission(need) && legacy.some((x) => eff.includes(x));
}

/** W17: lệnh ghi của trợ lý → quyền cần có để DUYỆT (dùng chung cho màn "Việc của tôi" và lúc bấm duyệt). */
export const AGENT_APPROVE_PERMISSION: Record<string, Permission> = {
  'claims.batch.create': 'claim.create',
  'gsm.book': 'claim.create',
  'warranty.book': 'vf_ledger.update',
};

// ================================================================ quyền đi kèm, ai cấp được

/**
 * Quyền đi kèm: tick một ô thì tự tick ô Xem đầu tiên của thẻ (tránh cấu hình vô nghĩa, theo đề xuất tài liệu 2.20),
 * cộng vài quyền cần thêm ở thẻ khác.
 */
const EXTRA_REQUIRES: Partial<Record<Permission, Permission[]>> = {
  'product.purchase_price': ['product.cost'],
  'pricebook.view': ['product.view'],
  'pricebook.update': ['product.view'],
  // W42 thử trên máy thật: màn mở được nhưng thiếu dữ liệu nếu thiếu các ô này.
  'commission.view': ['product.view'],
  'vehicle_sale.collect': ['customer.view'],
  'cashbook.create': ['shift.open'],
  'pricebook.create': ['product.view'],
  'transfer.receive': ['transfer.view'],
  'count.complete': ['count.create'],
  'return.create': ['invoice.view'],
  'invoice.create': ['customer.view'],
  'vehicle_sale.create': ['customer.view'],
  'customer.owner': ['customer.update'],
  'cashbook.cancel': ['approve.manager'],
  'invoice.cancel': ['approve.manager'],
  'vehicle_sale.cancel': ['approve.manager'],
  'finance.cancel': ['approve.manager'],
  'ro.reopen': ['approve.manager'],
  'approve.owner': ['approve.manager'],
  'user.create': ['user.view', 'audit.view'],
  'user.update': ['user.view', 'audit.view'],
  'vf_ledger.update': ['vf_ledger.view'],
  'claim.policy': ['claim.view'],
  'ro.close': ['ro.view'],
  'ro.tech': ['ro.view'],
  'ro.parts': ['ro.view'],
  'stock.tidy': ['stock.view'],
  'issue.internal': ['issue.view'],
  'issue.scrap': ['issue.view', 'approve.manager'],
  'issue.cancel': ['issue.view', 'approve.manager'],
  'receipt.cancel': ['receipt.view', 'approve.manager'],
  'shift.handover': ['shift.view'],
};

export const PERMISSION_REQUIRES: Partial<Record<Permission, Permission[]>> = (() => {
  const out: Partial<Record<Permission, Permission[]>> = {};
  for (const g of PERMISSION_TREE)
    for (const c of g.cards) {
      const view = c.cols.view?.[0]?.key;
      for (const k of cardKeys(c)) {
        const need = new Set<Permission>(EXTRA_REQUIRES[k] ?? []);
        // Ô xem phụ (VD "Kiểm kho: Tồn kho") cũng cần ô xem chính.
        if (view && k !== view) need.add(view);
        if (need.size) out[k] = [...need];
      }
    }
  return out;
})();

/** Chỉ chủ đại lý (toàn quyền) mới cấp được: quản lý người dùng, chi nhánh, đầu kỳ, khóa sổ, tài khoản NH, duyệt của chủ. */
export const OWNER_ONLY_PERMISSIONS: readonly Permission[] = ['user.view', 'user.create', 'user.update', 'commission.update', 'branch.update', 'bank_account.create', 'bank_account.update', 'opening.manage', 'book_lock.update', 'approve.owner'];

/** Quyền thiếu điều kiện: [quyền, các quyền đi kèm còn thiếu]. */
export function missingRequires(perms: readonly string[]): { perm: Permission; needs: Permission[] }[] {
  if (perms.includes(ALL)) return [];
  const have = new Set(effectivePermissions(perms));
  const out: { perm: Permission; needs: Permission[] }[] = [];
  for (const p of have) {
    if (!isPermission(p)) continue;
    const needs = (PERMISSION_REQUIRES[p] ?? []).filter((n) => !have.has(n));
    if (needs.length) out.push({ perm: p, needs });
  }
  return out;
}

/** Bật các quyền kèm đủ quyền đi kèm (lồng nhau). Quyền cũ tự quy đổi. */
export function withRequires(perms: readonly string[]): Permission[] {
  const out = new Set<Permission>();
  const add = (p: Permission) => {
    if (out.has(p)) return;
    out.add(p);
    for (const n of PERMISSION_REQUIRES[p] ?? []) add(n);
  };
  for (const p of effectivePermissions(perms)) if (isPermission(p)) add(p);
  return [...out];
}

/** Tắt một quyền thì các quyền cần nó cũng phải tắt (lồng nhau). */
export function dependentsOf(perm: Permission): Permission[] {
  const out = new Set<Permission>();
  const walk = (x: Permission) => {
    for (const [p, needs] of Object.entries(PERMISSION_REQUIRES) as [Permission, Permission[]][]) {
      if (needs.includes(x) && !out.has(p)) {
        out.add(p);
        walk(p);
      }
    }
  };
  walk(perm);
  return [...out];
}

/**
 * Người làm (có quyền `actor`) có cấp / sửa được bộ quyền `target` không: không cấp quyền mình không có,
 * quyền chỉ chủ đại lý cấp, và toàn quyền ('*') chỉ chủ đại lý. Trả các quyền vượt (rỗng = được). So sau khi quy đổi quyền cũ.
 */
export function beyondActor(actor: readonly string[], target: readonly string[]): string[] {
  if (actor.includes(ALL)) return [];
  const mine = new Set(effectivePermissions(actor));
  return effectivePermissions(target).filter((p) => p === ALL || !mine.has(p) || (OWNER_ONLY_PERMISSIONS as readonly string[]).includes(p));
}

/** Tên quyền cũ (W33) để lịch sử thao tác cũ vẫn đọc được. */
const LEGACY_LABELS: Record<string, string> = {
  'org.manage': 'Quản lý cửa hàng, chi nhánh (cũ)',
  'users.manage': 'Quản lý nhân viên, phân quyền (cũ)',
  'alerts.view': 'Xem cảnh báo lệch (cũ)',
  'alerts.resolve': 'Xử lý cảnh báo lệch (cũ)',
  'docs.view': 'Xem chứng từ (cũ)',
  'docs.cancel': 'Hủy chứng từ (cũ)',
  'cost.view': 'Xem giá vốn (cũ)',
  'money.view': 'Xem sổ tiền, công nợ (cũ)',
  'workshop.ro.manage': 'Lập, sửa lệnh sửa chữa (cũ)',
  'workshop.parts.issue': 'Xuất phụ tùng cho lệnh (cũ)',
  'workshop.tech': 'Kỹ thuật viên (cũ)',
  'sales.manage': 'Bán hàng (cũ)',
  'cash.collect': 'Thu tiền (cũ)',
  'catalog.manage': 'Sửa danh mục hàng (cũ)',
  'price.manage': 'Đặt giá bán (cũ)',
  'stock.transfer': 'Chuyển kho, nhập, xuất (cũ)',
  'stock.count': 'Kiểm kho (cũ)',
  'purchase.manage': 'Đặt hàng, nhà cung cấp (cũ)',
  'claims.manage': 'Claim VinFast (cũ)',
  'vf.ledger.manage': 'Công nợ VinFast (cũ)',
};
export const permLabel = (p: string) => (p === ALL ? 'Toàn quyền (chủ đại lý)' : isPermission(p) ? PERMISSIONS[p] : LEGACY_LABELS[p] ?? p);

/** Nhóm quyền theo cây (cho bảng so quyền, lịch sử). */
export const PERMISSION_GROUPS: { title: string; perms: Permission[] }[] = PERMISSION_TREE.map((g) => ({ title: g.title, perms: g.cards.flatMap(cardKeys) }));

/** Vai trò mặc định (seed, lệnh tạo cửa hàng). */
export const DEFAULT_ROLES: { code: string; name: string; permissions: (Permission | typeof ALL)[] }[] = [
  { code: 'owner', name: 'Chủ đại lý', permissions: [ALL] },
  ...(
    [
      ['manager', 'Quản lý cửa hàng', ['alerts.view', 'alerts.resolve', 'audit.view', 'docs.view', 'docs.cancel', 'stock.view', 'cost.view', 'money.view', 'approve.manager', 'cash.collect', 'sales.manage', 'dms.import', 'catalog.manage', 'price.manage', 'stock.transfer', 'stock.count', 'purchase.manage', 'claims.manage', 'vf.ledger.manage', 'agent.use']],
      ['dms_clerk', 'Người khai DMS', ['dms.import', 'alerts.view', 'docs.view']],
      ['warehouse', 'Thủ kho', ['stock.view', 'workshop.parts.issue', 'docs.view', 'alerts.view', 'catalog.manage', 'stock.transfer', 'stock.count', 'purchase.manage']],
      ['sales', 'Tư vấn bán hàng', ['sales.manage', 'stock.view', 'docs.view']],
      ['cashier', 'Thu ngân', ['cash.collect', 'sales.manage', 'docs.view']],
      ['service_advisor', 'Cố vấn dịch vụ', ['workshop.ro.manage', 'workshop.tech', 'stock.view', 'docs.view', 'alerts.view', 'purchase.manage']],
      ['technician', 'Kỹ thuật viên', ['docs.view', 'workshop.tech']],
      ['accountant', 'Kế toán', ['money.view', 'stock.view', 'cost.view', 'docs.view', 'alerts.view', 'dms.import', 'claims.manage', 'vf.ledger.manage', 'agent.use']],
    ] as const
  ).map(([code, name, legacy]) => ({ code, name, permissions: withRequires(effectivePermissions(legacy)) })),
];
