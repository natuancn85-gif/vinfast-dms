/**
 * W51 vòng 4 (tiêu chí 2.17): tự đối soát sổ, chạy định kỳ (mỗi SELF_CHECK_HOURS giờ, mặc định 6; 0 = tắt) và khi gọi tay.
 *  - SELF_SERIAL_BAD: mỗi số khung trong sổ kho phải có tồn 0 hoặc 1 (không nhập hai lần, không xuất khi chưa nhập).
 *  - SELF_STOCK_NEGATIVE: tồn từng mã ở từng kho không âm.
 *  - SELF_DOC_UNBALANCED: mỗi chứng từ trong sổ tiền cân (tổng Nợ = tổng Có).
 *  - SELF_AUDIT_CHAIN (W51 vòng 7, 1.30): chuỗi băm nhật ký thao tác nguyên vẹn (báo chủ ở mọi chi nhánh).
 * Đăng ký qua syncAlerts: không mở trùng, tự đóng khi hết lệch.
 */
import { sql } from 'drizzle-orm';
import type { Db } from '@vin/db';
import { syncAlerts } from '../../alerts/index.js';
import { verifyAuditChain } from '../../platform/index.js';

export const SELF_CHECK_ALERTS = ['SELF_SERIAL_BAD', 'SELF_STOCK_NEGATIVE', 'SELF_DOC_UNBALANCED', 'SELF_AUDIT_CHAIN'] as const;

type Chain = Awaited<ReturnType<typeof verifyAuditChain>>;

export async function selfCheck(db: Db, branchId: string, now = new Date(), chain?: Chain) {
  chain ??= await verifyAuditChain(db);
  const serial = await db.execute<{ serial: string; product_code: string; q: string }>(sql`
    select serial, min(product_code) product_code, sum(qty)::text q from stock_ledger
    where branch_id = ${branchId} and serial is not null group by serial having sum(qty) not in (0, 1) limit 50`);
  const neg = await db.execute<{ warehouse: string; product_code: string; q: string }>(sql`
    select w.name warehouse, s.product_code, sum(s.qty)::text q from stock_ledger s join warehouses w on w.id = s.warehouse_id
    where s.branch_id = ${branchId} group by w.name, s.warehouse_id, s.product_code having sum(s.qty) < 0 limit 50`);
  const unbalanced = await db.execute<{ id: string; doc_no: string; s: string }>(sql`
    select d.id, d.doc_no, sum(m.amount)::text s from money_ledger m join documents d on d.id = m.doc_id
    where d.branch_id = ${branchId} group by d.id, d.doc_no having sum(m.amount) <> 0 limit 50`);
  const current = [
    ...serial.rows.map((r) => ({ code: 'SELF_SERIAL_BAD', refId: r.serial, message: `Số khung ${r.serial} (${r.product_code}) có tồn ${r.q} trong sổ kho (phải là 0 hoặc 1).` })),
    ...neg.rows.map((r) => ({ code: 'SELF_STOCK_NEGATIVE', refId: `${r.warehouse}|${r.product_code}`, message: `${r.product_code} tồn ${r.q} ở ${r.warehouse}.` })),
    ...unbalanced.rows.map((r) => ({ code: 'SELF_DOC_UNBALANCED', refId: r.id, message: `Chứng từ ${r.doc_no} lệch ${r.s}đ giữa Nợ và Có.` })),
    ...chain.broken.slice(0, 10).map((b) => ({ code: 'SELF_AUDIT_CHAIN', refId: b.id, message: `Nhật ký dòng ${b.seq ?? '?'}: ${b.reason}` })),
  ];
  const r = await db.transaction((tx) => syncAlerts(tx, { branchId, codes: SELF_CHECK_ALERTS, current, now, resolvedBy: 'tự động (tự đối soát)' }));
  return { issues: current.length, ...r };
}

export async function selfCheckAll(db: Db) {
  const bs = await db.execute<{ id: string }>(sql`select id from branches`);
  let issues = 0;
  const chain = await verifyAuditChain(db);
  for (const b of bs.rows) issues += (await selfCheck(db, b.id, new Date(), chain)).issues;
  return issues;
}
