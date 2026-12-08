/**
 * W28 — Xuất dùng nội bộ (XN) và Xuất hủy (XH), như KiotViet. Trừ kho theo giá vốn bình quân; có lý do và chứng từ tải lên.
 * Xuất hủy cần quyền quản lý (hàng mất giá trị). Mỗi phiếu là một chứng từ ghi sổ; Idempotency-Key = id phiếu.
 */
import { and, desc, eq, sql } from 'drizzle-orm';
import { stockIssues, type Db } from '@vin/db';
import { Decimal, type StockIssueIn } from '@vin/shared';
import { DomainError } from '../../../common/domain-error.js';
import type { PostingEngine, StockLine } from '../../ledger/index.js';
import { audit } from '../../platform/index.js';
import { issueLines, lockStocks, warehouseOf, whereIsSerial } from './stock.service.js';

export async function createStockIssue(db: Db, engine: PostingEngine, p: { id: string; branchId: string; dto: StockIssueIn; canScrap: boolean; userId: string; actor: string; now: Date }) {
  if (p.dto.kind === 'scrap' && !p.canScrap) throw new DomainError('FORBIDDEN', 'Xuất hủy cần quản lý làm.', 403);
  return db.transaction(async (tx) => {
    const [old] = await tx.select().from(stockIssues).where(eq(stockIssues.id, p.id));
    if (old) return { issue: old, duplicate: true };
    const wh = await warehouseOf(tx, p.dto.warehouseId);
    if (wh.branchId !== p.branchId) throw new DomainError('WAREHOUSE_WRONG_BRANCH', 'Chỉ xuất từ kho của chi nhánh đang chọn.', 403);
    if (wh.kind === 'in_transit') throw new DomainError('VALIDATION_FAILED', 'Không xuất từ kho Đang chuyển.');
    const stock: StockLine[] = [];
    const saved: { itemKind: string; productCode: string; serial: string | null; qty: string; value: string }[] = [];
    await lockStocks(tx, wh.id, p.dto.lines.flatMap((l) => ('productCode' in l ? [l.productCode] : [])));
    const seen = new Set<string>();
    for (const l of p.dto.lines) {
      if ('serial' in l) {
        const serial = l.serial.toUpperCase();
        if (seen.has(serial)) throw new DomainError('VALIDATION_FAILED', `${serial} ghi 2 lần trên phiếu.`);
        seen.add(serial);
        const at = await whereIsSerial(tx, serial);
        if (!at || at.warehouseId !== wh.id) throw new DomainError('SERIAL_NOT_IN_WAREHOUSE', `${serial} không có trong ${wh.name}.`);
        stock.push({ warehouseId: wh.id, itemKind: at.itemKind, productCode: at.productCode, serial, qty: new Decimal(-1), value: at.value.neg() });
        saved.push({ itemKind: at.itemKind, productCode: at.productCode, serial, qty: '1', value: at.value.toFixed(0) });
      } else {
        const qty = new Decimal(l.qty);
        if (qty.lte(0)) throw new DomainError('VALIDATION_FAILED', 'Số lượng phải lớn hơn 0.');
        const r = await issueLines(tx, wh.id, l.productCode, qty);
        stock.push(...r.lines);
        saved.push({ itemKind: r.itemKind, productCode: l.productCode, serial: null, qty: qty.toString(), value: r.value.toFixed(0) });
      }
    }
    const value = saved.reduce((s, x) => s.plus(x.value), new Decimal(0));
    const [row] = await tx
      .insert(stockIssues)
      .values({ id: p.id, branchId: p.branchId, warehouseId: wh.id, kind: p.dto.kind, reason: p.dto.reason, lines: saved, docs: p.dto.docs ?? [], createdBy: p.userId, createdAt: p.now })
      .returning();
    const doc = await engine.post({ id: p.id, docType: p.dto.kind === 'scrap' ? 'XH' : 'XN', branchId: p.branchId, createdBy: p.userId, stock, money: [], payload: { stockIssueId: p.id, reason: p.dto.reason, value: value.toFixed(0) } }, tx);
    const [done] = await tx.update(stockIssues).set({ docId: doc.doc.id }).where(eq(stockIssues.id, row!.id)).returning();
    await audit(tx, { actor: p.actor, action: 'create', entity: 'stock_issues', entityId: p.id, after: { docNo: doc.doc.docNo, kind: p.dto.kind, lines: saved.length, value: value.toFixed(0), reason: p.dto.reason } });
    return { issue: done!, duplicate: false, docNo: doc.doc.docNo, value: value.toFixed(0) };
  });
}

/** Danh sách phiếu xuất của chi nhánh (mới trước), kèm số chứng từ, kho, người làm, tên hàng, tổng giá vốn. */
export async function listStockIssues(db: Db, branchId: string, kind: 'internal' | 'scrap', q?: string) {
  const rows = await db.select().from(stockIssues).where(and(eq(stockIssues.branchId, branchId), eq(stockIssues.kind, kind))).orderBy(desc(stockIssues.createdAt)).limit(2000);
  if (!rows.length) return [];
  const meta = await db.execute<{ id: string; doc_no: string | null; wh: string; who: string | null }>(sql`
    select s.id, d.doc_no, w.name wh, u.full_name who from stock_issues s join warehouses w on w.id = s.warehouse_id
    left join documents d on d.id = s.doc_id left join users u on u.id = s.created_by where s.branch_id = ${branchId} and s.kind = ${kind}`);
  const m = new Map(meta.rows.map((r) => [r.id, r]));
  const codes = [...new Set(rows.flatMap((r) => (r.lines as { productCode: string }[]).map((l) => l.productCode)))];
  // W32: dòng phiếu đủ thông tin hàng (tên, ĐVT, thông số) theo danh mục của công ty.
  const names = codes.length
    ? await db.execute<{ c: string; n: string; u: string | null; s: string | null }>(
        sql`select i.product_code c, i.name n, i.uom u, nullif(concat_ws(' · ', i.group_name, i.model, i.color, i.brand), '') s from items i join branches b on b.company_id = i.company_id
          where b.id = ${branchId} and i.product_code in (${sql.join(codes.map((c) => sql`${c}`), sql`, `)})`,
      )
    : { rows: [] };
  const nm = new Map(names.rows.map((r) => [r.c, r.n]));
  const info = new Map(names.rows.map((r) => [r.c, r]));
  const out = rows.map((r) => {
    const lines = (r.lines as { productCode: string; serial: string | null; qty: string; value: string }[]).map((l) => ({ ...l, name: nm.get(l.productCode) ?? l.productCode, uom: info.get(l.productCode)?.u ?? null, spec: info.get(l.productCode)?.s ?? null }));
    const x = m.get(r.id);
    return { ...r, lines, docNo: x?.doc_no ?? null, warehouseName: x?.wh ?? '', createdByName: x?.who ?? null, value: lines.reduce((s, l) => s.plus(l.value), new Decimal(0)).toFixed(0) };
  });
  const t = q?.trim().toLowerCase();
  return t ? out.filter((r) => [r.docNo, r.reason, r.warehouseName, r.createdByName, ...r.lines.flatMap((l) => [l.productCode, l.name, l.serial, l.spec])].some((v) => v?.toLowerCase().includes(t))) : out;
}
