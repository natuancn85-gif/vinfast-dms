/**
 * T06 Đặt hàng: gợi ý đặt phụ tùng, file đặt một nút, theo dõi PO → POSO → DO → nhận. Không phải chứng từ sổ (không đổi kho, tiền).
 */
import { index, integer, numeric, pgEnum, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { branches, created, money, ts } from './core.js';
import { dmsImportBatches } from './dms.js';
import { users } from './ledger.js';

/** Quản lý đơn POSO trên DMS: mỗi dòng một mã của một PO. */
export const dmsPosoLines = pgTable(
  'dms_poso_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    branchId: uuid('branch_id').references(() => branches.id),
    dmsPoNo: text('dms_po_no').notNull(),
    dmsPosoNo: text('dms_poso_no'),
    lineKey: text('line_key').notNull(),
    dmsCreatedAt: ts('dms_created_at'),
    orderType: text('order_type'),
    category: text('category'),
    productCode: text('product_code').notNull(),
    productName: text('product_name'),
    qtyOrdered: integer('qty_ordered').notNull(),
    qtyConfirmed: integer('qty_confirmed'),
    wholesalePrice: money('wholesale_price'),
    desiredDate: ts('desired_date'),
    dmsStatus: text('dms_status'),
    lastBatchId: uuid('last_batch_id').references(() => dmsImportBatches.id),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex('dms_poso_lines_key_uq').on(t.dmsPoNo, t.lineKey), index('dms_poso_lines_branch_idx').on(t.branchId)],
);

export const purchaseStatus = pgEnum('purchase_status', ['draft', 'exported', 'matched', 'cancelled']);
export const purchaseType = pgEnum('purchase_type', ['reserve', 'urgent']);

/** Phiếu đặt phụ tùng trên PM → file Nhập dữ liệu Excel cho DMS → tự ghép Số đơn (PO) khi file POSO/DO về. */
export const purchaseOrders = pgTable(
  'purchase_orders',
  {
    id: uuid('id').primaryKey(),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branches.id),
    status: purchaseStatus('status').notNull().default('draft'),
    /** Dự trữ / Khẩn (Khẩn phải có Số LSC tham chiếu). */
    orderType: purchaseType('order_type').notNull(),
    dmsRoNo: text('dms_ro_no'),
    desiredDate: ts('desired_date'),
    dmsPoNo: text('dms_po_no'),
    note: text('note'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: created(),
    exportedAt: ts('exported_at'),
    matchedAt: ts('matched_at'),
  },
  (t) => [index('purchase_orders_branch_idx').on(t.branchId, t.status), uniqueIndex('purchase_orders_po_uq').on(t.dmsPoNo)],
);

export const purchaseOrderLines = pgTable(
  'purchase_order_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => purchaseOrders.id),
    productCode: text('product_code').notNull(),
    qty: integer('qty').notNull(),
    /** Số gợi ý lúc lập (Cần đặt bổ sung của DMS). */
    suggestedQty: integer('suggested_qty'),
    /** Số PM tự tính từ tồn thật (để so). */
    pmSuggestedQty: numeric('pm_suggested_qty', { precision: 18, scale: 3 }),
  },
  (t) => [index('purchase_order_lines_order_idx').on(t.orderId)],
);
