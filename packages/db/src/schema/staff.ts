/**
 * W34 — Bảng hoa hồng nhân viên (như KiotViet: Nhân viên → Bảng hoa hồng). Một bảng có mức theo mọi hàng, theo nhóm hàng hoặc theo mã hàng:
 * phần trăm doanh thu dòng hàng (`pct`) hoặc số tiền cho mỗi đơn vị bán (`amount`). Mức theo mã hơn mức theo nhóm hơn mức chung.
 * Mỗi nhân viên áp một bảng (tính theo người bán trên hóa đơn).
 */
import { sql } from 'drizzle-orm';
import { boolean, check, date, numeric, pgEnum, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { companies, created, ts } from './core.js';
import { users } from './ledger.js';

export const commissionKind = pgEnum('commission_kind', ['pct', 'amount']);

export const commissionTables = pgTable('commission_tables', {
  id: uuid('id').primaryKey().defaultRandom(),
  companyId: uuid('company_id')
    .notNull()
    .references(() => companies.id),
  name: text('name').notNull(),
  active: boolean('active').notNull().default(true),
  note: text('note'),
  createdAt: created(),
});

export const commissionRules = pgTable(
  'commission_rules',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tableId: uuid('table_id')
      .notNull()
      .references(() => commissionTables.id),
    /** Một trong ba: trống cả hai = mọi hàng; nhóm hàng; mã hàng. */
    groupName: text('group_name'),
    productCode: text('product_code'),
    kind: commissionKind('kind').notNull(),
    value: numeric('value', { precision: 18, scale: 2 }).notNull(),
    updatedBy: uuid('updated_by').references(() => users.id),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('commission_rules_target_uq').on(t.tableId, sql`coalesce(${t.groupName}, '')`, sql`coalesce(${t.productCode}, '')`),
    check('commission_rules_value_ck', sql`${t.value} >= 0 and (${t.kind} <> 'pct' or ${t.value} <= 100)`),
  ],
);

/** Nhân viên áp bảng hoa hồng nào. */
export const staffCommission = pgTable('staff_commission', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id),
  tableId: uuid('table_id')
    .notNull()
    .references(() => commissionTables.id),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});

/**
 * W38 (anh dặn, như KiotViet "Thêm mới nhân viên"): hồ sơ nhân viên ngoài tài khoản đăng nhập:
 * mã nhân viên (NV000001 tự tăng), số điện thoại, email, ngày sinh, giới tính, địa chỉ, chức danh, ngày vào làm, ghi chú.
 */
export const staffProfiles = pgTable(
  'staff_profiles',
  {
    userId: uuid('user_id')
      .primaryKey()
      .references(() => users.id),
    code: text('code').notNull().default(sql`'NV' || lpad(nextval('staff_code_seq')::text, 6, '0')`),
    phone: text('phone'),
    email: text('email'),
    birthDate: date('birth_date', { mode: 'string' }),
    gender: text('gender'),
    address: text('address'),
    title: text('title'),
    startDate: date('start_date', { mode: 'string' }),
    note: text('note'),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex('staff_profiles_code_uq').on(t.code), uniqueIndex('staff_profiles_phone_uq').on(t.phone).where(sql`${t.phone} is not null`)],
);
