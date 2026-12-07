/**
 * T04 / QT-09 — chuyển kho. Mọi biến động kho qua bộ ghi sổ (chứng từ TRF).
 * - Cùng chi nhánh: một chứng từ (xuất kho đi, nhập kho đến), xong ngay.
 * - Khác chi nhánh: chứng từ xuất (kho đi → kho Đang chuyển của bên nhận); bên nhận quét nhận → chứng từ nhận.
 *   Xe/pin sang Mã đại lý khác: phải làm Điều chuyển trên DMS; điểm nhận chỉ bán khi DMS đã duyệt (T08 kiểm khi bán).
 */
import { and, desc, eq, inArray, or } from 'drizzle-orm';
import { documents, transfers, type Db, type Tx } from '@vin/db';
import { Decimal, type CreateTransfer } from '@vin/shared';
import { DomainError } from '../../../common/domain-error.js';
import { syncAlerts } from '../../alerts/index.js';
import type { PostingEngine, StockLine } from '../../ledger/index.js';
import { audit } from '../../platform/index.js';
import { stuckTransfers } from './inventory-rules.js';
import { issueLines, lockStocks, transitWarehouse, warehouseOf, whereIsSerial } from './stock.service.js';

export interface TransferLineSaved {
  itemKind: string;
  productCode: string;
  serial: string | null;
  qty: string;
  value: string;
}

const TRANSFER_ALERTS = ['TRANSFER_STUCK'] as const;

/** Cảnh báo phiếu chuyển kẹt của chi nhánh nhận. */
export async function syncTransferAlerts(tx: Tx, branchId: string, now: Date) {
  const rows = await tx
    .select({ id: transfers.id, createdAt: transfers.createdAt, toBranchId: transfers.toBranchId, docNo: documents.docNo })
    .from(transfers)
    .innerJoin(documents, eq(documents.id, transfers.shipDocId))
    .where(and(eq(transfers.toBranchId, branchId), eq(transfers.status, 'in_transit')));
  await syncAlerts(tx, { branchId, codes: TRANSFER_ALERTS, current: stuckTransfers(rows, branchId, now), now, resolvedBy: 'tự động (đã nhận hàng chuyển)' });
}

export async function createTransfer(
  db: Db,
  engine: PostingEngine,
  p: { id: string; branchId: string; dto: CreateTransfer; userId: string; actor: string; now: Date },
) {
  return db.transaction(async (tx) => {
    const old = await tx.query.transfers.findFirst({ where: eq(transfers.id, p.id) });
    if (old) return { transfer: old, duplicate: true };

    const from = await warehouseOf(tx, p.dto.fromWarehouseId);
    const to = await warehouseOf(tx, p.dto.toWarehouseId);
    if (from.branchId !== p.branchId) throw new DomainError('TRANSFER_WRONG_BRANCH', 'Chỉ chuyển hàng từ kho của chi nhánh đang chọn.', 403);
    if (from.companyId !== to.companyId) throw new DomainError('TRANSFER_OTHER_COMPANY', 'Không chuyển sang công ty khác.');
    if (from.id === to.id) throw new DomainError('TRANSFER_SAME_WAREHOUSE', 'Kho đi và kho đến trùng nhau.');
    if (from.kind === 'in_transit' || to.kind === 'in_transit') throw new DomainError('TRANSFER_TRANSIT', 'Không chuyển tay vào/ra kho Đang chuyển.');
    const cross = from.branchId !== to.branchId;
    const target = cross ? await transitWarehouse(tx, to.branchId) : to.id;

    const out: StockLine[] = [];
    const inn: StockLine[] = [];
    const saved: TransferLineSaved[] = [];
    const seenSerial = new Set<string>();
    await lockStocks(tx, from.id, p.dto.lines.flatMap((l) => ('productCode' in l ? [l.productCode] : [])));
    for (const l of p.dto.lines) {
      if ('serial' in l) {
        const serial = l.serial.toUpperCase();
        if (seenSerial.has(serial)) throw new DomainError('TRANSFER_DUP_SERIAL', `${serial} quét 2 lần trên phiếu.`);
        seenSerial.add(serial);
        const at = await whereIsSerial(tx, serial);
        if (!at || at.warehouseId !== from.id) throw new DomainError('SERIAL_NOT_IN_WAREHOUSE', `${serial} không có trong ${from.name}.`);
        out.push({ warehouseId: from.id, itemKind: at.itemKind, productCode: at.productCode, serial, qty: new Decimal(-1), value: at.value.neg() });
        inn.push({ warehouseId: target, itemKind: at.itemKind, productCode: at.productCode, serial, qty: new Decimal(1), value: at.value });
        saved.push({ itemKind: at.itemKind, productCode: at.productCode, serial, qty: '1', value: at.value.toFixed(0) });
      } else {
        const qty = new Decimal(l.qty);
        if (qty.lte(0)) throw new DomainError('VALIDATION_FAILED', 'Số lượng phải lớn hơn 0.');
        const r = await issueLines(tx, from.id, l.productCode, qty);
        out.push(...r.lines);
        inn.push({ warehouseId: target, itemKind: r.itemKind, productCode: l.productCode, qty, value: r.value });
        saved.push({ itemKind: r.itemKind, productCode: l.productCode, serial: null, qty: qty.toString(), value: r.value.toFixed(0) });
      }
    }
    const needsDms = cross && from.dealerCode !== to.dealerCode && saved.some((s) => s.serial);

    // Phiếu trước (để chứng từ trỏ được), rồi chứng từ.
    const [t] = await tx
      .insert(transfers)
      .values({
        id: p.id,
        fromBranchId: from.branchId,
        toBranchId: to.branchId,
        fromWarehouseId: from.id,
        toWarehouseId: to.id,
        transitWarehouseId: cross ? target : null,
        status: cross ? 'in_transit' : 'received',
        needsDms,
        lines: saved,
        note: p.dto.note ?? null,
        createdBy: p.userId,
        createdAt: p.now,
        ...(cross ? {} : { receivedBy: p.userId, receivedAt: p.now }),
      })
      .returning();
    const doc = await engine.post({ id: p.id, docType: 'TRF', branchId: from.branchId, createdBy: p.userId, stock: [...out, ...inn], money: [], payload: { transferId: p.id, step: 'ship' } }, tx);
    const [done] = await tx
      .update(transfers)
      .set({ shipDocId: doc.doc.id, ...(cross ? {} : { receiveDocId: doc.doc.id }) })
      .where(eq(transfers.id, t!.id))
      .returning();
    await audit(tx, { actor: p.actor, action: 'create', entity: 'transfers', entityId: t!.id, after: { docNo: doc.doc.docNo, lines: saved.length, cross, needsDms } });
    if (cross) await syncTransferAlerts(tx, to.branchId, p.now);
    return { transfer: done!, duplicate: false, docNo: doc.doc.docNo };
  });
}

/**
 * Bên nhận quét nhận. Phải quét đủ serial trên phiếu (xe, pin); phụ tùng nhận đủ một chạm.
 * W18: thiếu xe / pin trên đường → nhận phần đã quét (`partial` + lý do): món thiếu vẫn ở kho "Đang chuyển",
 * phiếu vẫn "đang chuyển" (cảnh báo phiếu kẹt còn đó), quét được món thiếu thì nhận tiếp trên chính phiếu này.
 */
export async function receiveTransfer(
  db: Db,
  engine: PostingEngine,
  p: { transferId: string; key: string; branchId: string; scanned: string[]; partial?: { reason: string }; userId: string; actor: string; now: Date },
) {
  return db.transaction(async (tx) => {
    const [t] = await tx.select().from(transfers).where(eq(transfers.id, p.transferId)).for('update');
    if (!t) throw new DomainError('TRANSFER_NOT_FOUND', 'Không tìm thấy phiếu chuyển.', 404);
    if (t.toBranchId !== p.branchId) throw new DomainError('TRANSFER_WRONG_BRANCH', 'Phiếu này chuyển cho chi nhánh khác.', 403);
    if (t.status === 'received') {
      if (t.receiveKey === p.key) return { transfer: t, duplicate: true };
      throw new DomainError('TRANSFER_ALREADY_RECEIVED', 'Phiếu đã nhận rồi.', 409);
    }
    const [again] = await tx.select({ id: documents.id }).from(documents).where(eq(documents.id, p.key));
    if (again) return { transfer: t, duplicate: true };
    if (t.status !== 'in_transit') throw new DomainError('TRANSFER_NOT_IN_TRANSIT', 'Phiếu không ở trạng thái đang chuyển.');
    const lines = t.lines as TransferLineSaved[];
    // W18: chỉ các serial còn nằm ở kho Đang chuyển (lần nhận trước đã nhận phần còn lại).
    const pending: TransferLineSaved[] = [];
    for (const l of lines) if (l.serial && (await whereIsSerial(tx, l.serial))?.warehouseId === t.transitWarehouseId) pending.push(l);
    const want = pending.map((l) => l.serial!);
    const firstReceipt = !t.receiveDocId;
    const got = new Set(p.scanned.map((s) => s.trim().toUpperCase()));
    const missing = want.filter((s) => !got.has(s));
    const extra = [...got].filter((s) => !want.includes(s));
    if (extra.length || (missing.length && !p.partial)) {
      throw new DomainError(
        'TRANSFER_SCAN_MISMATCH',
        [missing.length ? `Chưa quét: ${missing.join(', ')}` : '', extra.length ? `Không thuộc phiếu: ${extra.join(', ')}` : ''].filter(Boolean).join('. ') +
          (missing.length && !extra.length ? '. Hàng thiếu trên đường: bấm "Nhận phần đã quét" và ghi lý do.' : '.'),
        400,
        missing.length && !extra.length ? { missing } : undefined,
      );
    }
    if (p.partial && missing.length && (p.partial.reason ?? '').trim().length < 5) throw new DomainError('VALIDATION_FAILED', 'Nhận thiếu phải ghi lý do (ít nhất 5 ký tự).');
    const take = [...lines.filter((l) => !l.serial && firstReceipt), ...pending.filter((l) => got.has(l.serial!))];
    if (!take.length) throw new DomainError('TRANSFER_SCAN_MISMATCH', 'Chưa quét món nào của phiếu.');
    const stock: StockLine[] = [];
    for (const l of take) {
      const qty = new Decimal(l.qty);
      const value = new Decimal(l.value);
      const k = l.itemKind as StockLine['itemKind'];
      stock.push({ warehouseId: t.transitWarehouseId!, itemKind: k, productCode: l.productCode, serial: l.serial, qty: qty.neg(), value: value.neg() });
      stock.push({ warehouseId: t.toWarehouseId, itemKind: k, productCode: l.productCode, serial: l.serial, qty, value });
    }
    // Xuất khỏi Đang chuyển trước để serial không có 2 lần trong kho giữa chừng.
    stock.sort((a, b) => Number(!a.qty.isNeg()) - Number(!b.qty.isNeg()));
    const doc = await engine.post({ id: p.key, docType: 'TRF', branchId: t.toBranchId, createdBy: p.userId, stock, money: [], payload: { transferId: t.id, step: 'receive' } }, tx);
    const [done] = await tx
      .update(transfers)
      .set({ status: missing.length ? 'in_transit' : 'received', receiveDocId: doc.doc.id, receiveKey: p.key, receivedBy: p.userId, receivedAt: p.now })
      .where(eq(transfers.id, t.id))
      .returning();
    await audit(tx, { actor: p.actor, action: missing.length ? 'receive_partial' : 'receive', entity: 'transfers', entityId: t.id, after: { docNo: doc.doc.docNo, ...(missing.length ? { missing, reason: p.partial!.reason } : {}) } });
    await syncTransferAlerts(tx, t.toBranchId, p.now);
    return { transfer: done!, duplicate: false, docNo: doc.doc.docNo, missing };
  });
}

/** Phiếu chuyển đi hoặc chuyển đến chi nhánh (mới trước). */
export async function listTransfers(q: Db, branchId: string, status?: 'in_transit' | 'received') {
  const conds = [or(eq(transfers.fromBranchId, branchId), eq(transfers.toBranchId, branchId))!];
  if (status) conds.push(eq(transfers.status, status));
  const rows = await q.select().from(transfers).where(and(...conds)).orderBy(desc(transfers.createdAt)).limit(200);
  const ids = rows.flatMap((r) => [r.shipDocId, r.receiveDocId]).filter((x): x is string => !!x);
  const docs = ids.length ? await q.select({ id: documents.id, docNo: documents.docNo }).from(documents).where(inArray(documents.id, ids)) : [];
  const no = new Map(docs.map((d) => [d.id, d.docNo]));
  const out = [];
  for (const r of rows) {
    // W18: phiếu đã nhận một phần — serial nào đã nhận (không còn ở kho Đang chuyển).
    const received: string[] = [];
    if (r.status === 'in_transit' && r.receiveDocId)
      for (const l of r.lines as TransferLineSaved[]) if (l.serial && (await whereIsSerial(q, l.serial))?.warehouseId !== r.transitWarehouseId) received.push(l.serial);
    out.push({ ...r, shipDocNo: r.shipDocId ? no.get(r.shipDocId) : null, receiveDocNo: r.receiveDocId ? no.get(r.receiveDocId) : null, receivedSerials: received });
  }
  return out;
}
