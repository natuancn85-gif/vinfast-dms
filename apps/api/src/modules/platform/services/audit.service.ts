import { auditLog, type Tx } from '@vin/db';

/** Mọi thay đổi ghi nhật ký: ai, lúc nào, trước, sau (00 mục 5). Gọi trong cùng giao dịch với thay đổi. */
export async function audit(tx: Tx, e: { actor: string; action: string; entity: string; entityId?: string | null; before?: unknown; after?: unknown }) {
  await tx.insert(auditLog).values({
    actor: e.actor,
    action: e.action,
    entity: e.entity,
    entityId: e.entityId ?? null,
    before: (e.before ?? null) as object | null,
    after: (e.after ?? null) as object | null,
  });
}
