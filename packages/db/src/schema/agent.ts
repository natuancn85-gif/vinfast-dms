/**
 * T15C Trợ lý: sổ lệnh nội bộ. Mỗi lệnh (người gõ hoặc AI soạn) ghi lại đủ: ai xin, ai duyệt, chạy ra sao.
 * Lệnh ghi dữ liệu phải có NGƯỜI KHÁC duyệt rồi mới chạy. Không có lệnh nào gửi / ghi lên DMS VinFast.
 */
import { index, jsonb, pgEnum, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { branches, created, ts } from './core.js';
import { users } from './ledger.js';

export const agentCommandStatus = pgEnum('agent_command_status', ['pending', 'rejected', 'executed', 'failed']);
export const agentCommandSource = pgEnum('agent_command_source', ['user', 'ai']);

export const agentCommands = pgTable(
  'agent_commands',
  {
    id: uuid('id').primaryKey(),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branches.id),
    kind: text('kind').notNull(),
    params: jsonb('params').notNull(),
    source: agentCommandSource('source').notNull().default('user'),
    /** Câu gốc người gõ / AI hiểu, để đối chiếu. */
    prompt: text('prompt'),
    status: agentCommandStatus('status').notNull().default('pending'),
    requestedBy: uuid('requested_by').references(() => users.id),
    decidedBy: uuid('decided_by').references(() => users.id),
    decidedAt: ts('decided_at'),
    reason: text('reason'),
    result: jsonb('result'),
    error: text('error'),
    createdAt: created(),
  },
  (t) => [index('agent_commands_branch_idx').on(t.branchId, t.createdAt)],
);
