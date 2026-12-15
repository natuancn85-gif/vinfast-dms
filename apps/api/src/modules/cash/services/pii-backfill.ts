/**
 * W51 vòng 4 (tiêu chí 1.25): khi máy chủ bật, mã hóa các số CCCD còn lưu chữ thường (dữ liệu trước bản này).
 * Chạy lại không sao (chỉ đụng dòng chưa có tiền tố `enc1:`).
 */
import { sql } from 'drizzle-orm';
import { encryptPii, type Db } from '@vin/db';

export async function encryptLegacyPii(db: Db): Promise<number> {
  let n = 0;
  for (const table of ['customers', 'suppliers'] as const) {
    const rows = await db.execute<{ id: string; id_no: string }>(sql`select id, id_no from ${sql.identifier(table)} where id_no is not null and id_no not like 'enc1:%'`);
    for (const r of rows.rows) {
      await db.execute(sql`update ${sql.identifier(table)} set id_no = ${encryptPii(r.id_no)} where id = ${r.id} and id_no = ${r.id_no}`);
      n++;
    }
  }
  return n;
}
