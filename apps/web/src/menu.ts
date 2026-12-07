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
      { path: '/sales/vehicles/new', label: 'Bán xe', perm: 'sales.manage', ready: true },
      { path: '/sales/vehicles', label: 'Đơn bán xe', perm: 'sales.manage', ready: true },
      { path: '/pos', label: 'Bán lẻ phụ tùng, phụ kiện', perm: 'sales.manage', ready: true },
      { path: '/cash', label: 'Thu ngân, ca', perm: 'cash.collect', mobile: true, ready: true },
      { path: '/online-leads', label: 'Khách để lại thông tin trên web', perm: 'sales.manage', mobile: true, ready: true },
      { path: '/shop-listings', label: 'Xe đăng web', perm: 'catalog.manage', ready: true },
    ],
  },
  {
    label: 'Kho',
    icon: '▦',
    items: [
      { path: '/stock', label: 'Tồn kho, thẻ kho', perm: 'stock.view', ready: true },
      { path: '/receiving', label: 'Nhập hàng', perm: 'stock.transfer', mobile: true, ready: true },
      { path: '/transfers', label: 'Chuyển kho', perm: 'stock.transfer', mobile: true, ready: true },
      { path: '/counts', label: 'Kiểm kho', perm: 'stock.count', mobile: true, ready: true },
      { path: '/purchasing', label: 'Đặt phụ tùng', perm: 'purchase.manage', ready: true },
      { path: '/catalog', label: 'Hàng hóa, bảng giá', perm: 'catalog.manage', ready: true },
    ],
  },
  {
    label: 'Khách hàng',
    icon: '☺',
    items: [{ path: '/customers', label: 'Khách hàng', perm: 'sales.manage', ready: true }],
  },
  {
    label: 'Kế toán',
    icon: '₫',
    items: [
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
      { path: '/workshop/new', label: 'Tiếp nhận xe', perm: 'workshop.ro.manage', ready: true },
      { path: '/workshop', label: 'Lệnh sửa chữa', perm: 'workshop.ro.manage', ready: true },
      { path: '/warranty', label: 'Bảo hành', perm: 'workshop.ro.manage', ready: true },
      { path: '/workshop/tech', label: 'Thợ: việc của tôi', perm: 'workshop.tech', mobile: true, ready: true },
      { path: '/workshop/parts', label: 'Xuất phụ tùng cho xưởng', perm: 'workshop.parts.issue', mobile: true, ready: true },
    ],
  },
  {
    label: 'Claim VinFast',
    icon: '⇪',
    items: [{ path: '/claims', label: 'Claim VinFast, GSM, hồ sơ', perm: 'claims.manage', ready: true }],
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
