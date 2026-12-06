/**
 * Chạy migration trên máy chủ (T17): `node packages/db/dist/migrate.js` hoặc `pnpm db:migrate:prod`.
 * Dùng bộ migrator của drizzle-orm (ghi bảng drizzle.__drizzle_migrations), chạy lại không sao.
 */
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('Thiếu DATABASE_URL');
  process.exit(1);
}
const pool = new pg.Pool({ connectionString: url });
try {
  await migrate(drizzle(pool), { migrationsFolder: join(dirname(fileURLToPath(import.meta.url)), '../migrations') });
  console.log('Migration xong.');
} finally {
  await pool.end();
}
