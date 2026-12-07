/**
 * Quyền và vai trò (T01). BẢN TẠM tự đặt theo 06 (ai làm việc gì) — đối chiếu lại khi có file T01.
 * Thêm quyền mới: thêm khóa vào PERMISSIONS; gán cho vai trò ở DEFAULT_ROLES (seed).
 */
export const PERMISSIONS = {
  'org.manage': 'Quản lý công ty, chi nhánh, kho',
  'users.manage': 'Quản lý người dùng, vai trò',
  'audit.view': 'Xem nhật ký thao tác',
  'alerts.view': 'Xem bảng lệch, cảnh báo',
  'alerts.resolve': 'Đóng cảnh báo',
  'dms.import': 'Thả file DMS',
  'docs.view': 'Xem chứng từ',
  'docs.cancel': 'Hủy chứng từ (tạo chứng từ đảo)',
  'stock.view': 'Xem tồn kho',
  'cost.view': 'Xem giá vốn',
  'money.view': 'Xem sổ tiền, công nợ',
  'workshop.ro.manage': 'Lập, sửa lệnh sửa chữa',
  'workshop.parts.issue': 'Xuất phụ tùng theo lệnh',
  'sales.manage': 'Bán xe, bán quầy',
  'cash.collect': 'Thu tiền, kết ca',
  'approve.manager': 'Duyệt của quản lý',
  'approve.owner': 'Duyệt của chủ đại lý (việc vượt ngưỡng quản lý)',
  'catalog.manage': 'Thêm, sửa danh mục hàng',
  'price.manage': 'Đặt giá bán',
  'stock.transfer': 'Chuyển kho, nhận hàng chuyển đến',
  'stock.count': 'Kiểm kê (đếm, quét)',
  'purchase.manage': 'Gợi ý đặt, tạo file đặt phụ tùng',
  'workshop.tech': 'KTV bấm bắt đầu / kết thúc công việc, chụp ảnh',
  'claims.manage': 'Làm claim VinFast: chính sách, đợt claim DC, hồ sơ, GSM',
  'agent.use': 'Trợ lý: gửi lệnh nội bộ (lệnh ghi phải có người khác duyệt)',
  'vf.ledger.manage': 'Sổ công nợ VinFast: ghi tiền về / trả, ghi nhận bảo hành duyệt, đối soát hằng tháng',
} as const;

export type Permission = keyof typeof PERMISSIONS;
export const ALL = '*' as const;

/** Vai trò mặc định theo người làm trong 06. */
export const DEFAULT_ROLES: { code: string; name: string; permissions: (Permission | typeof ALL)[] }[] = [
  { code: 'owner', name: 'Chủ đại lý', permissions: [ALL] },
  {
    code: 'manager',
    name: 'Quản lý cửa hàng',
    permissions: ['alerts.view', 'alerts.resolve', 'audit.view', 'docs.view', 'docs.cancel', 'stock.view', 'cost.view', 'money.view', 'approve.manager', 'cash.collect', 'sales.manage', 'dms.import', 'catalog.manage', 'price.manage', 'stock.transfer', 'stock.count', 'purchase.manage', 'claims.manage', 'vf.ledger.manage', 'agent.use'],
  },
  { code: 'dms_clerk', name: 'Người khai DMS', permissions: ['dms.import', 'alerts.view', 'docs.view'] },
  { code: 'warehouse', name: 'Thủ kho', permissions: ['stock.view', 'workshop.parts.issue', 'docs.view', 'alerts.view', 'catalog.manage', 'stock.transfer', 'stock.count', 'purchase.manage'] },
  { code: 'sales', name: 'Tư vấn bán hàng', permissions: ['sales.manage', 'stock.view', 'docs.view'] },
  { code: 'cashier', name: 'Thu ngân', permissions: ['cash.collect', 'sales.manage', 'docs.view'] },
  { code: 'service_advisor', name: 'Cố vấn dịch vụ', permissions: ['workshop.ro.manage', 'workshop.tech', 'stock.view', 'docs.view', 'alerts.view', 'purchase.manage'] },
  { code: 'technician', name: 'Kỹ thuật viên', permissions: ['docs.view', 'workshop.tech'] },
  { code: 'accountant', name: 'Kế toán', permissions: ['money.view', 'cost.view', 'docs.view', 'alerts.view', 'dms.import', 'claims.manage', 'vf.ledger.manage', 'agent.use'] },
];

export function hasPermission(granted: readonly string[], need: string): boolean {
  return granted.includes(ALL) || granted.includes(need);
}

/** W17: lệnh ghi của trợ lý → quyền cần có để DUYỆT (dùng chung cho màn "Việc của tôi" và lúc bấm duyệt). */
export const AGENT_APPROVE_PERMISSION: Record<string, Permission> = {
  'claims.batch.create': 'claims.manage',
  'gsm.book': 'claims.manage',
  'warranty.book': 'vf.ledger.manage',
};
