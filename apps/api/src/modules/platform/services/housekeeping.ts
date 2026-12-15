/**
 * W51 vòng 4 (tiêu chí 3.12): dọn dữ liệu tạm hằng ngày, không xóa lịch sử.
 *  - Phiên hết hạn (quá 12 giờ hoặc bỏ không quá SESSION_IDLE_MINUTES) mà chưa đóng: ghi đóng "tự động", xóa băm mã làm mới.
 *  - Phiên đã đóng quá 1 ngày: xóa băm mã làm mới (dòng phiên giữ lại cho Lịch sử đăng nhập).
 *  - Thiết bị ghi nhớ không dùng quá TRUSTED_DEVICE_DAYS ngày (mặc định 90): bỏ ghi nhớ, lần sau đăng nhập bằng mật khẩu.
 *  - Phiên cũ hơn SESSION_KEEP_DAYS ngày (mặc định 365): xóa hẳn dòng phiên (dữ liệu IP, trình duyệt không giữ mãi).
 */
import { sql } from 'drizzle-orm';
import type { Db } from '@vin/db';
import { sessionIdleMs } from './token.js';

const MAX_SESSION_MS = 12 * 3600_000;

export async function housekeeping(db: Db, now = new Date()) {
  const idleBefore = new Date(now.getTime() - sessionIdleMs());
  const ageBefore = new Date(now.getTime() - MAX_SESSION_MS);
  const dayBefore = new Date(now.getTime() - 24 * 3600_000);
  const devDays = Math.max(7, Number(process.env.TRUSTED_DEVICE_DAYS) || 90);
  const keepDays = Math.max(90, Number(process.env.SESSION_KEEP_DAYS) || 365);
  const devBefore = new Date(now.getTime() - devDays * 86400_000);
  const keepBefore = new Date(now.getTime() - keepDays * 86400_000);

  const expired = await db.execute(sql`
    update user_sessions set revoked_at = ${now}, revoked_by = 'tự động (hết hạn)', refresh_hash = null
    where revoked_at is null and (last_seen_at < ${idleBefore} or created_at < ${ageBefore})`);
  const cleared = await db.execute(sql`
    update user_sessions set refresh_hash = null where refresh_hash is not null and revoked_at < ${dayBefore}`);
  const devices = await db.execute(sql`
    update trusted_devices set revoked_at = ${now}, revoked_by = 'tự động (lâu không dùng)'
    where revoked_at is null and coalesce(last_used_at, created_at) < ${devBefore}`);
  const deleted = await db.execute(sql`
    delete from user_sessions s where s.created_at < ${keepBefore}
      and not exists (select 1 from trusted_devices d where d.id = s.device_id and d.revoked_at is null)`);
  return { expired: expired.rowCount ?? 0, cleared: cleared.rowCount ?? 0, devices: devices.rowCount ?? 0, deleted: deleted.rowCount ?? 0 };
}
