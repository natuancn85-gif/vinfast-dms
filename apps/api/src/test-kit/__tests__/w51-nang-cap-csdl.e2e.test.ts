/**
 * W51 vòng 4 (tiêu chí 3.11): nâng cấp CSDL từ bản đang chạy ở cửa hàng (main W50, migration tới 0040) lên bản mới
 * mà không mất dữ liệu: dựng CSDL cũ, ghi dữ liệu giả kiểu cũ, chạy các migration mới, kiểm dữ liệu còn nguyên và
 * số CCCD cũ được mã hóa khi máy chủ bật. Thêm migration mới thì test này tự chạy cả migration đó.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { decryptPii, schema } from '@vin/db';
import { afterAll, describe, expect, it } from 'vitest';
import { TEST_DB_URL } from '../db.js';
import { encryptLegacyPii } from '../../modules/cash/services/pii-backfill.js';

const DIR = join(import.meta.dirname, '../../../../../packages/db/migrations');
const LAST_RELEASED = '0040';

async function apply(pool: pg.Pool, files: string[]) {
  for (const f of files) for (const stmt of readFileSync(join(DIR, f), 'utf8').split('--> statement-breakpoint')) if (stmt.trim()) await pool.query(stmt);
}

describe.skipIf(!TEST_DB_URL)('nâng cấp CSDL từ bản W50 đang chạy', () => {
  const pool = new pg.Pool({ connectionString: TEST_DB_URL });
  afterAll(() => pool.end());

  it('migration mới chạy trên dữ liệu cũ, không mất dòng nào, CCCD cũ được mã hóa', async () => {
    const all = readdirSync(DIR).filter((x) => x.endsWith('.sql')).sort();
    const old = all.filter((f) => f.slice(0, 4) <= LAST_RELEASED);
    const fresh = all.filter((f) => f.slice(0, 4) > LAST_RELEASED);
    expect(fresh.length).toBeGreaterThan(0);
    await pool.query('drop schema public cascade; create schema public;');
    await apply(pool, old);
    const co = (await pool.query(`insert into companies (tax_code, name) values ('0100000051', 'Công ty Giả') returning id`)).rows[0].id;
    const br = (await pool.query(`insert into branches (company_id, dms_dealer_code, name) values ($1, 'N00051', 'Chi nhánh Giả') returning id`, [co])).rows[0].id;
    await pool.query(`insert into warehouses (branch_id, kind, name) values ($1, 'main', 'Kho chính')`, [br]);
    await pool.query(`insert into customers (company_id, name, phone, id_no) values ($1, 'Khách Cũ Một', '0901000061', '001099000061'), ($1, 'Khách Cũ Hai', '0901000062', null)`, [co]);
    const count = async () => Number((await pool.query(`select (select count(*) from customers) + (select count(*) from branches) + (select count(*) from warehouses) n`)).rows[0].n);
    const before = await count();

    await apply(pool, fresh);
    expect(await count()).toBe(before);
    const n = await encryptLegacyPii(drizzle(pool, { schema }));
    expect(n).toBe(1);
    const raw = (await pool.query(`select id_no from customers where phone = '0901000061'`)).rows[0].id_no as string;
    expect(raw.startsWith('enc1:')).toBe(true);
    expect(decryptPii(raw)).toBe('001099000061');
    // Cột mới có mặc định, dòng cũ đọc được bằng schema mới.
    const db = drizzle(pool, { schema });
    expect((await db.select().from(schema.customers)).length).toBe(2);
  });
});
