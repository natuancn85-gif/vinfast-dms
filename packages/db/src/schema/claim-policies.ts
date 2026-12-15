/** Chính sách hỗ trợ bán xe (W51 vòng 7, tiêu chí 4.12: tách khỏi claims.ts vì vehicle-sales.ts cũng tham chiếu, tránh vòng import). */
import { boolean, date, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { companies, created, money } from './core.js';
import { users } from './ledger.js';

/** Chính sách hỗ trợ bán xe (DC) theo thông báo VinFast. Áp theo ngày xuất hóa đơn. */
export const claimPolicies = pgTable(
  'claim_policies',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    code: text('code').notNull(),
    name: text('name').notNull(),
    /** Đầu mã sản phẩm / mẫu xe; trống = mọi mẫu. */
    modelPrefix: text('model_prefix'),
    amount: money('amount').notNull(),
    validFrom: date('valid_from', { mode: 'string' }).notNull(),
    validTo: date('valid_to', { mode: 'string' }),
    needsThanks: boolean('needs_thanks').notNull().default(true),
    note: text('note'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: created(),
  },
  (t) => [uniqueIndex('claim_policies_code_uq').on(t.companyId, t.code)],
);
