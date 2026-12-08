/**
 * Tạo (hoặc cập nhật tên) công ty, chi nhánh theo Mã đại lý DMS THẬT, đủ 5 kho mỗi chi nhánh, và các vai trò mặc định.
 * Dùng khi lắp máy chủ thật (docs/huong-dan/trien-khai.md mục 1 bước 5). Không tạo dữ liệu giả nào. Chạy lại không sao.
 * Chạy: DATABASE_URL=... pnpm --filter @vin/api cua-hang <MST> "<Tên công ty>" <Mã đại lý>:"<Tên chi nhánh>":<co-xuong|khong-xuong> [...]
 * Ví dụ: pnpm --filter @vin/api cua-hang 0123456789 "Công ty TNHH ABC" "N64703:Hòa Bình:co-xuong" "N64702:Kim Bôi:khong-xuong"
 * Trên máy chủ Docker: docker compose exec api node apps/api/dist/cli/cua-hang.js ...
 */
import { branches, companies, createDb, roles, warehouses } from '@vin/db';
import { DEFAULT_ROLES } from '@vin/shared';

export const WAREHOUSE_KINDS = [
  ['main', 'Kho phụ tùng'],
  ['showroom', 'Kho xe'],
  ['gift', 'Kho quà tặng'],
  ['scrap', 'Kho xác'],
  ['in_transit', 'Đi đường'],
  ['consignment', 'Ký gửi'],
] as const;

export interface BranchArg {
  dealerCode: string;
  name: string;
  hasWorkshop: boolean;
}

/** Đọc "N64703:Hòa Bình:co-xuong". Sai dạng → lỗi tiếng Việt. */
export function parseBranchArg(s: string): BranchArg {
  const [code, name, ws] = s.split(':').map((x) => x.trim());
  if (!code || !/^[A-Z0-9]{4,12}$/i.test(code)) throw new Error(`Mã đại lý không đúng: "${s}"`);
  if (!name) throw new Error(`Thiếu tên chi nhánh: "${s}"`);
  if (ws !== 'co-xuong' && ws !== 'khong-xuong') throw new Error(`Ghi co-xuong hoặc khong-xuong: "${s}"`);
  return { dealerCode: code.toUpperCase(), name, hasWorkshop: ws === 'co-xuong' };
}

export async function setupStore(db0: ReturnType<typeof createDb>['db'], taxCode: string, companyName: string, list: BranchArg[]) {
  // Một giao dịch: sai một chi nhánh thì không ghi gì.
  return db0.transaction(async (db) => {
  // W14: chỉ thêm vai trò còn thiếu; vai trò đã có giữ nguyên quyền đại lý đã chỉnh (chạy lại lệnh không ghi đè).
  for (const r of DEFAULT_ROLES) {
    await db.insert(roles).values(r).onConflictDoNothing({ target: roles.code });
  }
  const [co] = await db.insert(companies).values({ taxCode, name: companyName }).onConflictDoUpdate({ target: companies.taxCode, set: { name: companyName } }).returning();
  const out: string[] = [];
  for (const b of list) {
    const [br] = await db
      .insert(branches)
      .values({ ...b, dmsDealerCode: b.dealerCode, companyId: co!.id })
      .onConflictDoUpdate({ target: branches.dmsDealerCode, set: { name: b.name, hasWorkshop: b.hasWorkshop } })
      .returning();
    if (br!.companyId !== co!.id) throw new Error(`Mã đại lý ${b.dealerCode} đã thuộc công ty khác.`);
    for (const [kind, name] of WAREHOUSE_KINDS) await db.insert(warehouses).values({ branchId: br!.id, kind, name }).onConflictDoNothing();
    out.push(`${b.dealerCode} ${b.name}${b.hasWorkshop ? ' (có xưởng)' : ''}`);
  }
  return out;
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [taxCode, companyName, ...rest] = process.argv.slice(2);
  if (!taxCode || !/^\d{10}(-\d{3})?$/.test(taxCode) || !companyName || !rest.length) {
    console.error('Cách dùng: cua-hang <MST 10 số> "<Tên công ty>" "<Mã đại lý>:<Tên chi nhánh>:<co-xuong|khong-xuong>" ...');
    process.exit(1);
  }
  const list = rest.map(parseBranchArg);
  const { db, pool } = createDb();
  try {
    const done = await setupStore(db, taxCode, companyName, list);
    console.log(`Đã tạo ${companyName}: ${done.join('; ')}. Tiếp theo: tạo tài khoản bằng nguoi-dung.`);
  } finally {
    await pool.end();
  }
}
