/**
 * Dữ liệu mẫu GIẢ dùng chung (quy ước 05 mục 6) — phần tổ chức: 1 công ty, 2 chi nhánh, mỗi chi nhánh 5 kho.
 * Vai trò mặc định (theo người làm trong 06). Người dùng: tạo bằng `pnpm --filter @vin/api nguoi-dung` (không có mật khẩu trong seed).
 * Mẫu xe, xe, phụ tùng, khách, nhân viên giả: thêm khi làm T03, T04, T08 (cần bảng của các việc đó).
 * Chạy: DATABASE_URL=... pnpm --filter @vin/db seed
 */
import { createDb } from './index.js';
import { DEFAULT_ROLES } from '@vin/shared';
import { branches, companies, roles, warehouses } from './schema/index.js';

const KINDS = [
  ['main', 'Kho phụ tùng'],
  ['showroom', 'Kho xe'],
  ['gift', 'Kho quà tặng'],
  ['scrap', 'Kho xác'],
  ['in_transit', 'Đi đường'],
  ['consignment', 'Ký gửi'],
] as const;

export async function seed(db: ReturnType<typeof createDb>['db']) {
  for (const r of DEFAULT_ROLES) {
    await db.insert(roles).values(r).onConflictDoUpdate({ target: roles.code, set: { name: r.name, permissions: r.permissions } });
  }
  const [co] = await db
    .insert(companies)
    .values({ taxCode: '0000000000', name: 'Công ty giả (mẫu)' })
    .onConflictDoUpdate({ target: companies.taxCode, set: { name: 'Công ty giả (mẫu)' } })
    .returning();
  for (const b of [
    { dmsDealerCode: 'N64703', name: 'Hòa Bình (giả)', hasWorkshop: true },
    { dmsDealerCode: 'N64702', name: 'Kim Bôi (giả)', hasWorkshop: false },
  ]) {
    const [br] = await db
      .insert(branches)
      .values({ ...b, companyId: co!.id })
      .onConflictDoUpdate({ target: branches.dmsDealerCode, set: { name: b.name } })
      .returning();
    for (const [kind, name] of KINDS) {
      await db.insert(warehouses).values({ branchId: br!.id, kind, name }).onConflictDoNothing();
    }
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { db, pool } = createDb();
  await seed(db);
  await pool.end();
  console.log('Đã tạo dữ liệu mẫu giả.');
}
