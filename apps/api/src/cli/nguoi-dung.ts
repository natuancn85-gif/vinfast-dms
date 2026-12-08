/**
 * Tạo người dùng và gán vai trò ở chi nhánh. Mật khẩu do NGƯỜI CHẠY tự gõ (không lưu ở đâu khác), phải đổi khi đăng nhập lần đầu.
 * Chạy: DATABASE_URL=... pnpm --filter @vin/api nguoi-dung <tên đăng nhập> "<Họ tên>" <vai trò> <Mã đại lý,...>
 * Ví dụ: pnpm --filter @vin/api nguoi-dung chu "Chủ đại lý" owner N64703,N64702
 * W17: chạy lại cho người đã có = ĐẶT LẠI quyền: chỉ còn đúng vai trò này ở đúng các chi nhánh ghi trong lệnh
 * (đổi vai trò, chuyển chi nhánh thì vai trò / chi nhánh cũ bị gỡ). Mọi lần chạy ghi nhật ký (audit_log).
 */
import { createInterface } from 'node:readline/promises';
import { eq, inArray } from 'drizzle-orm';
import { auditLog, branches, createDb, roles, userBranchRoles, users } from '@vin/db';
import { userInfo } from 'node:os';
import { hashPassword, MIN_PASSWORD_LENGTH } from '../modules/platform/services/password.js';

const [username, fullName, roleCode, dealerCodes] = process.argv.slice(2);
if (!username || !fullName || !roleCode || !dealerCodes) {
  console.error('Cách dùng: nguoi-dung <tên đăng nhập> "<Họ tên>" <vai trò> <Mã đại lý,...>');
  process.exit(1);
}

const rl = createInterface({ input: process.stdin, output: process.stdout });
const pw = process.env.NEW_USER_PASSWORD ?? (await rl.question('Mật khẩu tạm (người dùng phải đổi khi đăng nhập): '));
rl.close();
if (pw.length < MIN_PASSWORD_LENGTH) {
  console.error(`Mật khẩu cần ít nhất ${MIN_PASSWORD_LENGTH} ký tự`);
  process.exit(1);
}

const { db, pool } = createDb();
const role = await db.query.roles.findFirst({ where: eq(roles.code, roleCode) });
if (!role) throw new Error(`Không có vai trò ${roleCode}. Chạy seed trước.`);
const want = [...new Set(dealerCodes.split(',').map((x) => x.trim().toUpperCase()).filter(Boolean))];
const bs = await db.select().from(branches).where(inArray(branches.dmsDealerCode, want));
// W13: mã đại lý gõ sai thì dừng, không âm thầm bỏ qua.
const missing = want.filter((c) => !bs.some((b) => b.dmsDealerCode === c));
if (missing.length) throw new Error(`Không thấy chi nhánh có Mã đại lý: ${missing.join(', ')}. Không tạo gì.`);
const existed = await db.query.users.findFirst({ where: eq(users.username, username.toLowerCase()) });

await db.transaction(async (tx) => {
  const [u] = await tx
    .insert(users)
    .values({ username: username.toLowerCase(), fullName, passwordHash: await hashPassword(pw), mustChangePassword: true })
    // Chạy lại cho người đã có = đặt lại mật khẩu tạm (phải đổi khi đăng nhập lần sau); W15: mở lại tài khoản đã khóa.
    .onConflictDoUpdate({ target: users.username, set: { fullName, passwordHash: await hashPassword(pw), mustChangePassword: true, active: true } })
    .returning();
  const before = await tx
    .select({ branch: branches.dmsDealerCode, role: roles.code })
    .from(userBranchRoles)
    .innerJoin(branches, eq(branches.id, userBranchRoles.branchId))
    .innerJoin(roles, eq(roles.id, userBranchRoles.roleId))
    .where(eq(userBranchRoles.userId, u!.id));
  // W17: đặt lại toàn bộ quyền theo lệnh (không cộng dồn vai trò cũ, không giữ chi nhánh cũ).
  await tx.delete(userBranchRoles).where(eq(userBranchRoles.userId, u!.id));
  for (const b of bs) await tx.insert(userBranchRoles).values({ userId: u!.id, branchId: b.id, roleId: role.id });
  await tx.insert(auditLog).values({
    actor: `cli:${userInfo().username}`,
    action: existed ? 'user_reset' : 'user_create',
    entity: 'users',
    entityId: u!.id,
    before: existed ? { active: existed.active, roles: before } : null,
    after: { username: u!.username, role: role.code, branches: bs.map((b) => b.dmsDealerCode), active: true },
  });
  if (before.length) console.log(`Quyền cũ: ${before.map((x) => `${x.role}@${x.branch}`).join(', ')} → nay chỉ còn ${role.code} ở ${bs.map((b) => b.dmsDealerCode).join(', ')}.`);
});
await pool.end();
console.log(`${existed ? 'Đã đặt lại mật khẩu tạm cho' : 'Đã tạo'} ${username} (${role.name}) ở ${bs.map((b) => b.dmsDealerCode).join(', ')}.`);
