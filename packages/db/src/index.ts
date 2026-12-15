import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as schema from './schema/index.js';

export * from './schema/index.js';
export { schema };
export { decryptPii, encryptPii, isEncrypted } from './pii.js';

export function createDb(url = process.env.DATABASE_URL) {
  if (!url) throw new Error('Thiếu DATABASE_URL');
  const pool = new pg.Pool({ connectionString: url });
  return { db: drizzle(pool, { schema }), pool };
}

export type Db = ReturnType<typeof createDb>['db'];

/** Giao dịch đang mở (dùng chung cho mọi module ghi trong cùng giao dịch). */
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
