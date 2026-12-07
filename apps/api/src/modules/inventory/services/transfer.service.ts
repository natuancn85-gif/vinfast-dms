/**
 * T04 / QT-09 — chuyển kho. Mọi biến động kho qua bộ ghi sổ (chứng từ TRF).
 * - Cùng chi nhánh: một chứng từ (xuất kho đi, nhập kho đến), xong ngay.
 * - Khác chi nhánh: chứng từ xuất (kho đi → kho Đang chuyển của bên nhận); bên nhận quét nhận → chứng từ nhận.
 *   Xe/pin sang Mã đại lý khác: phải làm Điều chuyển trên DMS; điểm nhận chỉ bán khi DMS đã duyệt (T08 kiểm khi bán).
 */
import { and, desc, eq, inArray, or, sql } from 'drizzle-orm';
import { documents, transfers, type Db, type Tx } from '@vin/db';
import { Decimal, type CreateTransfer } from '@vin/shared';
import { DomainError } from '../../../common/domain-error.js';
import { syncAlerts } from '../../alerts/index.js';
import type { PostingEngine, StockLine } from '../../ledger/index.js';
import { audit } from '../../platform/index.js';
import { costOf, stuckTransfers } from './inventory-rules.js';
import { branchWarehouse, issueLines, lockStocks, transitWarehouse, warehouseOf, whereIsSerial } from './stock.service.js';
import { createHash } from 'node:crypto';

export interface TransferLineSaved {
  itemKind: string;
  productCode: string;
  serial: string | null;
  qty: string;
  value: string;
}

const TRANSFER_ALERTS = ['TRANSFER_STUCK'] as const;

/** W23: phụ tùng còn chờ nhận của phiếu chuyển theo mã = đã gửi − đã nhận các lần trước (số lượng, giá trị). */
async function partsLeftOf(q: Db | Tx, t: typeof transfers.$inferSelect) {
    const lines = t.lines as TransferLineSaved[];
    const partsLeft = new Map<string, { itemKind: string; qty: Decimal; value: Decimal }>();
    for (const l of lines.filter((x) => !x.serial)) {
      const a = partsLeft.get(l.productCode) ?? { itemKind: l.itemKind, qty: new Decimal(0), value: new Decimal(0) };
      partsLeft.set(l.productCode, { itemKind: a.itemKind, qty: a.qty.plus(l.qty), value: a.value.plus(l.value) });
    }
    if (partsLeft.size && t.receiveDocId) {
      const done = await q.execute<{ product_code: string; qty: string; value: string }>(sql`
        select sl.product_code, sum(sl.qty)::text as qty, sum(sl.value)::text as value
        from stock_ledger sl join documents d on d.id = sl.doc_id
        where d.payload->>'transferId' = ${t.id} and d.payload->>'step' = 'receive' and d.status <> 'cancelled'
          and sl.warehouse_id = ${t.toWarehouseId} and sl.serial is null
        group by sl.product_code`);
      for (const r of done.rows) {
        const a = partsLeft.get(r.product_code);
        if (a) partsLeft.set(r.product_code, { itemKind: a.itemKind, qty: a.qty.minus(r.qty), value: a.value.minus(r.value) });
      }
    }
    for (const [code, a] of partsLeft) if (a.qty.lte(0)) partsLeft.delete(code);
  return partsLeft;
}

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
    // W28: người nhận phải là tài khoản có quyền ở chi nhánh nhận.
    if (p.dto.receiverId) {
      if (!cross) throw new DomainError('VALIDATION_FAILED', 'Chọn người nhận khi chuyển sang chi nhánh khác.');
      const ok = await tx.execute(sql`select 1 from user_branch_roles where user_id = ${p.dto.receiverId}::uuid and branch_id = ${to.branchId}::uuid limit 1`);
      if (!ok.rows.length) throw new DomainError('TRANSFER_RECEIVER_INVALID', 'Người nhận không có tài khoản ở chi nhánh nhận.');
    }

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
        receiverId: p.dto.receiverId ?? null,
        docs: p.dto.docs ?? [],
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
  p: { transferId: string; key: string; branchId: string; scanned: string[]; partial?: { reason: string }; parts?: Record<string, string>; userId: string; actor: string; now: Date },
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
    // W23: phụ tùng nhận theo số thực nhận, phần thiếu nằm lại kho Đang chuyển, lần sau nhận tiếp. Còn lại = đã gửi − đã nhận các lần trước.
    const partsLeft = await partsLeftOf(tx, t);
    for (const code of Object.keys(p.parts ?? {})) if (!partsLeft.has(code)) throw new DomainError('TRANSFER_SCAN_MISMATCH', `Mã ${code} không còn chờ nhận trên phiếu.`);
    const partsTake: StockLine[] = [];
    const partsShort: string[] = [];
    for (const [code, a] of partsLeft) {
      const want = p.parts?.[code] !== undefined ? new Decimal(p.parts[code]!) : a.qty;
      if (want.gt(a.qty)) throw new DomainError('TRANSFER_PART_OVER', `Mã ${code}: nhận ${want.toString()} nhiều hơn số còn chờ ${a.qty.toString()}.`);
      if (want.lt(a.qty)) partsShort.push(`${code} thiếu ${a.qty.minus(want).toString()}`);
      if (want.lte(0)) continue;
      const value = costOf(want, a.qty, a.value);
      const k = a.itemKind as StockLine['itemKind'];
      partsTake.push({ warehouseId: t.transitWarehouseId!, itemKind: k, productCode: code, serial: null, qty: want.neg(), value: value.neg() });
      partsTake.push({ warehouseId: t.toWarehouseId, itemKind: k, productCode: code, serial: null, qty: want, value });
    }
    const got = new Set(p.scanned.map((s) => s.trim().toUpperCase()));
    const missing = want.filter((s) => !got.has(s));
    const extra = [...got].filter((s) => !want.includes(s));
    if (partsShort.length && !p.partial) throw new DomainError('TRANSFER_SCAN_MISMATCH', `Nhận thiếu phụ tùng: ${partsShort.join(', ')}. Bấm "Nhận phần đã quét" và ghi lý do.`, 400, { missing: partsShort });
    if (extra.length || (missing.length && !p.partial)) {
      throw new DomainError(
        'TRANSFER_SCAN_MISMATCH',
        [missing.length ? `Chưa quét: ${missing.join(', ')}` : '', extra.length ? `Không thuộc phiếu: ${extra.join(', ')}` : ''].filter(Boolean).join('. ') +
          (missing.length && !extra.length ? '. Hàng thiếu trên đường: bấm "Nhận phần đã quét" và ghi lý do.' : '.'),
        400,
        missing.length && !extra.length ? { missing } : undefined,
      );
    }
    if (p.partial && (missing.length || partsShort.length) && (p.partial.reason ?? '').trim().length < 5) throw new DomainError('VALIDATION_FAILED', 'Nhận thiếu phải ghi lý do (ít nhất 5 ký tự).');
    const take = pending.filter((l) => got.has(l.serial!));
    if (!take.length && !partsTake.length) throw new DomainError('TRANSFER_SCAN_MISMATCH', 'Chưa quét món nào của phiếu.');
    const stock: StockLine[] = [...partsTake];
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
      .set({ status: missing.length || partsShort.length ? 'in_transit' : 'received', receiveDocId: doc.doc.id, receiveKey: p.key, receivedBy: p.userId, receivedAt: p.now })
      .where(eq(transfers.id, t.id))
      .returning();
    await audit(tx, { actor: p.actor, action: missing.length || partsShort.length ? 'receive_partial' : 'receive', entity: 'transfers', entityId: t.id, after: { docNo: doc.doc.docNo, ...(missing.length || partsShort.length ? { missing: [...missing, ...partsShort], reason: p.partial!.reason } : {}) } });
    await syncTransferAlerts(tx, t.toBranchId, p.now);
    return { transfer: done!, duplicate: false, docNo: doc.doc.docNo, missing: [...missing, ...partsShort] };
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
    // W23: phụ tùng còn chờ nhận theo mã (đã nhận thiếu lần trước thì còn phần thiếu).
    const partsLeft = r.status === 'in_transit' ? Object.fromEntries([...(await partsLeftOf(q, r))].map(([k, a]) => [k, a.qty.toString()])) : {};
    out.push({ ...r, shipDocNo: r.shipDocId ? no.get(r.shipDocId) : null, receiveDocNo: r.receiveDocId ? no.get(r.receiveDocId) : null, receivedSerials: received, partsLeft, ...(await peopleOf(q, r)) });
  }
  return out;
}

/**
 * W26: xếp hàng về đúng 3 kho của chi nhánh (anh dặn: Kho xe, Kho phụ tùng, Kho quà tặng).
 * Xe đang ở Kho phụ tùng (kho chính cũ) → Kho xe; mã đánh dấu quà tặng đang ở Kho phụ tùng → Kho quà tặng.
 * Mỗi chiều là một phiếu chuyển cùng chi nhánh (chứng từ TRF). Không có gì để chuyển thì thôi.
 */
export async function tidyWarehouses(db: Db, engine: PostingEngine, p: { key: string; branchId: string; userId: string; actor: string; now: Date }) {
  const main = await branchWarehouse(db, p.branchId, 'main');
  const veh = await branchWarehouse(db, p.branchId, 'showroom');
  const gift = await branchWarehouse(db, p.branchId, 'gift');
  const vins = await db.execute<{ serial: string }>(sql`
    select serial from stock_ledger where warehouse_id = ${main} and item_kind = 'vehicle' and serial is not null
    group by serial having sum(qty) > 0 order by serial`);
  const gifts = await db.execute<{ product_code: string; qty: string }>(sql`
    select sl.product_code, sum(sl.qty)::text as qty from stock_ledger sl
    join warehouses w on w.id = sl.warehouse_id join branches b on b.id = w.branch_id
    join items i on i.company_id = b.company_id and i.product_code = sl.product_code and i.is_gift
    where sl.warehouse_id = ${main} and sl.serial is null
    group by sl.product_code having sum(sl.qty) > 0 order by sl.product_code`);
  const sub = (n: string) => {
    const h = createHash('sha256').update(`${p.key}:${n}`).digest('hex');
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
  };
  const out: { what: string; count: number; docNo?: string }[] = [];
  if (vins.rows.length) {
    const r = await createTransfer(db, engine, { id: sub('xe'), branchId: p.branchId, userId: p.userId, actor: p.actor, now: p.now, dto: { fromWarehouseId: main, toWarehouseId: veh, note: 'Xếp xe về Kho xe', lines: vins.rows.map((v) => ({ serial: v.serial })) } });
    out.push({ what: 'xe', count: vins.rows.length, docNo: r.docNo });
  }
  if (gifts.rows.length) {
    const r = await createTransfer(db, engine, { id: sub('qua'), branchId: p.branchId, userId: p.userId, actor: p.actor, now: p.now, dto: { fromWarehouseId: main, toWarehouseId: gift, note: 'Xếp quà tặng về Kho quà tặng', lines: gifts.rows.map((g) => ({ productCode: g.product_code, qty: g.qty })) } });
    out.push({ what: 'quà tặng', count: gifts.rows.length, docNo: r.docNo });
  }
  return { moved: out };
}

/** W28: tên chi nhánh, người giao (tài khoản tạo phiếu), người nhận được chỉ định, người đã nhận. */
async function peopleOf(q: Db, r: typeof transfers.$inferSelect) {
  const x = await q.execute<{ fb: string; tb: string; sender: string | null; receiver: string | null; received: string | null }>(sql`
    select (select name from branches where id = ${r.fromBranchId}) fb, (select name from branches where id = ${r.toBranchId}) tb,
      (select full_name from users where id = ${r.createdBy}) sender, (select full_name from users where id = ${r.receiverId}) receiver,
      (select full_name from users where id = ${r.receivedBy}) received`);
  const v = x.rows[0]!;
  return { fromBranchName: v.fb, toBranchName: v.tb, senderName: v.sender, receiverName: v.receiver, receivedByName: v.received };
}

/** W28: tài khoản ở một chi nhánh (chọn người nhận khi chuyển chi nhánh). */
export async function branchUsers(q: Db, branchId: string) {
  const r = await q.execute<{ id: string; name: string; username: string }>(sql`
    select distinct u.id, u.full_name as name, u.username from users u join user_branch_roles ubr on ubr.user_id = u.id
    where ubr.branch_id = ${branchId}::uuid and u.active order by 2`);
  return r.rows;
}
