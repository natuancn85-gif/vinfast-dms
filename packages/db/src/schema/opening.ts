/**
 * T07 Dữ liệu đầu kỳ: mỗi lần nhập (file KiotViet hàng hóa / khách hàng, xe từ file DMS, tiền đầu kỳ) xem trước rồi mới ghi.
 * Số liệu ghi bằng chứng từ OB qua bộ ghi sổ. File thật của anh không lưu vào repo; bảng này chỉ ở máy chủ.
 */
import { index, jsonb, pgEnum, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { branches, created, ts, warehouses } from './core.js';
import { documents, users } from './ledger.js';

export const openingKind = pgEnum('opening_kind', ['parts', 'customers', 'vehicles', 'cash']);
export const openingStatus = pgEnum('opening_status', ['preview', 'posted', 'discarded']);

export const openingImports = pgTable(
  'opening_imports',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branches.id),
    kind: openingKind('kind').notNull(),
    status: openingStatus('status').notNull().default('preview'),
    warehouseId: uuid('warehouse_id').references(() => warehouses.id),
    fileName: text('file_name'),
    /** Dòng đã đọc (chuẩn hóa) để ghi; lỗi từng dòng. */
    rows: jsonb('rows').notNull(),
    errors: jsonb('errors').notNull(),
    summary: jsonb('summary').notNull(),
    docId: uuid('doc_id').references(() => documents.id),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: created(),
    postedAt: ts('posted_at'),
  },
  (t) => [index('opening_imports_branch_idx').on(t.branchId, t.kind)],
);
