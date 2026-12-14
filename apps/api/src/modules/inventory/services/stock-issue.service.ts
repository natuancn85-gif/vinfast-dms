/**
 * W28 — Xuất dùng nội bộ (XN) và Xuất hủy (XH), như KiotViet. Trừ kho theo giá vốn bình quân; có lý do và chứng từ tải lên.
 * Xuất hủy cần quyền quản lý (hàng mất giá trị). Mỗi phiếu là một chứng từ ghi sổ; Idempotency-Key = id phiếu.
 */
import { and, desc, eq, sql } from 'drizzle-orm';
import { documents, stockIssues, vehicleSales, type Db } from '@vin/db';
import { Decimal, type StockIssueIn } from '@vin/shared';
import { DomainError } from '../../../common/domain-error.js';
import type { PostingEngine, StockLine } from '../../ledger/index.js';
import { assertApproveLevel } from '../../approvals/index.js';
import { audit } from '../../platform/index.js';
import { issueLines, lockStocks, warehouseOf, whereIsSerial } from './stock.service.js';

/** W40: giá trị (giá vốn) một phiếu xuất dùng nội bộ nhân viên kho tự làm được. */
export const INTERNAL_ISSUE_STAFF_LIMIT = new Decimal(1_000_000);

export async function createStockIssue(db: Db, engine: PostingEngine, p: { id: string; branchId: string; dto: StockIssueIn; canScrap: boolean; userId: string; actor: string; now: Date }) {
  if (p.dto.kind === 'scrap' && !p.canScrap) throw new DomainError('FORBIDDEN', 'Xuất hủy cần quản lý làm.', 403);
  return db.transaction(async (tx) => {
    const [old] = await tx.select().from(stockIssues).where(eq(stockIssues.id, p.id));
    // Kiểm tra 13/12 (vòng 6, lỗi 8): khóa trùng phiếu của chi nhánh khác thì không trả phiếu đó ra.
    if (old && old.branchId !== p.branchId) throw new DomainError('IDEMPOTENCY_CONFLICT', 'Khóa gửi trùng đã dùng cho phiếu khác', 409);
    if (old) {
      // QA 14/12 vòng 2 (lỗi 8): bấm lại sau rớt mạng mà đã sửa kho / loại phiếu / dòng hàng → báo, không trả "đã xuất" như thể theo phiếu mới.
      const sig = (xs: { productCode?: string; serial?: string | null; qty?: string }[]) =>
        xs.map((x) => (x.serial ? `#${x.serial.toUpperCase()}` : `${x.productCode}:${new Decimal(x.qty ?? '0').toString()}`)).sort().join('|');
      const was = (old.lines as { productCode: string; serial: string | null; qty: string }[]) ?? [];
      const want = p.dto.lines.map((l) => ('serial' in l ? { serial: l.serial } : { productCode: l.productCode, qty: l.qty }));
      if (old.warehouseId !== p.dto.warehouseId || old.kind !== p.dto.kind || sig(was) !== sig(want))
        throw new DomainError('IDEMPOTENCY_CONFLICT', 'Lần bấm trước đã ghi phiếu xuất này với kho / hàng khác. Tải lại danh sách phiếu xuất để xem phiếu đã ghi.', 409);
      return { issue: old, duplicate: true };
    }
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
        // W40 (Gemini vòng 3): xe đã ghép số khung cho đơn khách (chưa giao) không được xuất hủy / xuất dùng nội bộ.
        const [held] = await tx.select({ id: vehicleSales.id }).from(vehicleSales).where(and(eq(vehicleSales.vin, serial), eq(vehicleSales.status, 'vin_matched')));
        if (held) throw new DomainError('VIN_RESERVED', `${serial} đã ghép cho đơn bán xe của khách. Bỏ ghép số khung ở đơn trước khi xuất.`);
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
    // W40 (Gemini vòng 8): xuất dùng nội bộ là hàng ra khỏi kho thành chi phí → nhân viên chỉ tự làm phiếu nhỏ, không có xe / pin;
    // lớn hơn thì quản lý làm (như xuất hủy).
    // W40 (Gemini vòng 9, 10): hạn mức tính CỘNG DỒN trong ngày của CẢ CHI NHÁNH (chia nhỏ nhiều phiếu hay nhờ người khác
    // xuất hộ đều không lách được). Quá hạn mức thì quản lý làm.
    if (p.dto.kind === 'internal' && !p.canScrap) {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'issue-internal:' + p.branchId}))`);
      const [today] = (
        await tx.execute<{ s: string }>(sql`
          select coalesce(sum((x->>'value')::numeric), 0)::text s from stock_issues i, jsonb_array_elements(i.lines) x
          where i.branch_id = ${p.branchId} and i.kind = 'internal' and i.cancelled_at is null
            and (i.created_at at time zone 'Asia/Ho_Chi_Minh')::date = (${p.now.toISOString()}::timestamptz at time zone 'Asia/Ho_Chi_Minh')::date`)
      ).rows;
      // W40 (Gemini vòng 11): hàng giá vốn 0đ (quà VinFast, tồn đầu giá 0) không lọt hạn mức: cần quản lý.
      if (value.plus(today?.s ?? '0').gt(INTERNAL_ISSUE_STAFF_LIMIT) || saved.some((x) => x.serial || new Decimal(x.value).isZero()))
        throw new DomainError('INTERNAL_ISSUE_NEEDS_MANAGER', `Xuất dùng nội bộ trong ngày của chi nhánh quá ${INTERNAL_ISSUE_STAFF_LIMIT.toFixed(0)}đ (cộng các phiếu đã làm) hoặc có xe / pin theo số khung, hàng giá vốn 0đ: cần quản lý làm.`, 403);
    }
    // Kiểm tra 13/12 (vòng 1, lỗi 7): quản lý xuất hủy / xuất nội bộ cũng có ngưỡng — tổng giá vốn các phiếu xuất trong ngày của
    // chi nhánh (cộng phiếu này) quá ngưỡng quản lý thì chủ đại lý làm (trước: quản lý xuất hủy bao nhiêu cũng được, kể cả xe).
    if (p.canScrap) {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'issue-internal:' + p.branchId}))`);
      const [day] = (
        await tx.execute<{ s: string }>(sql`
          select coalesce(sum((x->>'value')::numeric), 0)::text s from stock_issues i, jsonb_array_elements(i.lines) x
          where i.branch_id = ${p.branchId} and i.cancelled_at is null
            and (i.created_at at time zone 'Asia/Ho_Chi_Minh')::date = (${p.now.toISOString()}::timestamptz at time zone 'Asia/Ho_Chi_Minh')::date`)
      ).rows;
      await assertApproveLevel(tx, { userId: p.userId, branchId: p.branchId, kind: 'stock_issue', amount: value.plus(day?.s ?? '0') });
    }
    const [row] = await tx
      .insert(stockIssues)
      .values({ id: p.id, branchId: p.branchId, warehouseId: wh.id, kind: p.dto.kind, reason: p.dto.reason, lines: saved, docs: p.dto.docs ?? [], createdBy: p.userId, createdAt: p.now })
      .returning();
    const doc = await engine.post({ id: p.id, docType: p.dto.kind === 'scrap' ? 'XH' : 'XN', branchId: p.branchId, createdBy: p.userId, stock,
        // W40 (kiểm toán Gemini vòng 2): giá trị hàng tồn trên sổ tiền giảm theo (trước đây chỉ sổ kho giảm, sổ tiền giữ nguyên);
        // hàng hủy / dùng nội bộ là chi phí đại lý chịu.
        money: value.isZero() ? [] : [{ account: 'inventory', amount: value.neg(), memo: p.dto.reason }, { account: 'dealer_expense', amount: value, memo: p.dto.reason }],
        payload: { stockIssueId: p.id, reason: p.dto.reason, value: value.toFixed(0) } }, tx);
    const [done] = await tx.update(stockIssues).set({ docId: doc.doc.id }).where(eq(stockIssues.id, row!.id)).returning();
    await audit(tx, { actor: p.actor, action: 'create', entity: 'stock_issues', entityId: p.id, after: { docNo: doc.doc.docNo, kind: p.dto.kind, lines: saved.length, value: value.toFixed(0), reason: p.dto.reason } });
    return { issue: done!, duplicate: false, docNo: doc.doc.docNo, value: value.toFixed(0) };
  });
}

/**
 * W45 (kiểm tra vòng 2, lỗi 4; anh bảo sửa): hủy phiếu xuất dùng nội bộ / xuất hủy = đảo chứng từ, hàng về lại kho theo đúng giá trị đã xuất.
 * Cần quản lý (ô «hủy phiếu xuất»); giá trị vượt ngưỡng quản lý thì chủ đại lý. Phiếu vẫn giữ, chỉ đánh dấu đã hủy.
 */
export async function cancelStockIssue(db: Db, engine: PostingEngine, p: { key: string; issueId: string; branchId: string; reason: string; userId: string; actor: string; now: Date }) {
  return db.transaction(async (tx) => {
    const [i] = await tx.select().from(stockIssues).where(eq(stockIssues.id, p.issueId)).for('update');
    if (!i || i.branchId !== p.branchId) throw new DomainError('NOT_FOUND', 'Không tìm thấy phiếu xuất.', 404);
    if (i.cancelledAt) {
      // QA 14/12 vòng 7 (lỗi 7): chỉ trả "đã hủy" cho chính lần bấm đó (cùng khóa = chứng từ đảo). Người khác bấm hủy sau (lý do khác)
      // trước cũng được báo "đã hủy" như do mình làm: hai người cùng tưởng mình xử lý, lý do thứ hai không được ghi ở đâu.
      const [rev] = i.docId ? await tx.select({ id: documents.id, docNo: documents.docNo }).from(documents).where(eq(documents.reversesId, i.docId)) : [];
      if (!rev || rev.id === p.key) return { issue: i, duplicate: true };
      throw new DomainError('ALREADY_CANCELLED', `Phiếu xuất đã hủy trước đó (chứng từ đảo ${rev.docNo}). Tải lại để xem.`, 409);
    }
    if (!i.docId) throw new DomainError('VALIDATION_FAILED', 'Phiếu chưa ghi sổ, không có gì để hủy.');
    const value = (i.lines as { value: string }[]).reduce((s, x) => s.plus(x.value), new Decimal(0));
    await assertApproveLevel(tx, { userId: p.userId, branchId: p.branchId, kind: 'stock_issue', amount: value });
    const rev = await engine.cancel({ id: p.key, docId: i.docId, reason: p.reason, by: p.userId }, tx);
    const [done] = await tx.update(stockIssues).set({ cancelledAt: p.now, cancelledBy: p.userId, cancelReason: p.reason }).where(eq(stockIssues.id, i.id)).returning();
    await audit(tx, { actor: p.actor, action: 'cancel', entity: 'stock_issues', entityId: i.id, after: { docNo: rev.doc.docNo, value: value.toFixed(0), reason: p.reason } });
    return { issue: done!, duplicate: false, docNo: rev.doc.docNo };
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
