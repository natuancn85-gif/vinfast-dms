/**
 * Lõi dữ liệu — bản đầu: phần nền T01 (công ty → chi nhánh → kho → vị trí, nhật ký, cảnh báo) và Cổng DMS T02 (nhận file, bản sao DMS).
 *
 * Luật (00 mục 5):
 * - Tên bảng, cột tiếng Anh snake_case. Cột giữ mã DMS có tiền tố `dms_`, riêng số khung là `vin`.
 * - Tiền: numeric(18,0) đồng; code dùng decimal.js (đọc/ghi dạng chuỗi).
 * - Trạng thái DMS lưu nguyên chữ ở `dms_status` (text, không enum). Trạng thái cửa hàng là enum.
 * - Ngày giờ: timestamptz.
 * - Không xóa chứng từ; hủy = chứng từ đảo. Lệnh tạo chứng từ có `idempotency_key`.
 * Khi có `01-mo-hinh-du-lieu.md`: đối chiếu lại tên bảng, cột.
 */
import { sql } from 'drizzle-orm';
import { bigint, boolean, date, index, jsonb, numeric, pgEnum, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

export const money = (name: string) => numeric(name, { precision: 18, scale: 0 });
export const ts = (name: string) => timestamp(name, { withTimezone: true });
export const created = () => ts('created_at').notNull().defaultNow();


// ================================================================ T01: tổ chức

/** Pháp nhân (MST). 00 mục 3 điểm 10: Công ty → Chi nhánh → Kho → Vị trí, làm ngay từ T01. */
export const companies = pgTable('companies', {
  id: uuid('id').primaryKey().defaultRandom(),
  taxCode: text('tax_code').notNull().unique(),
  name: text('name').notNull(),
  address: text('address'),
  /** W41: khóa sổ đến hết ngày này (giờ VN): không tạo, không hủy chứng từ của ngày đã khóa, kể cả chủ đại lý. Trống = chưa khóa. */
  booksLockedUntil: date('books_locked_until', { mode: 'string' }),
  createdAt: created(),
});

/** Chi nhánh = một Mã đại lý DMS (N64703 Hòa Bình, N64702 Kim Bôi). */
export const branches = pgTable('branches', {
  id: uuid('id').primaryKey().defaultRandom(),
  companyId: uuid('company_id')
    .notNull()
    .references(() => companies.id),
  dmsDealerCode: text('dms_dealer_code').notNull().unique(),
  name: text('name').notNull(),
  hasWorkshop: boolean('has_workshop').notNull().default(false),
  /** Ngày bắt đầu bật cảnh báo "chỉ có trên DMS" (sau khi dọn lệnh treo cũ). Trống = chưa bật. */
  dmsAlertsFrom: ts('dms_alerts_from'),
  /** W40: tiền mặt cuối ca nộp kế toán vào 'cash' (quỹ tiền mặt) hay 'bank' (nộp ngân hàng). */
  cashHandoverMethod: text('cash_handover_method').notNull().default('cash'),
  /** W51 (anh dặn: tạo / ngừng chi nhánh trong app): false = ngừng hoạt động, không ai chọn được để làm việc; dữ liệu cũ giữ nguyên. */
  active: boolean('active').notNull().default(true),
  createdAt: created(),
});

export const warehouseKind = pgEnum('warehouse_kind', ['main', 'showroom', 'scrap', 'in_transit', 'consignment', 'gift']);

/**
 * Kho của chi nhánh. W26 (anh dặn: mỗi chi nhánh 3 kho rõ mục đích): main = Kho phụ tùng (phụ tùng, phụ kiện, pin, hàng ngoài),
 * showroom = Kho xe, gift = Kho quà tặng. Kho phụ: xác (phụ tùng cũ bảo hành), đi đường, ký gửi (pin MAX).
 */
export const warehouses = pgTable(
  'warehouses',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branches.id),
    kind: warehouseKind('kind').notNull(),
    name: text('name').notNull(),
    /** Kho, Vị trí lưu trữ trên DMS (Quy chuẩn QC-03: dùng tên giống DMS). */
    dmsWarehouseName: text('dms_warehouse_name'),
    createdAt: created(),
  },
  // W35 (anh dặn): mọi chi nhánh có cùng danh sách kho; tên kho là khóa chung giữa các chi nhánh.
  (t) => [uniqueIndex('warehouses_branch_kind_name_uq').on(t.branchId, t.kind, t.name), uniqueIndex('warehouses_branch_name_uq').on(t.branchId, t.name)],
);

/** Vị trí: kệ, ngăn. */
export const locations = pgTable(
  'locations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    warehouseId: uuid('warehouse_id')
      .notNull()
      .references(() => warehouses.id),
    code: text('code').notNull(),
    name: text('name'),
    active: boolean('active').notNull().default(true),
  },
  (t) => [uniqueIndex('locations_wh_code_uq').on(t.warehouseId, t.code)],
);

// ================================================================ T01: nhật ký, cảnh báo

/** Mọi thay đổi: ai, lúc nào, trước, sau (00 mục 5). */
export const auditLog = pgTable(
  'audit_log',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    at: ts('at').notNull().defaultNow(),
    actor: text('actor').notNull(),
    action: text('action').notNull(),
    entity: text('entity').notNull(),
    entityId: text('entity_id'),
    before: jsonb('before'),
    after: jsonb('after'),
    /** W41: người làm (id), chi nhánh đang làm việc, địa chỉ IP, trình duyệt lúc thao tác. Dòng cũ để trống. */
    userId: uuid('user_id'),
    branchId: uuid('branch_id'),
    ip: text('ip'),
    userAgent: text('user_agent'),
    /**
     * W51 vòng 7 (tiêu chí 1.30): chuỗi băm chống sửa lén. Trigger CSDL tự điền khi ghi: số thứ tự, băm dòng trước,
     * băm dòng này = sha256(băm trước + nội dung). Sửa tay một dòng (kể cả tắt trigger) thì lệnh kiểm chuỗi phát hiện.
     */
    seq: bigint('seq', { mode: 'number' }),
    prevHash: text('prev_hash'),
    hash: text('hash'),
  },
  (t) => [index('audit_log_entity_idx').on(t.entity, t.entityId, t.at), index('audit_log_at_idx').on(t.at), uniqueIndex('audit_log_seq_uq').on(t.seq)],
);

/** Trung tâm cảnh báo (Bảng lệch). Mã theo `04-danh-muc-canh-bao.md`. Một cảnh báo mở cho mỗi (mã, đối tượng). */
export const alerts = pgTable(
  'alerts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    code: text('code').notNull(),
    branchId: uuid('branch_id').references(() => branches.id),
    refId: text('ref_id'),
    dmsRef: text('dms_ref'),
    message: text('message').notNull(),
    openedAt: created(),
    resolvedAt: ts('resolved_at'),
    resolvedBy: text('resolved_by'),
    /** T14: người được giao xử lý (users.id; không khóa ngoại để tránh vòng import). */
    assignedTo: uuid('assigned_to'),
    /** T14: tạm ẩn khỏi Bảng lệch tới lúc này (có lý do trong ghi chú). */
    snoozedUntil: ts('snoozed_until'),
  },
  (t) => [
    // W10b: theo chi nhánh; cột trống tính như chuỗi rỗng (NULL không chặn trùng trong chỉ mục duy nhất).
    uniqueIndex('alerts_open_key_uq')
      .on(sql`coalesce(${t.branchId}, '00000000-0000-0000-0000-000000000000'::uuid)`, t.code, sql`coalesce(${t.refId}, '')`, sql`coalesce(${t.dmsRef}, '')`)
      .where(sql`${t.resolvedAt} is null`),
  ],
);

