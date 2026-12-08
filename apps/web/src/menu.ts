/**
 * W26 — Menu dọc bên trái theo nhóm (anh dặn: 1 Tổng quan, 2 Bán hàng, 3 Kho, 4 Khách hàng, 5 Kế toán,
 * Bảo hành & sửa chữa, Claim VinFast). Mỗi mục cần một quyền ở chi nhánh đang chọn.
 */
export interface MenuItem {
  path: string;
  label: string;
  perm: string;
  /** Có màn hình điện thoại (nút to, quét liên tục). */
  mobile?: boolean;
  ready?: boolean;
}
export interface MenuGroup {
  label: string;
  icon: string;
  items: MenuItem[];
}

export const MENU: MenuGroup[] = [
  {
    label: 'Tổng quan',
    icon: '◧',
    items: [
      { path: '/dashboard', label: 'Tổng quan bán hàng', perm: 'money.view', ready: true },
      { path: '/dms', label: 'Việc DMS hôm nay (thả file)', perm: 'dms.import', ready: true },
      { path: '/my-work', label: 'Việc của tôi', perm: 'docs.view', mobile: true, ready: true },
      { path: '/alerts', label: 'Cảnh báo lệch', perm: 'alerts.view', ready: true },
    ],
  },
  {
    label: 'Bán hàng',
    icon: '🛵',
    items: [
      { path: '/sales/vehicles/new', label: 'Bán hàng (xe, đồ)', perm: 'sales.manage', ready: true },
      { path: '/invoices', label: 'Hóa đơn', perm: 'sales.manage', ready: true },
      { path: '/shop-listings', label: 'Xe đăng web', perm: 'catalog.manage', ready: true },
    ],
  },
  {
    label: 'Kho',
    icon: '▦',
    items: [
      // W28 (anh dặn): Hàng hóa, Thiết lập giá, Chuyển chi nhánh, Kiểm kho, Xuất dùng nội bộ, Xuất hủy. Thẻ kho, quét số khung giữ lại.
      { path: '/catalog', label: 'Hàng hóa', perm: 'stock.view', ready: true },
      { path: '/pricing', label: 'Thiết lập giá', perm: 'price.manage', ready: true },
      { path: '/vf-programs', label: 'Chương trình VinFast', perm: 'claims.manage', ready: true },
      { path: '/transfers', label: 'Chuyển chi nhánh', perm: 'stock.transfer', mobile: true, ready: true },
      { path: '/counts', label: 'Kiểm kho', perm: 'stock.count', mobile: true, ready: true },
      { path: '/stock-out/internal', label: 'Xuất dùng nội bộ', perm: 'stock.transfer', ready: true },
      { path: '/stock-out/scrap', label: 'Xuất hủy', perm: 'stock.transfer', ready: true },
      { path: '/stock', label: 'Thẻ kho, tìm số khung', perm: 'stock.view', ready: true },
    ],
  },
  {
    label: 'Mua hàng',
    icon: '🛒',
    items: [
      { path: '/suppliers', label: 'Nhà cung cấp', perm: 'docs.view', ready: true },
      { path: '/purchasing', label: 'Đặt phụ tùng', perm: 'purchase.manage', ready: true },
      { path: '/receiving', label: 'Nhập hàng', perm: 'stock.transfer', mobile: true, ready: true },
    ],
  },
  {
    label: 'Khách hàng',
    icon: '☺',
    items: [
      { path: '/customers', label: 'Khách hàng', perm: 'sales.manage', ready: true },
      { path: '/online-leads', label: 'Khách để lại thông tin trên web', perm: 'sales.manage', mobile: true, ready: true },
    ],
  },
  {
    label: 'Kế toán',
    icon: '₫',
    items: [
      { path: '/cash', label: 'Thu ngân, ca', perm: 'cash.collect', mobile: true, ready: true },
      { path: '/money', label: 'Sổ quỹ, công nợ khách', perm: 'money.view', ready: true },
      { path: '/bank-accounts', label: 'Tài khoản ngân hàng', perm: 'money.view', ready: true },
      { path: '/vf-ledger', label: 'Công nợ VinFast', perm: 'money.view', ready: true },
      { path: '/reports/daily', label: 'Báo cáo cuối ngày', perm: 'money.view', ready: true },
      { path: '/morning', label: 'Báo sáng', perm: 'money.view', ready: true },
    ],
  },
  {
    label: 'Bảo hành, sửa chữa',
    icon: '🔧',
    items: [
      // W32 (anh dặn): một danh sách gộp Sửa chữa + Bảo hành, có tìm, lọc; nút "+ Sửa chữa", "+ Bảo hành" mở khung lập lệnh.
      { path: '/workshop', label: 'Sửa chữa, bảo hành', perm: 'workshop.ro.manage', ready: true },
    ],
  },
  {
    label: 'Claim VinFast',
    icon: '⇪',
    items: [{ path: '/claims', label: 'Claim VinFast, GSM, hồ sơ', perm: 'claims.manage', ready: true }],
  },
  {
    // W34 (anh dặn): nhóm Nhân viên theo KiotViet.
    label: 'Nhân viên',
    icon: '👥',
    items: [
      { path: '/staff', label: 'Danh sách nhân viên', perm: 'users.manage', ready: true },
      { path: '/commissions', label: 'Bảng hoa hồng', perm: 'money.view', ready: true },
      { path: '/commissions/report', label: 'Doanh số, hoa hồng nhân viên', perm: 'money.view', ready: true },
    ],
  },
  {
    // W41 (anh dặn): Cài đặt theo KiotViet "Thiết lập": người dùng, vai trò, lịch sử thao tác, khóa sổ.
    label: 'Cài đặt',
    icon: '🔧',
    items: [
      { path: '/staff', label: 'Quản lý người dùng', perm: 'users.manage', ready: true },
      { path: '/staff/roles', label: 'Vai trò, phân quyền', perm: 'users.manage', ready: true },
      { path: '/settings/history', label: 'Lịch sử thao tác', perm: 'audit.view', ready: true },
      { path: '/settings/book-lock', label: 'Khóa sổ', perm: 'org.manage', ready: true },
    ],
  },
  {
    label: 'Quản lý',
    icon: '⚙',
    items: [
      { path: '/approvals', label: 'Chờ duyệt', perm: 'approve.manager', mobile: true, ready: true },
      { path: '/agent', label: 'Trợ lý', perm: 'agent.use', ready: true },
      { path: '/opening', label: 'Chuyển từ KiotViet (đầu kỳ)', perm: 'org.manage', ready: true },
    ],
  },
];

export const ALL_ITEMS = MENU.flatMap((g) => g.items);
