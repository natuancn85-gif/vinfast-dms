/**
 * T01 phần 2: người dùng, vai trò, chứng từ, sổ kho, sổ tiền/công nợ.
 * Chỉ bộ ghi sổ (apps/api modules/ledger) được ghi `documents`, `stock_ledger`, `money_ledger`.
 */
import { sql } from 'drizzle-orm';
import { type AnyPgColumn, boolean, check, index, integer, jsonb, numeric, pgEnum, pgTable, primaryKey, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { branches, created, locations, money, ts, warehouses } from './core.js';

// ================================================================ Người dùng, vai trò

export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  username: text('username').notNull().unique(),
  fullName: text('full_name').notNull(),
  /** scrypt: `scrypt$N$r$p$salt$hash` (base64). */
  passwordHash: text('password_hash').notNull(),
  mustChangePassword: boolean('must_change_password').notNull().default(true),
  active: boolean('active').notNull().default(true),
  /** W41 (cờ dữ liệu như KiotViet): xem, sửa giao dịch và báo cáo của nhân viên khác. Tắt = chỉ thấy chứng từ mình tạo. */
  viewOthersTrans: boolean('view_others_trans').notNull().default(true),
  /** W41: xem khách hàng nhân viên khác phụ trách. Tắt = chỉ thấy khách mình phụ trách hoặc chưa ai phụ trách. */
  viewOthersCustomers: boolean('view_others_customers').notNull().default(true),
  /** W41: khung giờ được đăng nhập, giờ VN: [{ day: 0..6 (0 = Chủ nhật), from: 'HH:MM', to: 'HH:MM' }]. Trống = toàn thời gian. */
  accessHours: jsonb('access_hours').$type<{ day: number; from: string; to: string }[]>(),
  /** W51 (tiêu chí 1.5): xác thực 2 bước bằng mã 6 số (TOTP, app Authenticator). Khóa bí mật đã mã hóa AES-GCM bằng khóa suy từ AUTH_SECRET. */
  totpSecret: text('totp_secret'),
  totpEnabledAt: ts('totp_enabled_at'),
  /** Bước thời gian (30 giây) của mã đã dùng gần nhất: không dùng lại một mã hai lần. */
  totpLastStep: integer('totp_last_step'),
  createdAt: created(),
});

/** W41: phiên đăng nhập (thiết bị). Đăng xuất / thu hồi = điền revoked_at: token của phiên đó hết hiệu lực ngay. */
export const userSessions = pgTable(
  'user_sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    ip: text('ip'),
    userAgent: text('user_agent'),
    createdAt: created(),
    lastSeenAt: ts('last_seen_at').notNull().defaultNow(),
    revokedAt: ts('revoked_at'),
    revokedBy: text('revoked_by'),
    /** W51 (tiêu chí 1.4): băm SHA-256 của mã làm mới (refresh token, nằm trong cookie HttpOnly). Đổi mới mỗi lần dùng. */
    refreshHash: text('refresh_hash'),
    /** W51: phiên mở bằng PIN trên thiết bị đã ghi nhớ. */
    // W51 vòng 7 (3.14): khóa ngoại tới máy ghi nhớ.
    deviceId: uuid('device_id').references(() => trustedDevices.id),
  },
  (t) => [index('user_sessions_user_idx').on(t.userId, t.createdAt), uniqueIndex('user_sessions_refresh_uq').on(t.refreshHash)],
);

/**
 * W51 (tiêu chí 1.2, 1.3): thiết bị đã ghi nhớ + PIN 4–6 số. Lần đầu đăng nhập bằng mật khẩu đầy đủ (và mã 2 bước nếu có),
 * rồi đặt PIN cho máy này. Sai PIN 5 lần → thiết bị bị bỏ ghi nhớ, phải đăng nhập lại bằng mật khẩu.
 * Đổi / đặt lại mật khẩu, khóa tài khoản, đăng xuất mọi thiết bị → thiết bị hết hiệu lực.
 */
export const trustedDevices = pgTable(
  'trusted_devices',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    /** SHA-256 của khóa thiết bị (chuỗi ngẫu nhiên lưu trên máy). */
    secretHash: text('secret_hash').notNull(),
    /** scrypt của PIN. */
    pinHash: text('pin_hash').notNull(),
    /** Dấu mật khẩu lúc ghi nhớ: đổi mật khẩu → thiết bị hết hiệu lực. */
    passwordStamp: text('password_stamp').notNull(),
    failedPins: integer('failed_pins').notNull().default(0),
    userAgent: text('user_agent'),
    createdAt: created(),
    lastUsedAt: ts('last_used_at'),
    revokedAt: ts('revoked_at'),
    revokedBy: text('revoked_by'),
  },
  (t) => [index('trusted_devices_user_idx').on(t.userId), check('trusted_devices_failed_ck', sql`${t.failedPins} >= 0`)],
);

export const roles = pgTable('roles', {
  id: uuid('id').primaryKey().defaultRandom(),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  /** W41: mô tả vai trò (hiện ở danh sách vai trò). */
  description: text('description'),
  /** Khóa quyền (`@vin/shared` PERMISSIONS) hoặc '*'. */
  permissions: text('permissions').array().notNull().default(sql`'{}'::text[]`),
  createdAt: created(),
});

/** Một người có thể có nhiều vai trò ở nhiều chi nhánh. */
export const userBranchRoles = pgTable(
  'user_branch_roles',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branches.id),
    roleId: uuid('role_id')
      .notNull()
      .references(() => roles.id),
    /** W43 (anh dặn): quyền tick riêng cho người này ở chi nhánh này, cộng thêm vào quyền của vai trò. */
    extraPermissions: text('extra_permissions').array().notNull().default(sql`'{}'::text[]`),
  },
  (t) => [primaryKey({ columns: [t.userId, t.branchId, t.roleId] })],
);

/** W43: quyền thực của một người ở một chi nhánh = quyền vai trò + quyền tick riêng. Dùng khi join user_branch_roles với roles. */
export const branchPermissions = sql<string[]>`(${roles.permissions} || ${userBranchRoles.extraPermissions})`;

// ================================================================ Chứng từ

export const docStatus = pgEnum('doc_status', ['posted', 'cancelled']);

/** Đếm số chứng từ theo chi nhánh × loại × tháng. */
export const docCounters = pgTable(
  'doc_counters',
  {
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branches.id),
    docType: text('doc_type').notNull(),
    period: text('period').notNull(), // YYMM
    lastNo: integer('last_no').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.branchId, t.docType, t.period] })],
);

/**
 * Chứng từ. `id` = Idempotency-Key của lệnh tạo (bấm hai lần không tạo hai chứng từ).
 * Không xóa. Hủy = chứng từ đảo (`reverses_id`) ghi TẠI thời điểm hủy; chứng từ gốc chuyển `cancelled`.
 */
export const documents = pgTable(
  'documents',
  {
    id: uuid('id').primaryKey(),
    docType: text('doc_type').notNull(),
    docNo: text('doc_no').notNull().unique(),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branches.id),
    status: docStatus('status').notNull().default('posted'),
    txnTime: ts('txn_time').notNull(),
    createdBy: uuid('created_by').references(() => users.id),
    /** Lý do (bắt buộc với chứng từ đảo). */
    reason: text('reason'),
    reversesId: uuid('reverses_id').references((): AnyPgColumn => documents.id),
    payload: jsonb('payload'),
    createdAt: created(),
  },
  (t) => [
    uniqueIndex('documents_reverses_uq').on(t.reversesId),
    index('documents_branch_type_idx').on(t.branchId, t.docType, t.txnTime),
    check('documents_reversal_reason_ck', sql`${t.reversesId} is null or ${t.reason} is not null`),
  ],
);

// ================================================================ Sổ kho

export const stockItemKind = pgEnum('stock_item_kind', ['vehicle', 'battery', 'part', 'accessory', 'external']);

/**
 * Sổ kho: mỗi dòng một biến động. Tồn = tổng `qty`. Xe/pin ghi theo `serial` (số khung / serial pin), qty ±1.
 * Không CHECK tồn ≥ 0 ở đây; chặn âm kho là việc của nghiệp vụ trước khi ghi.
 */
export const stockLedger = pgTable(
  'stock_ledger',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    docId: uuid('doc_id')
      .notNull()
      .references(() => documents.id),
    lineNo: integer('line_no').notNull(),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branches.id),
    warehouseId: uuid('warehouse_id')
      .notNull()
      .references(() => warehouses.id),
    locationId: uuid('location_id').references(() => locations.id),
    itemKind: stockItemKind('item_kind').notNull(),
    /** Mã sản phẩm DMS. */
    productCode: text('product_code').notNull(),
    /** Số khung (xe) hoặc serial (pin). */
    serial: text('serial'),
    qty: numeric('qty', { precision: 18, scale: 3 }).notNull(),
    /** Giá trị (đồng), cùng dấu với qty. */
    value: money('value').notNull(),
    txnTime: ts('txn_time').notNull(),
  },
  (t) => [
    uniqueIndex('stock_ledger_doc_line_uq').on(t.docId, t.lineNo),
    index('stock_ledger_item_idx').on(t.branchId, t.productCode, t.txnTime),
    index('stock_ledger_serial_idx').on(t.serial),
  ],
);

// ================================================================ Sổ tiền và công nợ (một sổ chung — 00 điểm 16)

export const moneyLedger = pgTable(
  'money_ledger',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    docId: uuid('doc_id')
      .notNull()
      .references(() => documents.id),
    lineNo: integer('line_no').notNull(),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branches.id),
    /** `@vin/shared` MONEY_ACCOUNTS. */
    account: text('account').notNull(),
    /** Đối tượng công nợ: customer:<id>, vinfast, staff:<id>... */
    partner: text('partner'),
    /** Dương = Nợ, âm = Có. Tổng mỗi chứng từ = 0. */
    amount: money('amount').notNull(),
    /** Mã DMS của khoản (WC, WCS, DC, DO...) để đối soát. */
    dmsRef: text('dms_ref'),
    memo: text('memo'),
    txnTime: ts('txn_time').notNull(),
  },
  (t) => [
    uniqueIndex('money_ledger_doc_line_uq').on(t.docId, t.lineNo),
    index('money_ledger_account_idx').on(t.branchId, t.account, t.txnTime),
    index('money_ledger_partner_idx').on(t.partner, t.account),
  ],
);
