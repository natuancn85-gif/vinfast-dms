/**
 * W51 vòng 7 (tiêu chí 1.30): kiểm chuỗi băm nhật ký thao tác trên máy chủ.
 *   pnpm --filter @vin/api kiem-nhat-ky        (DATABASE_URL lấy từ môi trường)
 * In số dòng, số thứ tự và băm cuối (ghi lại để lần sau so: dòng cuối bị xóa thì số này lùi). Lệch thì thoát mã 1.
 */
import { createDb } from '@vin/db';
import { verifyAuditChain } from '../modules/platform/index.js';

const { db, pool } = createDb();
try {
  const r = await verifyAuditChain(db);
  console.log(`Nhật ký: ${r.rows} dòng, số thứ tự cuối ${r.lastSeq ?? '-'}, băm cuối ${r.lastHash || '-'}`);
  if (r.ok) console.log('Chuỗi băm nguyên vẹn.');
  else {
    console.error(`Chuỗi băm ĐỨT ở ${r.broken.length} chỗ:`);
    for (const b of r.broken) console.error(`  - dòng ${b.seq ?? '?'} (${b.id}): ${b.reason}`);
    process.exitCode = 1;
  }
} finally {
  await pool.end();
}
