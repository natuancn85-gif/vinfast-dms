/**
 * W39 — theo cấu trúc KiotViet anh gửi (docs/kiotviet/CAU-TRUC.md):
 * Nhà cung cấp là danh mục dùng chung (mã NCC tự sinh), công nợ NCC nằm ở sổ tiền tài khoản `ap_supplier`, partner `supplier:<id>`.
 * Loại thu / loại chi là danh mục (tạo nhanh trong phiếu), có cờ hạch toán vào kết quả kinh doanh.
 */
import { sql } from 'drizzle-orm';
import { boolean, check, index, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { encryptedText } from '../pii.js';
import { branches, companies, created } from './core.js';
import { users } from './ledger.js';

export const suppliers = pgTable(
  'suppliers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    /** NCC000001… tự sinh khi để trống. */
    code: text('code').notNull().default(sql`'NCC' || lpad(nextval('supplier_code_seq')::text, 6, '0')`),
    name: text('name').notNull(),
    phone: text('phone'),
    email: text('email'),
    address: text('address'),
    province: text('province'),
    ward: text('ward'),
    groupName: text('group_name'),
    companyName: text('company_name'),
    taxCode: text('tax_code'),
    idNo: encryptedText('id_no'),
    note: text('note'),
    active: boolean('active').notNull().default(true),
    createdBranchId: uuid('created_branch_id').references(() => branches.id),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: created(),
  },
  (t) => [uniqueIndex('suppliers_company_code_uq').on(t.companyId, t.code), index('suppliers_company_name_idx').on(t.companyId, t.name)],
);

export const cashCategories = pgTable(
  'cash_categories',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    /** in = loại thu, out = loại chi. */
    direction: text('direction').notNull(),
    name: text('name').notNull(),
    /** Hạch toán vào kết quả hoạt động kinh doanh. */
    affectPnl: boolean('affect_pnl').notNull().default(true),
    active: boolean('active').notNull().default(true),
    createdAt: created(),
  },
  (t) => [uniqueIndex('cash_categories_uq').on(t.companyId, t.direction, t.name), check('cash_categories_dir_ck', sql`${t.direction} in ('in', 'out')`)],
);
