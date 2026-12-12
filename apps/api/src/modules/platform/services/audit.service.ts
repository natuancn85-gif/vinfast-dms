import { auditLog, type Tx } from '@vin/db';
import { currentRequest } from '../../../common/request-context.js';

/**
 * W43 (anh dặn: "xóa, sửa thông tin ghi rõ trước khi xóa là gì, sau khi sửa là gì"): chụp các trường đơn giản của bản ghi
 * trước khi đổi để ghi vào `before`. Bỏ mã nội bộ, giờ tạo / sửa, mật khẩu; che số điện thoại.
 */
export function snapshot(row: unknown): Record<string, unknown> | null {
  if (!row || typeof row !== 'object') return null;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row as Record<string, unknown>)) {
    if (/^(id|.*Id|.*Ids|createdAt|updatedAt|passwordHash|.*Hash|search.*|payload)$/.test(k)) continue;
    if (v instanceof Date) out[k] = v.toISOString();
    else if (v === null || ['string', 'number', 'boolean'].includes(typeof v)) out[k] = /phone/i.test(k) && typeof v === 'string' && v ? `${v.slice(0, 4)}***${v.slice(-3)}` : v;
  }
  return out;
}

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
