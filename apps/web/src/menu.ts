/**
 * W26 — Menu dọc bên trái theo nhóm (anh dặn: 1 Tổng quan, 2 Bán hàng, 3 Kho, 4 Khách hàng, 5 Kế toán,
 * Bảo hành & sửa chữa, Claim VinFast). Mỗi mục cần một quyền ở chi nhánh đang chọn.
 */
import { BadgeCheck, Bike, Boxes, Briefcase, IdCard, LayoutDashboard, Search, Settings, ShoppingCart, Users, Wallet, Wrench, type LucideIcon } from 'lucide-react';

export interface MenuItem {
  path: string;
  label: string;
  perm: string | string[];
  /** Có màn hình điện thoại (nút to, quét liên tục). */
  mobile?: boolean;
  ready?: boolean;
}
export interface MenuGroup {
  label: string;
  /** W48: icon nét đều (Lucide), một bộ cho cả app — không dùng emoji (cẩm nang mục 6). */
  icon: LucideIcon;
  items: MenuItem[];
}

export const MENU: MenuGroup[] = [
  {
    label: 'Tổng quan',
    icon: LayoutDashboard,
    items: [
      { path: '/dashboard', label: 'Tổng quan bán hàng', perm: 'dashboard.view', ready: true },
      { path: '/dms', label: 'Việc DMS hôm nay (thả file)', perm: 'dms.view', ready: true },
      { path: '/my-work', label: 'Việc của tôi', perm: 'branch.member', mobile: true, ready: true },
      { path: '/alerts', label: 'Cảnh báo lệch', perm: 'alert.view', ready: true },
    ],
  },
  {
    // W43 (anh dặn): "Bán hàng" đổi thành "Bán xe".
    label: 'Bán xe',
    icon: Bike,
    items: [
      { path: '/sales/vehicles/new', label: 'Bán xe (xe, đồ)', perm: ['vehicle_sale.create', 'invoice.create'], ready: true },
      { path: '/invoices', label: 'Hóa đơn', perm: 'invoice.view', ready: true },
      { path: '/shop-listings', label: 'Xe đăng web', perm: 'shop.view', ready: true },
    ],
  },
  {
    // W46 (anh dặn): menu riêng Tìm xe: chọn loại xe, màu ra số xe đang có; lọc theo nhóm.
    label: 'Tìm xe',
    icon: Search,
    items: [
      { path: '/find-car', label: 'Tìm xe trong kho', perm: 'vehicle_sale.view', mobile: true, ready: true },
      // W46 (anh dặn): Tìm phụ tùng theo như Tìm xe.
      { path: '/find-part', label: 'Tìm phụ tùng', perm: ['product.view', 'stock.view'], mobile: true, ready: true },
    ],
  },
  {
    label: 'Sửa chữa, bảo hành',
    icon: Wrench,
    items: [
      // W32 (anh dặn): một danh sách gộp Sửa chữa + Bảo hành, có tìm, lọc; nút "+ Sửa chữa", "+ Bảo hành" mở khung lập lệnh.
      // W43 (anh dặn): bấm "Sửa chữa, bảo hành" là vào lập phiếu luôn (như Bán xe), góc trên chuyển Sửa chữa / Bảo hành.
      { path: '/workshop/new', label: 'Lập phiếu sửa chữa, bảo hành', perm: 'ro.create', ready: true },
      { path: '/workshop', label: 'Danh sách sửa chữa, bảo hành', perm: 'ro.view', ready: true },
    ],
  },
  {
    label: 'Kho',
    icon: Boxes,
    items: [
      // W28 (anh dặn): Hàng hóa, Thiết lập giá, Chuyển chi nhánh, Kiểm kho, Xuất dùng nội bộ, Xuất hủy. Thẻ kho, quét số khung giữ lại.
      { path: '/catalog', label: 'Hàng hóa', perm: 'product.view', ready: true },
      { path: '/pricing', label: 'Thiết lập giá', perm: 'pricebook.view', ready: true },
      { path: '/vf-programs', label: 'Chương trình VinFast', perm: 'claim.view', ready: true },
      { path: '/transfers', label: 'Chuyển chi nhánh', perm: 'transfer.view', mobile: true, ready: true },
      { path: '/counts', label: 'Kiểm kho', perm: 'count.view', mobile: true, ready: true },
      { path: '/stock-out/internal', label: 'Xuất dùng nội bộ', perm: 'issue.view', ready: true },
      { path: '/stock-out/scrap', label: 'Xuất hủy', perm: 'issue.view', ready: true },
      { path: '/stock', label: 'Thẻ kho, tìm số khung', perm: 'stock.view', ready: true },
    ],
  },
  {
    label: 'Mua hàng',
    icon: ShoppingCart,
    items: [
      // W48: anh dặn bấm Mua hàng mở thẳng Nhập hàng; thứ tự Nhập hàng, Đặt hàng, Nhà cung cấp.
      { path: '/receiving', label: 'Nhập hàng', perm: 'receipt.view', mobile: true, ready: true },
      { path: '/purchasing', label: 'Đặt phụ tùng', perm: 'purchase_order.view', ready: true },
      { path: '/suppliers', label: 'Nhà cung cấp', perm: 'supplier.view', ready: true },
    ],
  },
  {
    label: 'Khách hàng',
    icon: Users,
    items: [
      { path: '/customers', label: 'Khách hàng', perm: 'customer.view', ready: true },
      { path: '/online-leads', label: 'Khách để lại thông tin trên web', perm: 'lead.view', mobile: true, ready: true },
    ],
  },
  {
    label: 'Kế toán',
    icon: Wallet,
    items: [
      { path: '/cash', label: 'Thu ngân, ca', perm: 'shift.open', mobile: true, ready: true },
      { path: '/money', label: 'Sổ quỹ, công nợ khách', perm: 'cashbook.view', ready: true },
      { path: '/bank-accounts', label: 'Tài khoản ngân hàng', perm: ['report.bank', 'bank_account.update'], ready: true },
      { path: '/vf-ledger', label: 'Công nợ VinFast', perm: 'vf_ledger.view', ready: true },
      { path: '/installments', label: 'Công nợ trả góp', perm: 'finance.view', ready: true },
      { path: '/reports/daily', label: 'Báo cáo cuối ngày', perm: 'report.daily', ready: true },
      { path: '/morning', label: 'Báo sáng', perm: 'report.morning', ready: true },
    ],
  },
  {
    label: 'Claim VinFast',
    icon: BadgeCheck,
    items: [{ path: '/claims', label: 'Claim VinFast, GSM, hồ sơ', perm: 'claim.view', ready: true }],
  },
  {
    // W34 (anh dặn): nhóm Nhân viên theo KiotViet.
    label: 'Nhân viên',
    icon: IdCard,
    items: [
      { path: '/staff', label: 'Danh sách nhân viên', perm: 'user.view', ready: true },
      { path: '/commissions', label: 'Bảng hoa hồng', perm: 'commission.view', ready: true },
      { path: '/commissions/report', label: 'Doanh số, hoa hồng nhân viên', perm: 'report.commission', ready: true },
    ],
  },
  {
    // W41 (anh dặn): Cài đặt theo KiotViet "Thiết lập": người dùng, vai trò, lịch sử thao tác, khóa sổ.
    label: 'Cài đặt',
    icon: Settings,
    items: [
      { path: '/staff', label: 'Quản lý người dùng', perm: 'user.view', ready: true },
      { path: '/staff/roles', label: 'Vai trò, phân quyền', perm: 'user.view', ready: true },
      { path: '/settings/history', label: 'Lịch sử thao tác', perm: 'audit.view', ready: true },
      // W51 (anh dặn): thêm, sửa, ngừng chi nhánh trong app.
      { path: '/settings/branches', label: 'Chi nhánh', perm: 'branch.update', ready: true },
      { path: '/settings/book-lock', label: 'Khóa sổ', perm: 'book_lock.view', ready: true },
    ],
  },
  {
    label: 'Quản lý',
    icon: Briefcase,
    items: [
      { path: '/approvals', label: 'Chờ duyệt', perm: 'approve.manager', mobile: true, ready: true },
      { path: '/agent', label: 'Trợ lý', perm: 'agent.use', ready: true },
      { path: '/opening', label: 'Chuyển từ KiotViet (đầu kỳ)', perm: 'opening.manage', ready: true },
    ],
  },
];

export const ALL_ITEMS = MENU.flatMap((g) => g.items);
