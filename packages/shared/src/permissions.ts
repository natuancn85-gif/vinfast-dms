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
  { code: 'accountant', name: 'Kế toán', permissions: ['money.view', 'stock.view', 'cost.view', 'docs.view', 'alerts.view', 'dms.import', 'claims.manage', 'vf.ledger.manage', 'agent.use'] },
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

// ================================================================ W33: phân quyền nhân viên (màn tick bật / tắt)

/** Nhóm quyền để hiện trên màn tick (thứ tự như menu). */
export const PERMISSION_GROUPS: { title: string; perms: Permission[] }[] = [
  { title: 'Bán hàng', perms: ['sales.manage', 'price.manage'] },
  { title: 'Kho', perms: ['stock.view', 'cost.view', 'catalog.manage', 'stock.transfer', 'stock.count', 'purchase.manage'] },
  { title: 'Sửa chữa, bảo hành', perms: ['workshop.ro.manage', 'workshop.parts.issue', 'workshop.tech'] },
  { title: 'Tiền, kế toán', perms: ['cash.collect', 'money.view', 'vf.ledger.manage', 'claims.manage'] },
  { title: 'Chứng từ, cảnh báo, DMS', perms: ['docs.view', 'docs.cancel', 'alerts.view', 'alerts.resolve', 'dms.import'] },
  { title: 'Duyệt', perms: ['approve.manager', 'approve.owner'] },
  { title: 'Hệ thống', perms: ['users.manage', 'audit.view', 'org.manage', 'agent.use'] },
];

/**
 * Quyền đi kèm: bật quyền bên trái phải có đủ các quyền bên phải (đủ điều kiện mới mở).
 * Ví dụ đặt giá bán phải xem được giá vốn; hủy chứng từ phải là người duyệt của quản lý.
 */
export const PERMISSION_REQUIRES: Partial<Record<Permission, Permission[]>> = {
  'docs.cancel': ['docs.view', 'approve.manager'],
  'alerts.resolve': ['alerts.view'],
  'cost.view': ['stock.view'],
  'catalog.manage': ['stock.view'],
  'price.manage': ['catalog.manage', 'cost.view'],
  'stock.transfer': ['stock.view', 'docs.view'],
  'stock.count': ['stock.view'],
  'purchase.manage': ['stock.view'],
  'workshop.parts.issue': ['stock.view', 'docs.view'],
  'workshop.ro.manage': ['docs.view'],
  'workshop.tech': ['docs.view'],
  'sales.manage': ['docs.view'],
  'cash.collect': ['docs.view'],
  'money.view': ['docs.view'],
  'vf.ledger.manage': ['money.view'],
  'claims.manage': ['docs.view'],
  'approve.manager': ['alerts.view', 'docs.view'],
  'approve.owner': ['approve.manager'],
  'users.manage': ['audit.view'],
  'dms.import': ['alerts.view'],
  'agent.use': ['docs.view'],
};

/** Chỉ chủ đại lý (toàn quyền) mới cấp được: quản lý người dùng, công ty / chi nhánh, duyệt của chủ. */
export const OWNER_ONLY_PERMISSIONS: readonly Permission[] = ['users.manage', 'org.manage', 'approve.owner'];

export const isPermission = (p: string): p is Permission => Object.hasOwn(PERMISSIONS, p);

/** Quyền thiếu điều kiện: [quyền, các quyền đi kèm còn thiếu]. */
export function missingRequires(perms: readonly string[]): { perm: Permission; needs: Permission[] }[] {
  if (perms.includes(ALL)) return [];
  const have = new Set(perms);
  const out: { perm: Permission; needs: Permission[] }[] = [];
  for (const p of perms) {
    if (!isPermission(p)) continue;
    const needs = (PERMISSION_REQUIRES[p] ?? []).filter((n) => !have.has(n));
    if (needs.length) out.push({ perm: p, needs });
  }
  return out;
}

/** Bật một quyền kèm đủ quyền đi kèm (lồng nhau). */
export function withRequires(perms: readonly string[]): Permission[] {
  const out = new Set<Permission>();
  const add = (p: Permission) => {
    if (out.has(p)) return;
    out.add(p);
    for (const n of PERMISSION_REQUIRES[p] ?? []) add(n);
  };
  for (const p of perms) if (isPermission(p)) add(p);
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
 * quyền chỉ chủ đại lý cấp, và toàn quyền ('*') chỉ chủ đại lý. Trả các quyền vượt (rỗng = được).
 */
export function beyondActor(actor: readonly string[], target: readonly string[]): string[] {
  if (actor.includes(ALL)) return [];
  return target.filter((p) => p === ALL || !actor.includes(p) || (OWNER_ONLY_PERMISSIONS as readonly string[]).includes(p));
}

export const permLabel = (p: string) => (p === ALL ? 'Toàn quyền (chủ đại lý)' : isPermission(p) ? PERMISSIONS[p] : p);
