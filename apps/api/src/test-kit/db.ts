/** Dùng trong test tích hợp: CSDL trống + migration + seed giả. Cần TEST_DATABASE_URL. */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { schema } from '@vin/db';
import { seed } from '@vin/db/seed';

export const TEST_DB_URL = process.env.TEST_DATABASE_URL;

export async function freshDb(url = TEST_DB_URL) {
  // W51: test cũ đăng nhập quản lý không qua bước 2; test riêng của 2 bước tự bật lại (REQUIRE_2FA=1).
  process.env.REQUIRE_2FA ??= '0';
  // Test gọi API dồn dập (thử từng ô mọi đường dẫn): nới giới hạn tần suất; test riêng w51-gioi-han tự đặt thấp.
  process.env.RATE_LIMIT_PER_MIN ??= '1000000';
  process.env.SELF_CHECK_HOURS ??= '0';
  process.env.HOUSEKEEPING_HOURS ??= '0';
  process.env.LOG_REQUESTS ??= '0';
  const pool = new pg.Pool({ connectionString: url });
  await pool.query('drop schema public cascade; create schema public;');
  const dir = join(import.meta.dirname, '../../../../packages/db/migrations');
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) {
    for (const stmt of readFileSync(join(dir, f), 'utf8').split('--> statement-breakpoint')) if (stmt.trim()) await pool.query(stmt);
  }
  const db = drizzle(pool, { schema });
  await seed(db);
  const ids = async (code: string) => {
    const b = (await pool.query(`select id from branches where dms_dealer_code = $1`, [code])).rows[0].id as string;
    const wh = (await pool.query(`select id from warehouses where branch_id = $1 and kind = 'main'`, [b])).rows[0].id as string;
    return { branchId: b, mainWarehouseId: wh };
  };
  return { pool, db, hb: await ids('N64703'), kb: await ids('N64702') };
}
