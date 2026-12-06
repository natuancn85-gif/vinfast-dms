/**
 * T10 Xưởng (W1, QT-06): dòng lệnh, phiếu xuất/trả phụ tùng theo lệnh, KTV bấm giờ, gói mẫu.
 * Đầu lệnh `repair_orders` ở `dms.ts` (T02). Kho và tiền chỉ ghi qua bộ ghi sổ.
 */
import { index, integer, jsonb, numeric, pgEnum, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { branches, companies, created, money, ts, warehouses } from './core.js';
import { repairOrders } from './dms.js';
import { documents, users } from './ledger.js';

export const roLineType = pgEnum('ro_line_type', ['labor', 'part']);
/** Phân loại TT: khách trả, bảo hành (VinFast trả), nội bộ (đại lý chịu). */
export const roPayType = pgEnum('ro_pay_type', ['customer', 'warranty', 'internal']);

export const repairOrderLines = pgTable(
  'repair_order_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    roId: uuid('ro_id')
      .notNull()
      .references(() => repairOrders.id),
    lineNo: integer('line_no').notNull(),
    lineType: roLineType('line_type').notNull(),
    productCode: text('product_code').notNull(),
    name: text('name').notNull(),
    payType: roPayType('pay_type').notNull(),
    qty: numeric('qty', { precision: 18, scale: 3 }).notNull(),
    unitPrice: money('unit_price').notNull(),
    discount: money('discount').notNull(),
    /** Thành tiền (gồm thuế) = đơn giá × số lượng − giảm. Dòng bảo hành/nội bộ khách không trả. */
    amount: money('amount').notNull(),
    vatRate: integer('vat_rate').notNull(),
    qtyIssued: numeric('qty_issued', { precision: 18, scale: 3 }).notNull().default('0'),
    qtyReturned: numeric('qty_returned', { precision: 18, scale: 3 }).notNull().default('0'),
    /** Giá vốn đang nằm ở lệnh (xuất − trả). */
    cost: money('cost').notNull().default('0'),
    /** Thêm khi xuất khác mã / vượt số lượng có quản lý duyệt. */
    approvedBy: uuid('approved_by').references(() => users.id),
    /** T11: quản lý duyệt dòng bảo hành ngoài điều kiện (xe hết hạn / chưa rõ hạn, hạng mục không bảo hành). */
    wtyApprovedBy: uuid('wty_approved_by').references(() => users.id),
    wtyApprovalReason: text('wty_approval_reason'),
  },
  (t) => [uniqueIndex('repair_order_lines_no_uq').on(t.roId, t.lineNo)],
);

/** Phiếu xuất / trả phụ tùng theo lệnh (id = id chứng từ XL / TL). */
export const roPartMoves = pgTable(
  'ro_part_moves',
  {
    id: uuid('id').primaryKey(),
    roId: uuid('ro_id')
      .notNull()
      .references(() => repairOrders.id),
    kind: text('kind').notNull(),
    warehouseId: uuid('warehouse_id')
      .notNull()
      .references(() => warehouses.id),
    docId: uuid('doc_id')
      .notNull()
      .references(() => documents.id),
    lines: jsonb('lines').notNull(),
    approvedBy: uuid('approved_by').references(() => users.id),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: created(),
  },
  (t) => [index('ro_part_moves_ro_idx').on(t.roId)],
);

/** KTV bấm bắt đầu / kết thúc trên điện thoại, kèm ảnh. */
export const roTechLogs = pgTable(
  'ro_tech_logs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    roId: uuid('ro_id')
      .notNull()
      .references(() => repairOrders.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    action: text('action').notNull(),
    photos: text('photos').array().notNull(),
    at: ts('at').notNull(),
  },
  (t) => [index('ro_tech_logs_ro_idx').on(t.roId)],
);

/** Gói mẫu (bảo dưỡng định kỳ…): các dòng thêm sẵn vào lệnh. */
export const serviceTemplates = pgTable(
  'service_templates',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    code: text('code').notNull(),
    name: text('name').notNull(),
    lines: jsonb('lines').notNull(),
    createdAt: created(),
  },
  (t) => [uniqueIndex('service_templates_code_uq').on(t.companyId, t.code)],
);

// ================================================================ T11 bảo hành

/** Hạn bảo hành theo mẫu xe (BẢN TẠM tới khi DMS có file hạn bảo hành theo số khung). Tính từ ngày giao xe. */
export const warrantyPolicies = pgTable(
  'warranty_policies',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    modelPrefix: text('model_prefix').notNull(),
    months: integer('months').notNull(),
    maxKm: integer('max_km'),
    createdAt: created(),
  },
  (t) => [uniqueIndex('warranty_policies_prefix_uq').on(t.companyId, t.modelPrefix)],
);

/** Phụ tùng bảo hành: serial mới, serial cũ (vào kho xác), mã hư hỏng, ảnh. Mỗi dòng một chiếc. */
export const wtyParts = pgTable(
  'wty_parts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    roId: uuid('ro_id')
      .notNull()
      .references(() => repairOrders.id),
    roLineId: uuid('ro_line_id')
      .notNull()
      .references(() => repairOrderLines.id),
    productCode: text('product_code').notNull(),
    newSerial: text('new_serial'),
    oldSerial: text('old_serial').notNull(),
    faultCode: text('fault_code').notNull(),
    photos: text('photos').array().notNull(),
    scrapWarehouseId: uuid('scrap_warehouse_id')
      .notNull()
      .references(() => warehouses.id),
    scrapDocId: uuid('scrap_doc_id')
      .notNull()
      .references(() => documents.id),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: created(),
  },
  (t) => [index('wty_parts_ro_idx').on(t.roId), uniqueIndex('wty_parts_old_serial_uq').on(t.productCode, t.oldSerial)],
);

export const wtyBearer = pgEnum('wty_bearer', ['customer', 'dealer']);

/** Quản lý quyết định khi ĐXBH bị từ chối / duyệt thiếu: khách trả hay đại lý chịu (chứng từ QB). */
export const wtyDecisions = pgTable(
  'wty_decisions',
  {
    id: uuid('id').primaryKey(),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branches.id),
    roId: uuid('ro_id')
      .notNull()
      .references(() => repairOrders.id),
    dmsWcNo: text('dms_wc_no').notNull(),
    bearer: wtyBearer('bearer').notNull(),
    amount: money('amount').notNull(),
    cost: money('cost').notNull(),
    note: text('note'),
    docId: uuid('doc_id').references(() => documents.id),
    decidedBy: uuid('decided_by').references(() => users.id),
    createdAt: created(),
  },
  (t) => [index('wty_decisions_ro_idx').on(t.roId)],
);
