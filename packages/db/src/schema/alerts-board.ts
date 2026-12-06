/** T14 Bảng lệch: ghi chú / giao việc / tạm ẩn / đóng tay trên từng cảnh báo (lịch sử, không sửa). */
import { index, pgEnum, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { alerts, created, ts } from './core.js';
import { users } from './ledger.js';

export const alertNoteKind = pgEnum('alert_note_kind', ['note', 'assign', 'snooze', 'resolve']);

export const alertNotes = pgTable(
  'alert_notes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    alertId: uuid('alert_id')
      .notNull()
      .references(() => alerts.id),
    kind: alertNoteKind('kind').notNull(),
    text: text('text'),
    assignedTo: uuid('assigned_to').references(() => users.id),
    until: ts('until'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: created(),
  },
  (t) => [index('alert_notes_alert_idx').on(t.alertId)],
);
