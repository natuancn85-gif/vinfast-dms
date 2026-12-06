/**
 * Dữ liệu mẫu GIẢ dùng chung (quy ước 05 mục 6) — phần tổ chức: 1 công ty, 2 chi nhánh, mỗi chi nhánh 5 kho.
 * Mẫu xe, xe, phụ tùng, khách, nhân viên giả: thêm khi làm T03, T04, T08 (cần bảng của các việc đó).
 * Chạy: DATABASE_URL=... pnpm --filter @vin/db seed
 */
import { createDb } from './index.js';
import { branches, companies, warehouses } from './schema/index.js';

const KINDS = [
  ['main', 'Kho chính'],
  ['showroom', 'Trưng bày'],
  ['scrap', 'Kho xác'],
  ['in_transit', 'Đi đường'],
  ['consignment', 'Ký gửi'],
] as const;

export async function seed(db: ReturnType<typeof createDb>['db']) {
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
