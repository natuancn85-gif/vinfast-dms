/**
 * W41 — Lịch sử thao tác (theo KiotViet "Thiết lập › Lịch sử thao tác"): mỗi dòng nhật ký có Tính năng (đối tượng bị tác động)
 * và Thao tác (loại việc). Suy ra từ `action` + `entity` (+ loại chứng từ) đã ghi trong audit_log, không lưu thêm cột.
 */

export const AUDIT_FEATURES = {
  system: 'Hệ thống (đăng nhập, đăng xuất)',
  users: 'Quản lý người dùng',
  roles: 'Vai trò, phân quyền',
  org: 'Chi nhánh, kho, khóa sổ',
  items: 'Danh mục hàng hóa',
  prices: 'Thiết lập giá',
  transfers: 'Chuyển hàng',
  counts: 'Kiểm kho',
  issues: 'Xuất dùng nội bộ, xuất hủy',
  receiving: 'Nhập hàng',
  purchasing: 'Đặt hàng nhập',
  suppliers: 'Nhà cung cấp',
  retail: 'Hóa đơn bán quầy, trả hàng',
  vehicle: 'Bán xe',
  customers: 'Khách hàng',
  cash: 'Sổ quỹ, phiếu thu chi',
  shifts: 'Ca thu ngân',
  workshop: 'Sửa chữa, bảo hành',
  vinfast: 'Claim, công nợ VinFast',
  commissions: 'Hoa hồng',
  approvals: 'Duyệt vượt ngưỡng',
  shop: 'Web bán hàng',
  opening: 'Chuyển từ KiotViet (đầu kỳ)',
  agent: 'Trợ lý',
  other: 'Khác',
} as const;
export type AuditFeature = keyof typeof AUDIT_FEATURES;

export const AUDIT_OPS = {
  create: 'Thêm mới',
  update: 'Cập nhật',
  cancel: 'Hủy',
  delete: 'Xóa',
  import: 'Import',
  export: 'Xuất file',
  approve: 'Duyệt',
  shift: 'Đổi ca',
  login: 'Đăng nhập',
  logout: 'Đăng xuất',
} as const;
export type AuditOp = keyof typeof AUDIT_OPS;

const ENTITY_FEATURE: Record<string, AuditFeature> = {
  users: 'users',
  roles: 'roles',
  branches: 'org',
  warehouses: 'org',
  companies: 'org',
  items: 'items',
  price_books: 'prices',
  price_bulk: 'prices',
  transfers: 'transfers',
  stock_counts: 'counts',
  stock_issues: 'issues',
  receipts: 'receiving',
  purchase_orders: 'purchasing',
  suppliers: 'suppliers',
  retail_sales: 'retail',
  vehicle_sales: 'vehicle',
  customers: 'customers',
  payments: 'cash',
  cash_categories: 'cash',
  bank_accounts: 'cash',
  cash_shifts: 'shifts',
  repair_orders: 'workshop',
  service_templates: 'workshop',
  warranty_policies: 'workshop',
  claim_batches: 'vinfast',
  claim_files: 'vinfast',
  claim_policies: 'vinfast',
  gsm_bookings: 'vinfast',
  wty_bookings: 'vinfast',
  vf_recons: 'vinfast',
  commission_tables: 'commissions',
  approval_requests: 'approvals',
  online_leads: 'shop',
  shop_listings: 'shop',
  opening_imports: 'opening',
  agent_commands: 'agent',
  audit_log: 'system',
};

/** Chứng từ (sổ lõi) → tính năng theo loại chứng từ (DOC_TYPES). */
const DOC_FEATURE: Record<string, AuditFeature> = {
  OB: 'opening',
  ADJ: 'counts',
  TRF: 'transfers',
  GRN: 'receiving',
  GRV: 'receiving',
  BL: 'retail',
  TH: 'retail',
  PT: 'cash',
  PC: 'cash',
  SK: 'cash',
  KC: 'shifts',
  GC: 'workshop',
  TX: 'vehicle',
  HX: 'vehicle',
  BX: 'vehicle',
  XL: 'workshop',
  TL: 'workshop',
  DV: 'workshop',
  XC: 'workshop',
  QB: 'workshop',
  CL: 'vinfast',
  GS: 'vinfast',
  BV: 'vinfast',
  TV: 'vinfast',
  XN: 'issues',
  XH: 'issues',
};

export function auditFeature(action: string, entity: string, docType?: string | null): AuditFeature {
  if (action === 'login' || action === 'logout' || action === 'password_change') return 'system';
  if (action === 'book_lock') return 'org';
  if (entity === 'documents') return (docType && DOC_FEATURE[docType]) || 'other';
  if (action.startsWith('role_')) return 'roles';
  if (action.startsWith('commission_')) return 'commissions';
  return ENTITY_FEATURE[entity] ?? 'other';
}

const OP_OF: Record<string, AuditOp> = {
  login: 'login',
  logout: 'logout',
  post: 'create',
  create: 'create',
  create_draft: 'create',
  staff_create: 'create',
  role_create: 'create',
  branch_create: 'create',
  commission_table_create: 'create',
  request: 'create',
  book: 'create',
  build: 'create',
  agent_ask: 'create',
  cancel: 'cancel',
  cancel_draft: 'cancel',
  opening_cancel: 'cancel',
  agent_reject: 'cancel',
  export: 'export',
  history_export: 'export',
  upload: 'import',
  paste: 'import',
  post_opening: 'import',
  approve: 'approve',
  approve_discount: 'approve',
  agent_submit: 'approve',
  wty_decision: 'approve',
  handover: 'shift',
  open_gap: 'shift',
};

export function auditOp(action: string, entity: string): AuditOp {
  if (entity === 'cash_shifts' && (action === 'close' || action === 'reopen' || action === 'start')) return 'shift';
  return OP_OF[action] ?? 'update';
}

/** Tên việc cụ thể (cột Chi tiết dùng làm câu mở đầu). */
export const AUDIT_ACTION_LABELS: Record<string, string> = {
  login: 'Đăng nhập vào hệ thống',
  logout: 'Đăng xuất',
  password_change: 'Đổi mật khẩu',
  post: 'Tạo chứng từ',
  cancel: 'Hủy',
  staff_create: 'Thêm người dùng',
  staff_roles: 'Thay đổi vai trò ở chi nhánh',
  staff_profile: 'Thay đổi thông tin người dùng',
  staff_lock: 'Ngừng hoạt động người dùng',
  staff_unlock: 'Mở lại người dùng',
  staff_password_reset: 'Đặt mật khẩu tạm',
  staff_scope: 'Thay đổi phạm vi dữ liệu, khung giờ truy cập',
  staff_sessions_revoke: 'Đăng xuất thiết bị',
  role_create: 'Thêm vai trò',
  role_update: 'Thay đổi quyền của vai trò',
  user_create: 'Tạo người dùng (lệnh máy chủ)',
  user_reset: 'Đặt lại người dùng (lệnh máy chủ)',
  book_lock: 'Khóa sổ',
  branch_create: 'Thêm chi nhánh',
  branch_update: 'Sửa chi nhánh',
  branch_deactivate: 'Ngừng hoạt động chi nhánh',
  branch_activate: 'Mở lại chi nhánh',
  history_export: 'Xuất file lịch sử thao tác',
  export: 'Xuất file',
  create: 'Thêm mới',
  update: 'Cập nhật',
};

const DAY_SHORT = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

/** W41: khung giờ truy cập dạng ngắn, gộp các ngày cùng giờ: "T2–T7 07:30–18:00, CN 08:00–12:00". Trống = Toàn thời gian. */
export function accessHoursText(hours: readonly { day: number; from: string; to: string }[] | null | undefined): string {
  if (!hours?.length) return 'Toàn thời gian';
  const groups = new Map<string, number[]>();
  for (const w of hours) groups.set(`${w.from}–${w.to}`, [...(groups.get(`${w.from}–${w.to}`) ?? []), w.day]);
  return [...groups.entries()]
    .map(([time, days]) => {
      const idx = [...new Set(days)].map((d) => DAY_ORDER.indexOf(d)).sort((a, b) => a - b);
      // Ngày liền nhau viết gọn T2–T7.
      const runs: number[][] = [];
      for (const i of idx) (runs.at(-1) && runs.at(-1)!.at(-1) === i - 1 ? runs.at(-1)!.push(i) : runs.push([i]));
      const label = runs.map((r) => (r.length >= 3 ? `${DAY_SHORT[DAY_ORDER[r[0]!]!]}–${DAY_SHORT[DAY_ORDER[r.at(-1)!]!]}` : r.map((i) => DAY_SHORT[DAY_ORDER[i]!]).join(', '))).join(', ');
      return `${label} ${time}`;
    })
    .join('; ');
}
