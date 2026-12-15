/**
 * W51 vòng 7 (tiêu chí 1.30): kiểm chuỗi băm của nhật ký thao tác. Trigger CSDL `audit_log_chain` (migration 0046) điền
 * seq / prev_hash / hash khi ghi; ở đây tính lại từng dòng theo thứ tự seq:
 *  - băm dòng phải bằng sha256(băm trước + nội dung) → sửa nội dung một dòng là lệch;
 *  - băm trước phải bằng băm dòng liền trước → xóa / chèn dòng giữa chuỗi là lệch;
 *  - dòng không có seq (ghi khi đã tắt trigger) là lệch.
 * Xóa dòng CUỐI chuỗi không lộ qua băm: so `lastSeq` / `lastHash` với lần kiểm trước (lệnh kiem-nhat-ky in ra để ghi lại).
 */
import { sql } from 'drizzle-orm';
import type { Db, Tx } from '@vin/db';

export interface ChainBreak {
  seq: number | null;
  id: string;
  reason: string;
}

export async function verifyAuditChain(q: Db | Tx, batch = 5000) {
  const broken: ChainBreak[] = [];
  let prev = '';
  let after = -1;
  let rows = 0;
  let lastHash = '';
  for (;;) {
    const r = await q.execute<{ id: string; seq: string; prev_hash: string; hash: string; want: string }>(sql`
      select a.id, a.seq::text seq, a.prev_hash, a.hash,
        encode(sha256(convert_to(coalesce(a.prev_hash, '') || audit_log_content(a), 'UTF8')), 'hex') want
      from audit_log a where a.seq > ${after} order by a.seq limit ${batch}`);
    for (const x of r.rows) {
      rows++;
      if (x.hash !== x.want) broken.push({ seq: Number(x.seq), id: x.id, reason: 'Nội dung dòng đã bị sửa (băm không khớp).' });
      if (x.prev_hash !== prev) broken.push({ seq: Number(x.seq), id: x.id, reason: 'Thiếu hoặc chèn dòng trước dòng này (băm trước không khớp).' });
      prev = x.hash;
      lastHash = x.hash;
      after = Number(x.seq);
    }
    if (r.rows.length < batch) break;
  }
  const orphans = await q.execute<{ id: string }>(sql`select id from audit_log where seq is null limit 50`);
  for (const o of orphans.rows) broken.push({ seq: null, id: o.id, reason: 'Dòng ghi khi trigger chuỗi băm bị tắt.' });
  return { ok: broken.length === 0, rows: rows + orphans.rows.length, lastSeq: after < 0 ? null : after, lastHash, broken: broken.slice(0, 50) };
}
