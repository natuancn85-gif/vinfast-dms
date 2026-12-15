/**
 * W51 vòng 7 (tiêu chí 3.14): mọi cột `*_id` có khóa ngoại, trừ danh sách dưới (mỗi cột một lý do).
 * Thêm cột `xxx_id` mới mà quên `.references(...)` thì test này đỏ.
 */
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { freshDb, TEST_DB_URL } from '../db.js';

const NO_FK: Record<string, string> = {
  'alerts.ref_id': 'trỏ tới nhiều loại đối tượng (số khung, mã đơn DMS, mã chứng từ…), không phải một bảng',
  'audit_log.entity_id': 'nhật ký ghi mọi loại đối tượng (bảng ghi ở cột entity)',
  'audit_log.user_id': 'nhật ký chỉ ghi thêm và độc lập: giữ nguyên dòng kể cả khi dữ liệu gốc đổi; dòng cũ trước W41 để trống',
  'audit_log.branch_id': 'như audit_log.user_id',
  'payments.ref_id': 'dòng đảo trỏ tới phiếu thu gốc (payments) hoặc chứng từ hủy (documents) tùy nguồn',
};

describe.skipIf(!TEST_DB_URL)('khóa ngoại cho cột *_id', () => {
  let pool: pg.Pool;
  beforeAll(async () => {
    pool = (await freshDb()).pool;
  });
  afterAll(async () => {
    await pool?.end();
  });

  it('không có cột *_id nào thiếu khóa ngoại ngoài danh sách có lý do', async () => {
    const r = await pool.query<{ col: string }>(`
      select c.table_name || '.' || c.column_name col from information_schema.columns c
      where c.table_schema = 'public' and c.column_name like '%\\_id' and c.column_name <> 'id'
        and not exists (
          select 1 from information_schema.key_column_usage k
          join information_schema.table_constraints t on t.constraint_name = k.constraint_name and t.table_schema = k.table_schema
          where t.constraint_type = 'FOREIGN KEY' and k.table_schema = 'public' and k.table_name = c.table_name and k.column_name = c.column_name)
      order by 1`);
    const missing = r.rows.map((x) => x.col);
    expect(missing.filter((c) => !NO_FK[c])).toEqual([]);
    // Danh sách ngoại lệ không còn cột thừa (cột đã có khóa ngoại thì bỏ khỏi danh sách).
    expect(Object.keys(NO_FK).filter((c) => !missing.includes(c))).toEqual([]);
  });

  it('khóa ngoại mới chặn dữ liệu trỏ vào chỗ không có', async () => {
    const u = (await pool.query(`insert into users (username, full_name, password_hash) values ('fk_gia', 'Người giả', 'x') returning id`)).rows[0].id;
    await expect(pool.query(`insert into user_sessions (user_id, device_id) values ($1, gen_random_uuid())`, [u])).rejects.toThrow(/user_sessions_device_id_trusted_devices_id_fk/);
  });
});
