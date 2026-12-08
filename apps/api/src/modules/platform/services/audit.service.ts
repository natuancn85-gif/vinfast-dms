import { auditLog, type Tx } from '@vin/db';
import { currentRequest } from '../../../common/request-context.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Mọi thay đổi ghi nhật ký: ai, lúc nào, trước, sau (00 mục 5). Gọi trong cùng giao dịch với thay đổi.
 * W41: tự điền người làm (id), chi nhánh đang làm việc, IP, trình duyệt từ ngữ cảnh yêu cầu. Nhật ký chỉ ghi thêm.
 */
export async function audit(
  tx: Tx,
  e: { actor: string; action: string; entity: string; entityId?: string | null; before?: unknown; after?: unknown; userId?: string | null; branchId?: string | null; ip?: string | null; userAgent?: string | null },
) {
  const c = currentRequest();
  await tx.insert(auditLog).values({
    actor: e.actor,
    action: e.action,
    entity: e.entity,
    entityId: e.entityId ?? null,
    before: (e.before ?? null) as object | null,
    after: (e.after ?? null) as object | null,
    userId: e.userId ?? c?.userId ?? (UUID.test(e.actor) ? e.actor : null),
    branchId: e.branchId ?? c?.branchId ?? null,
    ip: e.ip ?? c?.ip ?? null,
    userAgent: e.userAgent ?? c?.userAgent ?? null,
  });
}
