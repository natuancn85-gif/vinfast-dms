/**
 * T04 Kho: thẻ xe/pin theo serial, chuyển kho, kiểm kê; bản sao Kho Xe máy điện của DMS.
 * Tồn và giá trị vẫn chỉ ở `stock_ledger` (bộ ghi sổ). Bảng ở đây là phiếu và thông tin, không phải sổ.
 */
import { sql } from 'drizzle-orm';
import { boolean, index, jsonb, numeric, pgEnum, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { branches, companies, created, locations, ts, warehouses } from './core.js';
import { dmsImportBatches } from './dms.js';
import { documents, users } from './ledger.js';

export const serialKind = pgEnum('serial_kind', ['vehicle', 'battery']);

/** Thẻ xe (Số khung) / thẻ pin (serial): thông tin cố định, nơi đang ở lấy từ sổ kho. */
export const serialUnits = pgTable(
  'serial_units',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    kind: serialKind('kind').notNull(),
    /** Số khung (xe) hoặc serial pin. */
    serial: text('serial').notNull(),
    productCode: text('product_code').notNull(),
    model: text('model'),
    color: text('color'),
    /** Số máy (xe). */
    engineNo: text('engine_no'),
    /** Serial pin đi kèm xe (DMS). */
    batterySerials: text('battery_serials').array().notNull().default(sql`'{}'::text[]`),
    /** Mã đại lý đang giữ xe theo DMS (file Kho Xe máy điện gần nhất). */
    dmsDealerCode: text('dms_dealer_code'),
    dmsStatus: text('dms_status'),
    dmsSeenAt: ts('dms_seen_at'),
    createdAt: created(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex('serial_units_company_serial_uq').on(t.companyId, t.serial), index('serial_units_engine_idx').on(t.engineNo)],
);

/** Kho Xe máy điện trên DMS: xe đang thuộc Mã đại lý. Danh sách đầy đủ mỗi chi nhánh, thay khi file mới về. */
export const dmsWarehouseScooters = pgTable(
  'dms_warehouse_scooters',
  {
    vin: text('vin').primaryKey(),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branches.id),
    dmsDealerCode: text('dms_dealer_code'),
    engineNo: text('engine_no'),
    batterySerial: text('battery_serial'),
    productCode: text('product_code').notNull(),
    productName: text('product_name'),
    model: text('model'),
    color: text('color'),
    dmsStatus: text('dms_status'),
    dmsWarehouse: text('dms_warehouse'),
    stockInAt: ts('stock_in_at'),
    lastBatchId: uuid('last_batch_id').references(() => dmsImportBatches.id),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [index('dms_wh_scooters_branch_idx').on(t.branchId)],
);

export const transferStatus = pgEnum('transfer_status', ['in_transit', 'received', 'cancelled', 'draft']);

/**
 * Phiếu chuyển kho. Cùng chi nhánh: một chứng từ, xong ngay. Khác chi nhánh: chứng từ xuất (vào kho Đang chuyển của bên nhận),
 * rồi chứng từ nhận. `id` = Idempotency-Key.
 */
export const transfers = pgTable(
  'transfers',
  {
    id: uuid('id').primaryKey(),
    fromBranchId: uuid('from_branch_id')
      .notNull()
      .references(() => branches.id),
    toBranchId: uuid('to_branch_id')
      .notNull()
      .references(() => branches.id),
    fromWarehouseId: uuid('from_warehouse_id')
      .notNull()
      .references(() => warehouses.id),
    toWarehouseId: uuid('to_warehouse_id')
      .notNull()
      .references(() => warehouses.id),
    /** Kho Đang chuyển của bên nhận (chỉ khi khác chi nhánh). */
    transitWarehouseId: uuid('transit_warehouse_id').references(() => warehouses.id),
    status: transferStatus('status').notNull(),
    /** Xe/pin sang Mã đại lý khác: phải làm Điều chuyển trên DMS, VinFast duyệt. */
    needsDms: boolean('needs_dms').notNull().default(false),
    /** [{ itemKind, productCode, serial, qty, value }] — số và giá trị lúc xuất. */
    lines: jsonb('lines').notNull(),
    shipDocId: uuid('ship_doc_id').references(() => documents.id),
    receiveDocId: uuid('receive_doc_id').references(() => documents.id),
    /** Idempotency-Key của lệnh nhận. */
    receiveKey: uuid('receive_key').unique(),
    note: text('note'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: created(),
    /** W28: người nhận (tài khoản ở chi nhánh nhận) do bên giao chọn; chứng từ tải lên [{ ref, name }]. */
    receiverId: uuid('receiver_id').references(() => users.id),
    docs: jsonb('docs').notNull().default(sql`'[]'::jsonb`),
    receivedBy: uuid('received_by').references(() => users.id),
    receivedAt: ts('received_at'),
    /** W30: mã chuyển hàng như KiotViet (TRF000001); phiếu tạm (chưa xuất kho) giữ dòng ở `draft_lines`; ngày chuyển = lúc xuất kho. */
    code: text('code').default(sql`'TRF' || lpad(nextval('transfer_code_seq')::text, 6, '0')`),
    draftLines: jsonb('draft_lines'),
    shippedAt: ts('shipped_at'),
  },
  (t) => [index('transfers_to_status_idx').on(t.toBranchId, t.status), uniqueIndex('transfers_code_uq').on(t.code).where(sql`${t.code} is not null`)],
);

export const countKind = pgEnum('stock_count_kind', ['vehicle_scan', 'cycle']);
export const countStatus = pgEnum('stock_count_status', ['open', 'submitted', 'approved', 'rejected']);

/** Phiên kiểm kê: quét xe thứ Hai, hoặc đếm xoay vòng theo kệ. Lệch chờ quản lý duyệt → chứng từ Điều chỉnh kho. */
export const stockCounts = pgTable(
  'stock_counts',
  {
    id: uuid('id').primaryKey(),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branches.id),
    warehouseId: uuid('warehouse_id')
      .notNull()
      .references(() => warehouses.id),
    kind: countKind('kind').notNull(),
    status: countStatus('status').notNull().default('open'),
    /** Kệ đếm (đếm xoay vòng). Trống = cả kho. */
    locationIds: uuid('location_ids').array().notNull().default(sql`'{}'::uuid[]`),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: created(),
    submittedAt: ts('submitted_at'),
    decidedBy: uuid('decided_by').references(() => users.id),
    decidedAt: ts('decided_at'),
    decisionNote: text('decision_note'),
    adjDocId: uuid('adj_doc_id').references(() => documents.id),
  },
  (t) => [index('stock_counts_wh_idx').on(t.warehouseId, t.createdAt)],
);

export const stockCountLines = pgTable(
  'stock_count_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    countId: uuid('count_id')
      .notNull()
      .references(() => stockCounts.id),
    itemKind: text('item_kind').notNull(),
    productCode: text('product_code').notNull(),
    locationId: uuid('location_id').references(() => locations.id),
    serial: text('serial'),
    /** Số trên sổ lúc mở phiên. */
    expectedQty: numeric('expected_qty', { precision: 18, scale: 3 }).notNull(),
    /** Số đếm thật. Trống = chưa đếm. */
    countedQty: numeric('counted_qty', { precision: 18, scale: 3 }),
  },
  (t) => [index('stock_count_lines_count_idx').on(t.countId)],
);

/** W28: phiếu xuất dùng nội bộ / xuất hủy. Trừ kho theo giá vốn (chứng từ XN / XH), có lý do, chứng từ tải lên. */
export const stockIssueKind = pgEnum('stock_issue_kind', ['internal', 'scrap']);
export const stockIssues = pgTable(
  'stock_issues',
  {
    id: uuid('id').primaryKey(),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branches.id),
    warehouseId: uuid('warehouse_id')
      .notNull()
      .references(() => warehouses.id),
    kind: stockIssueKind('kind').notNull(),
    reason: text('reason').notNull(),
    /** [{ itemKind, productCode, name, serial, qty, value }] */
    lines: jsonb('lines').notNull(),
    docs: jsonb('docs').notNull().default(sql`'[]'::jsonb`),
    docId: uuid('doc_id').references(() => documents.id),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: created(),
    /** W45: hủy phiếu xuất = đảo chứng từ. */
    cancelledAt: ts('cancelled_at'),
    cancelledBy: uuid('cancelled_by').references(() => users.id),
    cancelReason: text('cancel_reason'),
  },
  (t) => [index('stock_issues_branch_idx').on(t.branchId, t.kind, t.createdAt)],
);
