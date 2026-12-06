/**
 * T10 Xưởng (W1, QT-06): dòng lệnh, phiếu xuất/trả phụ tùng theo lệnh, KTV bấm giờ, gói mẫu.
 * Đầu lệnh `repair_orders` ở `dms.ts` (T02). Kho và tiền chỉ ghi qua bộ ghi sổ.
 */
import { index, integer, jsonb, numeric, pgEnum, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { companies, created, money, ts, warehouses } from './core.js';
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
