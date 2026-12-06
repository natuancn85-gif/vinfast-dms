/**
 * Tạo người dùng và gán vai trò ở chi nhánh. Mật khẩu do NGƯỜI CHẠY tự gõ (không lưu ở đâu khác), phải đổi khi đăng nhập lần đầu.
 * Chạy: DATABASE_URL=... pnpm --filter @vin/api nguoi-dung <tên đăng nhập> "<Họ tên>" <vai trò> <Mã đại lý,...>
 * Ví dụ: pnpm --filter @vin/api nguoi-dung chu "Chủ đại lý" owner N64703,N64702
 */
import { createInterface } from 'node:readline/promises';
import { eq, inArray } from 'drizzle-orm';
import { branches, createDb, roles, userBranchRoles, users } from '@vin/db';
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
const bs = await db.select().from(branches).where(inArray(branches.dmsDealerCode, dealerCodes.split(',').map((x) => x.trim().toUpperCase())));
if (!bs.length) throw new Error('Không thấy chi nhánh nào theo Mã đại lý đã nhập');

await db.transaction(async (tx) => {
  const [u] = await tx
    .insert(users)
    .values({ username: username.toLowerCase(), fullName, passwordHash: await hashPassword(pw), mustChangePassword: true })
    .onConflictDoUpdate({ target: users.username, set: { fullName } })
    .returning();
  for (const b of bs) await tx.insert(userBranchRoles).values({ userId: u!.id, branchId: b.id, roleId: role.id }).onConflictDoNothing();
});
await pool.end();
console.log(`Đã tạo ${username} (${role.name}) ở ${bs.map((b) => b.dmsDealerCode).join(', ')}.`);
