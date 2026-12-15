/**
 * W51 vòng 5 (tiêu chí 1.24): báo chủ đại lý sự kiện an ninh trên Cảnh báo lệch (cảnh báo tay: người xem bấm Đã xử lý).
 *  - SEC_NEW_DEVICE: tài khoản đăng nhập từ trình duyệt / máy chưa từng dùng (90 ngày).
 *  - SEC_LOGIN_LOCKED: tài khoản bị khóa tạm vì sai mật khẩu / mã nhiều lần.
 *  - SEC_ROLE_CHANGED: đổi vai trò, quyền riêng của nhân viên, hoặc sửa quyền của vai trò.
 * Gắn vào mọi chi nhánh người đó có vai trò (đổi quyền vai trò: mọi chi nhánh). Lỗi ghi cảnh báo không chặn việc chính.
 */
import { sql } from 'drizzle-orm';
import { alerts, type Db, type Tx } from '@vin/db';

export const SECURITY_ALERTS = ['SEC_NEW_DEVICE', 'SEC_LOGIN_LOCKED', 'SEC_ROLE_CHANGED'] as const;
type Code = (typeof SECURITY_ALERTS)[number];

export async function securityAlert(q: Db | Tx, p: { code: Code; refId: string; message: string; userId?: string }) {
  try {
    const bs = p.userId
      ? await q.execute<{ id: string }>(sql`select distinct branch_id id from user_branch_roles where user_id = ${p.userId}`)
      : await q.execute<{ id: string }>(sql`select id from branches`);
    for (const b of bs.rows) await q.insert(alerts).values({ branchId: b.id, code: p.code, refId: p.refId, message: p.message }).onConflictDoNothing();
  } catch (e) {
    console.error('Ghi cảnh báo an ninh lỗi', e);
  }
}

/** Trình duyệt mới: người này đã từng đăng nhập, nhưng chưa phiên nào (90 ngày) cùng chuỗi trình duyệt. */
export async function isNewDevice(q: Db | Tx, userId: string, userAgent: string | null) {
  if (!userAgent) return false;
  const r = await q.execute<{ any: boolean; same: boolean }>(sql`
    select exists(select 1 from user_sessions where user_id = ${userId}) "any",
           exists(select 1 from user_sessions where user_id = ${userId} and user_agent = ${userAgent} and created_at > now() - interval '90 days') same`);
  return !!r.rows[0]?.any && !r.rows[0]?.same;
}

/** Tên ngắn của trình duyệt cho câu cảnh báo (không ghi cả chuỗi dài). */
export function deviceLabel(ua: string | null) {
  if (!ua) return 'không rõ';
  const os = /iPhone|iPad|Android|Windows|Mac OS X|Linux/.exec(ua)?.[0] ?? 'máy khác';
  const br = /Edg|Chrome|Firefox|Safari/.exec(ua)?.[0] ?? 'trình duyệt khác';
  return `${br === 'Edg' ? 'Edge' : br} trên ${os === 'Mac OS X' ? 'Mac' : os}`;
}
