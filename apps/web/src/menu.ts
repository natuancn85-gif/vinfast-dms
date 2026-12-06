/**
 * Menu theo 00 mục 4 (năm nhóm màn hình). Mỗi mục cần một quyền ở chi nhánh đang chọn.
 * `ready: false` = màn hình đang làm ở bản sau (W2–W6); vẫn hiện để người dùng biết chỗ.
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
  items: MenuItem[];
}

export const MENU: MenuGroup[] = [
  {
    label: 'Hằng ngày',
    items: [
      { path: '/dms', label: 'Việc DMS hôm nay (thả file)', perm: 'dms.import', ready: true },
      { path: '/my-work', label: 'Việc của tôi', perm: 'docs.view', mobile: true, ready: true },
    ],
  },
  {
    label: 'Bán hàng',
    items: [
      { path: '/sales/vehicles', label: 'Bán xe', perm: 'sales.manage', ready: true },
      { path: '/pos', label: 'Bán quầy', perm: 'sales.manage', ready: true },
      { path: '/cash', label: 'Thu ngân, ca', perm: 'cash.collect', mobile: true, ready: true },
      { path: '/shop-listings', label: 'Xe đăng web', perm: 'catalog.manage', ready: true },
      { path: '/online-leads', label: 'Khách để lại thông tin trên web', perm: 'sales.manage', mobile: true, ready: true },
    ],
  },
  {
    label: 'Kho',
    items: [
      { path: '/receiving', label: 'Nhận hàng', perm: 'stock.transfer', mobile: true, ready: true },
      { path: '/transfers', label: 'Chuyển kho', perm: 'stock.transfer', mobile: true, ready: true },
      { path: '/counts', label: 'Kiểm kê', perm: 'stock.count', mobile: true, ready: true },
      { path: '/stock', label: 'Tồn kho', perm: 'stock.view', ready: true },
      { path: '/purchasing', label: 'Đặt phụ tùng', perm: 'purchase.manage', ready: true },
      { path: '/catalog', label: 'Danh mục, bảng giá', perm: 'catalog.manage', ready: true },
    ],
  },
  {
    label: 'Xưởng',
    items: [
      { path: '/workshop', label: 'Lệnh sửa chữa', perm: 'workshop.ro.manage', ready: true },
      { path: '/workshop/tech', label: 'KTV: việc của tôi', perm: 'workshop.tech', mobile: true, ready: true },
      { path: '/workshop/parts', label: 'Phụ tùng cho xưởng', perm: 'workshop.parts.issue', mobile: true, ready: true },
      { path: '/warranty', label: 'Bảo hành', perm: 'workshop.ro.manage', ready: true },
    ],
  },
  {
    label: 'Kế toán',
    items: [
      { path: '/claims', label: 'Claim VinFast, GSM', perm: 'claims.manage', ready: true },
      { path: '/vf-ledger', label: 'Công nợ VinFast', perm: 'money.view', ready: true },
      { path: '/money', label: 'Sổ quỹ, công nợ khách', perm: 'money.view', ready: true },
    ],
  },
  {
    label: 'Quản lý',
    items: [
      { path: '/alerts', label: 'Bảng lệch', perm: 'alerts.view', ready: true },
      { path: '/approvals', label: 'Chờ duyệt', perm: 'approve.manager', mobile: true, ready: true },
      { path: '/morning', label: 'Báo sáng', perm: 'money.view', ready: true },
      { path: '/reports/daily', label: 'Báo cuối ngày', perm: 'money.view', ready: true },
      { path: '/agent', label: 'Trợ lý', perm: 'agent.use', ready: true },
      { path: '/opening', label: 'Chuyển từ KiotViet (đầu kỳ)', perm: 'org.manage', ready: true },
    ],
  },
];

export const ALL_ITEMS = MENU.flatMap((g) => g.items);
