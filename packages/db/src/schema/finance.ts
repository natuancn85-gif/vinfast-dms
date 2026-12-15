/**
 * W47 (anh dặn 14/12/2026): trả góp. Đơn xe chọn "Trả góp" + đơn vị trả góp (công ty tài chính / ngân hàng): phần khách chưa trả
 * (VD xe 50tr, khách trả 20tr → 30tr) khi giao xe ghi vào công nợ của đơn vị trả góp (tài khoản `ar_finance`, đối tác = đơn vị),
 * không phải nợ của khách. Sau vài ngày đơn vị trả góp chuyển khoản, một lần có thể gộp tiền nhiều xe: phiếu "tiền trả góp về"
 * (chứng từ TG) chia số tiền vào từng xe để so với tin nhắn ngân hàng.
 */
import { sql } from 'drizzle-orm';
import { boolean, date, index, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { branches, companies, created, money } from './core.js';
import { bankAccounts } from './cash.js';
import { documents, users } from './ledger.js';
import { vehicleSales } from './vehicle-sales.js';

/** Đơn vị trả góp (dùng chung cả công ty). */
export const financeCompanies = pgTable(
  'finance_companies',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    name: text('name').notNull(),
    phone: text('phone'),
    note: text('note'),
    active: boolean('active').notNull().default(true),
    createdAt: created(),
  },
  (t) => [uniqueIndex('finance_companies_name_uq').on(t.companyId, sql`lower(${t.name})`)],
);

/** Phiếu tiền đơn vị trả góp chuyển về. `id` = Idempotency-Key = id chứng từ TG. Hủy = chứng từ đảo (documents.status). */
export const financeReceipts = pgTable(
  'finance_receipts',
  {
    id: uuid('id').primaryKey(),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branches.id),
    financeCompanyId: uuid('finance_company_id')
      .notNull()
      .references(() => financeCompanies.id),
    amount: money('amount').notNull(),
    /** Mã giao dịch trên tin nhắn / sao kê ngân hàng. */
    bankRef: text('bank_ref').notNull(),
    bankAccountId: uuid('bank_account_id').references(() => bankAccounts.id),
    /** Ngày tiền về (theo tin nhắn ngân hàng). */
    receivedOn: date('received_on', { mode: 'string' }).notNull(),
    note: text('note'),
    docId: uuid('doc_id')
      .notNull()
      .references(() => documents.id),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: created(),
  },
  (t) => [index('finance_receipts_branch_idx').on(t.branchId, t.financeCompanyId, t.receivedOn)],
);

/** Một xe trong phiếu tiền về: bao nhiêu tiền của lần chuyển này là cho xe (đơn) nào. */
export const financeReceiptLines = pgTable(
  'finance_receipt_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    receiptId: uuid('receipt_id')
      .notNull()
      .references(() => financeReceipts.id),
    vehicleSaleId: uuid('vehicle_sale_id')
      .notNull()
      .references(() => vehicleSales.id),
    amount: money('amount').notNull(),
  },
  (t) => [index('finance_receipt_lines_sale_idx').on(t.vehicleSaleId), uniqueIndex('finance_receipt_lines_uq').on(t.receiptId, t.vehicleSaleId)],
);
