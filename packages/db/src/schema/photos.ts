/**
 * Ảnh chụp tại cửa hàng (giao xe, phụ tùng cũ bảo hành, KTV làm xong). Dòng nghiệp vụ lưu chuỗi `photo:<id>`.
 * TẠM: lưu trong DB (bytea, như claim_files); khi có kho file thì chuyển ra đĩa / S3.
 */
import { customType, index, integer, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { branches, created } from './core.js';
import { users } from './ledger.js';

const bytea = customType<{ data: Buffer }>({ dataType: () => 'bytea' });

export const photos = pgTable(
  'photos',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branches.id),
    mime: text('mime').notNull(),
    size: integer('size').notNull(),
    content: bytea('content').notNull(),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: created(),
  },
  (t) => [index('photos_branch_idx').on(t.branchId, t.createdAt)],
);
