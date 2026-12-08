/**
 * T05 Nhận hàng: xe theo số khung, phụ tùng/pin/phụ kiện theo đơn giao hàng (DO), hàng ngoài theo phiếu thường.
 * Phiếu nhập = chứng từ GRN (bộ ghi sổ): kho + Phải trả VinFast (hoặc nhà cung cấp). `receipts.id` = id chứng từ = Idempotency-Key.
 */
import { sql } from 'drizzle-orm';
import { boolean, index, numeric, pgEnum, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { branches, created, money, ts, warehouses } from './core.js';
import { documents, users } from './ledger.js';

export const receiptKind = pgEnum('receipt_kind', ['do_vehicle', 'do_parts', 'manual']);

export const receipts = pgTable(
  'receipts',
  {
    id: uuid('id').primaryKey(),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branches.id),
    warehouseId: uuid('warehouse_id')
      .notNull()
      .references(() => warehouses.id),
    kind: receiptKind('kind').notNull(),
    docId: uuid('doc_id').references(() => documents.id),
    /** Hàng ngoài: tên nhà cung cấp. */
    supplier: text('supplier'),
    /** W39: nhà cung cấp trong danh mục (công nợ NCC ghi theo `supplier:<id>`). */
    supplierId: uuid('supplier_id'),
    note: text('note'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: created(),
  },
  (t) => [index('receipts_branch_idx').on(t.branchId, t.createdAt)],
);

export const receiptLines = pgTable(
  'receipt_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    receiptId: uuid('receipt_id')
      .notNull()
      .references(() => receipts.id),
    /** Số đơn giao hàng và khóa dòng DO (bản sao DMS). Trống = hàng ngoài hoặc xe nhận tạm chưa có DO. */
    dmsDoNo: text('dms_do_no'),
    doLineKey: text('do_line_key'),
    productCode: text('product_code').notNull(),
    itemKind: text('item_kind').notNull(),
    serial: text('serial'),
    /** Số trên DO (trống với hàng ngoài). */
    qtyExpected: numeric('qty_expected', { precision: 18, scale: 3 }),
    qtyReceived: numeric('qty_received', { precision: 18, scale: 3 }).notNull(),
    unitCost: money('unit_cost').notNull(),
    value: money('value').notNull(),
    /** Lý do khi số nhận khác số giao. */
    diffReason: text('diff_reason'),
    /** Xe nhận tạm khi chưa có trên file DMS (VEH_STUB_PENDING), giá vốn 0 tới khi file DO về. */
    stub: boolean('stub').notNull().default(false),
    stubResolvedAt: ts('stub_resolved_at'),
    stubDocId: uuid('stub_doc_id').references(() => documents.id),
    engineNoScanned: text('engine_no_scanned'),
    batteryScanned: text('battery_scanned'),
  },
  (t) => [
    index('receipt_lines_receipt_idx').on(t.receiptId),
    uniqueIndex('receipt_lines_do_line_uq').on(t.dmsDoNo, t.doLineKey).where(sql`${t.doLineKey} is not null`),
    index('receipt_lines_serial_idx').on(t.serial),
  ],
);
