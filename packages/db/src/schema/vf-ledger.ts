/**
 * T13 Sổ công nợ VinFast (00 §3 điểm 16: MỘT sổ chung `money_ledger`, tài khoản `ap_vf`, `ar_vf_*`, mỗi dòng mang mã DMS).
 * Ở đây chỉ có: ghi nhận bảo hành VinFast đã duyệt (một lần mỗi ĐXBH) và các lần dán bảng đối soát hằng tháng (QT-12).
 */
import { boolean, index, integer, pgEnum, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { branches, created, money, ts } from './core.js';
import { documents, users } from './ledger.js';
import { repairOrders } from './dms.js';

export const wtyBookings = pgTable('wty_bookings', {
  dmsWcNo: text('dms_wc_no').primaryKey(),
  branchId: uuid('branch_id')
    .notNull()
    .references(() => branches.id),
  roId: uuid('ro_id').references(() => repairOrders.id),
  approved: money('approved').notNull(),
  /** Giá vốn phần được duyệt chuyển từ "chờ VinFast" sang giá vốn. */
  cost: money('cost').notNull(),
  docId: uuid('doc_id')
    .notNull()
    .references(() => documents.id),
  bookedBy: uuid('booked_by').references(() => users.id),
  createdAt: created(),
});

export const vfReconGroup = pgEnum('vf_recon_group', ['vehicle', 'parts', 'other']);
/** open: đã dán, chưa trả lời trên DMS · answered: đã bấm Đồng ý / Không đồng ý trên DMS · superseded: có lần dán mới cùng kỳ. */
export const vfReconStatus = pgEnum('vf_recon_status', ['open', 'answered', 'superseded']);
export const vfReconResult = pgEnum('vf_recon_result', ['match', 'diff', 'vf_only', 'pm_only']);

export const vfRecons = pgTable(
  'vf_recons',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branches.id),
    period: text('period').notNull(),
    group: vfReconGroup('group').notNull(),
    status: vfReconStatus('status').notNull().default('open'),
    agreeAll: boolean('agree_all').notNull(),
    vfTotal: money('vf_total').notNull(),
    pmTotal: money('pm_total').notNull(),
    /** Câu trả lời PM soạn sẵn để dán vào DMS. */
    answer: text('answer').notNull(),
    answeredAt: ts('answered_at'),
    answeredBy: uuid('answered_by').references(() => users.id),
    /** Đồng ý / Không đồng ý mà người làm đã bấm trên DMS. */
    answeredAgree: boolean('answered_agree'),
    pastedBy: uuid('pasted_by').references(() => users.id),
    createdAt: created(),
  },
  (t) => [index('vf_recons_period_idx').on(t.branchId, t.period, t.group)],
);

export const vfReconLines = pgTable(
  'vf_recon_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    reconId: uuid('recon_id')
      .notNull()
      .references(() => vfRecons.id),
    rowNo: integer('row_no').notNull(),
    ref: text('ref').notNull(),
    vfDate: text('vf_date'),
    description: text('description'),
    /** Số theo VinFast: Nợ − Có (dương = đại lý nợ VinFast). Dòng chỉ có trên PM: trống. */
    vfNet: money('vf_net'),
    /** Số theo sổ PM cùng chiều (dương = đại lý nợ VinFast). Không có trên PM: trống. */
    pmNet: money('pm_net'),
    result: vfReconResult('result').notNull(),
    reason: text('reason'),
  },
  (t) => [index('vf_recon_lines_recon_idx').on(t.reconId)],
);
