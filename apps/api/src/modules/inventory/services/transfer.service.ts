/**
 * T04 / QT-09 — chuyển kho. Mọi biến động kho qua bộ ghi sổ (chứng từ TRF).
 * - Cùng chi nhánh: một chứng từ (xuất kho đi, nhập kho đến), xong ngay.
 * - Khác chi nhánh: chứng từ xuất (kho đi → kho Đang chuyển của bên nhận); bên nhận quét nhận → chứng từ nhận.
 *   Xe/pin sang Mã đại lý khác: phải làm Điều chuyển trên DMS; điểm nhận chỉ bán khi DMS đã duyệt (T08 kiểm khi bán).
 */
import { and, desc, eq, inArray, or, sql } from 'drizzle-orm';
import { documents, stockLedger, transfers, vehicleSales, type Db, type Tx } from '@vin/db';
import { Decimal, type CreateTransfer } from '@vin/shared';
import { DomainError } from '../../../common/domain-error.js';
import { syncAlerts } from '../../alerts/index.js';
import type { PostingEngine, StockLine } from '../../ledger/index.js';
import { hasBranchPermission } from '../../approvals/index.js';
import { audit, snapshot } from '../../platform/index.js';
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

/** W30: kho nhận: chọn thẳng kho, hoặc chọn chi nhánh nhận → kho cùng loại (Kho xe → Kho xe, Kho phụ tùng → Kho phụ tùng, Kho quà → Kho quà). */
async function targetOf(tx: Tx, from: Awaited<ReturnType<typeof warehouseOf>>, dto: CreateTransfer) {
  if (dto.toWarehouseId) return warehouseOf(tx, dto.toWarehouseId);
  if (!dto.toBranchId) throw new DomainError('VALIDATION_FAILED', 'Chọn chi nhánh nhận.');
  if (from.kind !== 'main' && from.kind !== 'showroom' && from.kind !== 'gift') throw new DomainError('TRANSFER_TRANSIT', 'Chỉ chuyển từ Kho xe, Kho phụ tùng, Kho quà tặng.');
  return warehouseOf(tx, await branchWarehouse(tx, dto.toBranchId, from.kind));
}

/** Xuất các dòng khỏi kho đi (kiểm tồn, serial), trả dòng sổ kho và dòng lưu phiếu. */
async function shipLines(tx: Tx, fromId: string, fromName: string, target: string, lines: CreateTransfer['lines'], cross = true) {
  const out: StockLine[] = [];
  const inn: StockLine[] = [];
  const saved: TransferLineSaved[] = [];
  const seenSerial = new Set<string>();
  await lockStocks(tx, fromId, lines.flatMap((l) => ('productCode' in l ? [l.productCode] : [])));
  for (const l of lines) {
    if ('serial' in l) {
      const serial = l.serial.toUpperCase();
      if (seenSerial.has(serial)) throw new DomainError('TRANSFER_DUP_SERIAL', `${serial} quét 2 lần trên phiếu.`);
      seenSerial.add(serial);
      const at = await whereIsSerial(tx, serial);
      if (!at || at.warehouseId !== fromId) throw new DomainError('SERIAL_NOT_IN_WAREHOUSE', `${serial} không có trong ${fromName}.`);
      // Kiểm tra 13/12 (vòng 2, lỗi 1): xe đã ghép số khung cho đơn khách (chưa giao) không chuyển đi được (như xuất hủy, W40).
      // Kiểm tra 13/12 (vòng 6, lỗi 3): chỉ chặn khi xe rời chi nhánh; xếp lại kho trong cùng chi nhánh (Dọn kho) vẫn được.
      const [held] = cross ? await tx.select({ id: vehicleSales.id }).from(vehicleSales).where(and(eq(vehicleSales.vin, serial), eq(vehicleSales.status, 'vin_matched'))) : [];
      if (held) throw new DomainError('VIN_RESERVED', `${serial} đã ghép cho đơn bán xe của khách. Bỏ ghép số khung ở đơn trước khi chuyển.`);
      out.push({ warehouseId: fromId, itemKind: at.itemKind, productCode: at.productCode, serial, qty: new Decimal(-1), value: at.value.neg() });
      inn.push({ warehouseId: target, itemKind: at.itemKind, productCode: at.productCode, serial, qty: new Decimal(1), value: at.value });
      saved.push({ itemKind: at.itemKind, productCode: at.productCode, serial, qty: '1', value: at.value.toFixed(0) });
    } else {
      const qty = new Decimal(l.qty);
      if (qty.lte(0)) throw new DomainError('VALIDATION_FAILED', 'Số lượng phải lớn hơn 0.');
      const r = await issueLines(tx, fromId, l.productCode, qty);
      out.push(...r.lines);
      inn.push({ warehouseId: target, itemKind: r.itemKind, productCode: l.productCode, qty, value: r.value });
      saved.push({ itemKind: r.itemKind, productCode: l.productCode, serial: null, qty: qty.toString(), value: r.value.toFixed(0) });
    }
  }
  return { out, inn, saved };
}

async function checkReceiver(tx: Tx, receiverId: string | undefined | null, cross: boolean, toBranchId: string) {
  // W28: người nhận phải là tài khoản có quyền ở chi nhánh nhận.
  if (!receiverId) return;
  if (!cross) throw new DomainError('VALIDATION_FAILED', 'Chọn người nhận khi chuyển sang chi nhánh khác.');
  const ok = await tx.execute(sql`select 1 from user_branch_roles where user_id = ${receiverId}::uuid and branch_id = ${toBranchId}::uuid limit 1`);
  if (!ok.rows.length) throw new DomainError('TRANSFER_RECEIVER_INVALID', 'Người nhận không có tài khoản ở chi nhánh nhận.');
}

async function checkPair(p: { branchId: string }, from: Awaited<ReturnType<typeof warehouseOf>>, to: Awaited<ReturnType<typeof warehouseOf>>) {
  if (from.branchId !== p.branchId) throw new DomainError('TRANSFER_WRONG_BRANCH', 'Chỉ chuyển hàng từ kho của chi nhánh đang chọn.', 403);
  if (from.companyId !== to.companyId) throw new DomainError('TRANSFER_OTHER_COMPANY', 'Không chuyển sang công ty khác.');
  if (from.id === to.id) throw new DomainError('TRANSFER_SAME_WAREHOUSE', 'Kho đi và kho đến trùng nhau.');
  if (from.kind === 'in_transit' || to.kind === 'in_transit') throw new DomainError('TRANSFER_TRANSIT', 'Không chuyển tay vào/ra kho Đang chuyển.');
}

/**
 * Xuất kho cho phiếu (mới, hoặc phiếu tạm bấm Hoàn thành): ghi chứng từ TRF, cập nhật phiếu.
 * `existing` = phiếu tạm đang có (cập nhật thay vì thêm).
 */
async function ship(tx: Tx, engine: PostingEngine, p: { id: string; docKey: string; branchId: string; dto: CreateTransfer; userId: string; actor: string; now: Date; existing?: typeof transfers.$inferSelect }) {
  const from = await warehouseOf(tx, p.dto.fromWarehouseId);
  const to = await targetOf(tx, from, p.dto);
  await checkPair(p, from, to);
  const cross = from.branchId !== to.branchId;
  const target = cross ? await transitWarehouse(tx, to.branchId) : to.id;
  // Kiểm tra 13/12 (vòng 7, lỗi 6): xe đã ghép đơn chỉ được xếp lại giữa các kho bán được của chi nhánh; chuyển vào Kho xác thì chặn như chuyển đi nơi khác.
  const { out, inn, saved } = await shipLines(tx, from.id, from.name, target, p.dto.lines, cross || to.kind === 'scrap');
  const needsDms = cross && from.dealerCode !== to.dealerCode && saved.some((s) => s.serial);
  await checkReceiver(tx, p.dto.receiverId, cross, to.branchId);
  const values = {
    fromBranchId: from.branchId,
    toBranchId: to.branchId,
    fromWarehouseId: from.id,
    toWarehouseId: to.id,
    transitWarehouseId: cross ? target : null,
    status: (cross ? 'in_transit' : 'received') as 'in_transit' | 'received',
    needsDms,
    lines: saved,
    draftLines: null,
    note: p.dto.note ?? null,
    receiverId: p.dto.receiverId ?? null,
    docs: p.dto.docs ?? [],
    shippedAt: p.now,
    ...(cross ? {} : { receivedBy: p.userId, receivedAt: p.now }),
  };
  // Phiếu trước (để chứng từ trỏ được), rồi chứng từ.
  const [t] = p.existing
    ? await tx.update(transfers).set(values).where(eq(transfers.id, p.existing.id)).returning()
    : await tx.insert(transfers).values({ id: p.id, ...values, createdBy: p.userId, createdAt: p.now }).returning();
  // W40 (thử tải): chuyển sang chi nhánh khác thì giá trị hàng tồn trong sổ tiền cũng sang chi nhánh nhận (khớp sổ kho).
  const moved = inn.reduce((a, l) => a.plus(l.value), new Decimal(0));
  const money = cross && !moved.isZero() ? [{ account: 'inventory', amount: moved, branchId: to.branchId, memo: 'Hàng chuyển đến' }, { account: 'inventory', amount: moved.neg(), branchId: from.branchId, memo: 'Hàng chuyển đi' }] : [];
  const doc = await engine.post({ id: p.docKey, docType: 'TRF', branchId: from.branchId, createdBy: p.userId, stock: [...out, ...inn], money, payload: { transferId: t!.id, step: 'ship' } }, tx);
  const [done] = await tx
    .update(transfers)
    .set({ shipDocId: doc.doc.id, ...(cross ? {} : { receiveDocId: doc.doc.id }) })
    .where(eq(transfers.id, t!.id))
    .returning();
  await audit(tx, { actor: p.actor, action: p.existing ? 'complete_draft' : 'create', entity: 'transfers', entityId: t!.id, after: { docNo: doc.doc.docNo, lines: saved.length, cross, needsDms } });
  if (cross) await syncTransferAlerts(tx, to.branchId, p.now);
  return { transfer: done!, duplicate: false, docNo: doc.doc.docNo };
}

/** W30: phiếu tạm: lưu dòng, kho đi, chi nhánh nhận; chưa xuất kho (như "Lưu tạm" KiotViet). */
async function draftValues(tx: Tx, p: { branchId: string; dto: CreateTransfer }) {
  const from = await warehouseOf(tx, p.dto.fromWarehouseId);
  const to = await targetOf(tx, from, p.dto);
  await checkPair(p, from, to);
  await checkReceiver(tx, p.dto.receiverId, from.branchId !== to.branchId, to.branchId);
  return {
    fromBranchId: from.branchId,
    toBranchId: to.branchId,
    fromWarehouseId: from.id,
    toWarehouseId: to.id,
    status: 'draft' as const,
    lines: [],
    draftLines: p.dto.lines,
    note: p.dto.note ?? null,
    receiverId: p.dto.receiverId ?? null,
    docs: p.dto.docs ?? [],
  };
}

/** QA 14/12 vòng 3–4: chữ ký nội dung phiếu chuyển (số khung / mã + số lượng) để so lần bấm lại cùng khóa. */
function transferSig(xs: readonly ({ serial?: string | null; productCode?: string; qty?: string })[]) {
  const m = new Map<string, Decimal>();
  for (const x of xs) {
    const k = x.serial ? `S:${x.serial.trim().toUpperCase()}` : `P:${x.productCode}`;
    m.set(k, (m.get(k) ?? new Decimal(0)).plus(x.serial ? 1 : (x.qty ?? '0')));
  }
  return [...m].map(([k, q]) => `${k}:${q.toString()}`).sort().join('|');
}

export async function createTransfer(
  db: Db,
  engine: PostingEngine,
  p: { id: string; branchId: string; dto: CreateTransfer; userId: string; actor: string; now: Date },
) {
  return db.transaction(async (tx) => {
    const old = await tx.query.transfers.findFirst({ where: eq(transfers.id, p.id) });
    // Kiểm tra 13/12 (vòng 6, lỗi 8): khóa trùng phiếu của chi nhánh khác thì không trả phiếu đó ra.
    if (old && old.fromBranchId !== p.branchId) throw new DomainError('IDEMPOTENCY_CONFLICT', 'Khóa gửi trùng đã dùng cho phiếu khác', 409);
    if (old) {
      // QA 14/12 vòng 3 (lỗi 8): bấm lại cùng khóa mà đã sửa kho / hàng / số lượng → báo, không trả phiếu cũ như đã chuyển theo số mới.
      const saved = (old.status === 'draft' ? old.draftLines : old.lines) as { serial?: string | null; productCode?: string; qty?: string }[];
      if (old.fromWarehouseId !== p.dto.fromWarehouseId || transferSig(saved ?? []) !== transferSig(p.dto.lines))
        throw new DomainError('IDEMPOTENCY_CONFLICT', `Lần bấm trước đã ghi phiếu chuyển ${old.code} với nội dung khác. Mở phiếu đó để kiểm tra.`, 409);
      // QA 14/12 vòng 6 (lỗi 9): cùng hàng nhưng đã đổi kho / chi nhánh NHẬN → báo (trước trả "đã chuyển": hàng đang đi về chi nhánh cũ,
      // chi nhánh mới chờ mãi không thấy phiếu).
      if ((p.dto.toWarehouseId && old.toWarehouseId !== p.dto.toWarehouseId) || (p.dto.toBranchId && old.toBranchId !== p.dto.toBranchId))
        throw new DomainError('IDEMPOTENCY_CONFLICT', `Lần bấm trước đã ghi phiếu chuyển ${old.code} tới kho / chi nhánh khác. Mở phiếu đó để kiểm tra; sai thì hủy phiếu rồi lập lại.`, 409);
      return { transfer: old, duplicate: true };
    }
    if (p.dto.draft) {
      const [t] = await tx.insert(transfers).values({ id: p.id, ...(await draftValues(tx, p)), createdBy: p.userId, createdAt: p.now }).returning();
      await audit(tx, { actor: p.actor, action: 'create_draft', entity: 'transfers', entityId: t!.id, after: { lines: p.dto.lines.length } });
      return { transfer: t!, duplicate: false, docNo: null };
    }
    return ship(tx, engine, { ...p, docKey: p.id });
  });
}

async function lockDraft(tx: Tx, id: string, branchId: string) {
  const [t] = await tx.select().from(transfers).where(eq(transfers.id, id)).for('update');
  if (!t) throw new DomainError('TRANSFER_NOT_FOUND', 'Không tìm thấy phiếu chuyển.', 404);
  if (t.fromBranchId !== branchId) throw new DomainError('TRANSFER_WRONG_BRANCH', 'Phiếu tạm của chi nhánh khác.', 403);
  return t;
}

/** W30: sửa phiếu tạm. */
export async function updateDraft(db: Db, p: { id: string; branchId: string; dto: CreateTransfer; actor: string }) {
  return db.transaction(async (tx) => {
    const t = await lockDraft(tx, p.id, p.branchId);
    if (t.status !== 'draft') throw new DomainError('TRANSFER_NOT_DRAFT', 'Phiếu đã chuyển, không sửa được.', 409);
    const [u] = await tx.update(transfers).set(await draftValues(tx, p)).where(eq(transfers.id, p.id)).returning();
    await audit(tx, { actor: p.actor, action: 'update_draft', entity: 'transfers', entityId: p.id, before: snapshot(t), after: snapshot(u) });
    return u!;
  });
}

/** W30: phiếu tạm → Hoàn thành (xuất kho). Gửi kèm nội dung đang sửa trên màn (lưu luôn). `key` = khóa chứng từ xuất. */
export async function completeDraft(db: Db, engine: PostingEngine, p: { id: string; key: string; branchId: string; dto: CreateTransfer; userId: string; actor: string; now: Date }) {
  return db.transaction(async (tx) => {
    const t = await lockDraft(tx, p.id, p.branchId);
    if (t.status !== 'draft') {
      if (t.shipDocId === p.key) {
        // QA 14/12 vòng 4 (lỗi 6): bấm Hoàn thành lại cùng khóa mà đã sửa dòng trên màn → báo, không trả "đã chuyển" theo dòng cũ.
        // QA 14/12 vòng 6 (lỗi 9): cả kho xuất / kho, chi nhánh nhận.
        if (t.fromWarehouseId !== p.dto.fromWarehouseId || (p.dto.toWarehouseId && t.toWarehouseId !== p.dto.toWarehouseId) || (p.dto.toBranchId && t.toBranchId !== p.dto.toBranchId))
          throw new DomainError('IDEMPOTENCY_CONFLICT', `Lần bấm trước đã chuyển phiếu ${t.code} từ / tới kho khác. Tải lại phiếu để xem.`, 409);
        if (transferSig(t.lines as TransferLineSaved[]) !== transferSig(p.dto.lines)) throw new DomainError('IDEMPOTENCY_CONFLICT', `Lần bấm trước đã chuyển phiếu ${t.code} với dòng khác. Tải lại phiếu để xem.`, 409);
        return { transfer: t, duplicate: true, docNo: null };
      }
      throw new DomainError('TRANSFER_NOT_DRAFT', 'Phiếu đã chuyển rồi.', 409);
    }
    return ship(tx, engine, { ...p, docKey: p.key, existing: t });
  });
}

/** W30: hủy phiếu tạm (chưa xuất kho nên không có chứng từ phải đảo). */
export async function cancelDraft(db: Db, p: { id: string; branchId: string; actor: string }) {
  return db.transaction(async (tx) => {
    const t = await lockDraft(tx, p.id, p.branchId);
    if (t.status !== 'draft') throw new DomainError('TRANSFER_NOT_DRAFT', 'Chỉ hủy được phiếu tạm.', 409);
    const [u] = await tx.update(transfers).set({ status: 'cancelled' }).where(eq(transfers.id, p.id)).returning();
    await audit(tx, { actor: p.actor, action: 'cancel_draft', entity: 'transfers', entityId: p.id, before: snapshot(t), after: { status: 'cancelled' } });
    return u!;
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
  // eslint-disable-next-line complexity -- nợ kỹ thuật W51 (docs/no-ky-thuat.md)
  return db.transaction(async (tx) => {
    const [t] = await tx.select().from(transfers).where(eq(transfers.id, p.transferId)).for('update');
    if (!t) throw new DomainError('TRANSFER_NOT_FOUND', 'Không tìm thấy phiếu chuyển.', 404);
    if (t.toBranchId !== p.branchId) throw new DomainError('TRANSFER_WRONG_BRANCH', 'Phiếu này chuyển cho chi nhánh khác.', 403);
    // QA 14/12 vòng 4 (lỗi 4): lần nhận gửi lại cùng khóa (hàng đợi khi mất mạng thay nội dung mới cùng khóa) mà đã quét thêm / sửa số nhận
    // → báo, không trả "đã nhận" cho phần quét sau (trước: phần quét sau không được ghi, màn vẫn báo xong).
    const sameReceive = async () => {
      const got = await tx.select({ serial: stockLedger.serial, code: stockLedger.productCode, qty: stockLedger.qty }).from(stockLedger).where(and(eq(stockLedger.docId, p.key), eq(stockLedger.warehouseId, t.toWarehouseId), sql`${stockLedger.qty} > 0`));
      const had = new Set(got.filter((g) => g.serial).map((g) => g.serial!));
      const want = new Set(p.scanned.map((x) => x.trim().toUpperCase()));
      const partsOk = !p.parts || Object.entries(p.parts).every(([c, q]) => got.filter((g) => !g.serial && g.code === c).reduce((a, g) => a.plus(g.qty), new Decimal(0)).eq(q));
      if (had.size !== want.size || [...want].some((x) => !had.has(x)) || !partsOk)
        throw new DomainError('IDEMPOTENCY_CONFLICT', 'Lần bấm trước đã nhận phiếu này với danh sách khác (trước khi quét thêm / sửa số). Tải lại phiếu để xem phần đã nhận, phần còn lại nhận tiếp.', 409);
    };
    if (t.status === 'received') {
      if (t.receiveKey === p.key) {
        await sameReceive();
        return { transfer: t, duplicate: true };
      }
      throw new DomainError('TRANSFER_ALREADY_RECEIVED', 'Phiếu đã nhận rồi.', 409);
    }
    const [again] = await tx.select({ id: documents.id }).from(documents).where(eq(documents.id, p.key));
    if (again) {
      await sameReceive();
      return { transfer: t, duplicate: true };
    }
    if (t.status !== 'in_transit') throw new DomainError('TRANSFER_NOT_IN_TRANSIT', 'Phiếu không ở trạng thái đang chuyển.');
    // Kiểm tra 13/12 (vòng 2, lỗi 10): phiếu ghi người nhận thì đúng người đó nhận; người khác phải là quản lý (nhận thay, có ghi lịch sử).
    if (t.receiverId && t.receiverId !== p.userId && !(await hasBranchPermission(tx, p.userId, p.branchId, 'approve.manager')))
      throw new DomainError('TRANSFER_NOT_RECEIVER', 'Phiếu này giao cho người khác nhận. Người nhận ghi trên phiếu hoặc quản lý mới nhận được.', 403);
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

/**
 * Kiểm tra 13/12 (vòng 2, lỗi 3): phiếu đã xuất đi mà hàng không tới (chở thiếu, chuyển nhầm, bên nhận nhận một phần) → bên GỬI
 * đưa phần còn nằm ở kho "Đang chuyển" về lại kho xuất (chứng từ chuyển ngược, giữ nguyên giá vốn). Phiếu đóng lại:
 * "đã nhận" nếu bên nhận đã nhận một phần, "đã hủy" nếu chưa nhận gì. Trước đây phần thiếu kẹt mãi ở "Đang chuyển".
 */
export async function returnTransferRemainder(db: Db, engine: PostingEngine, p: { transferId: string; key: string; branchId: string; reason: string; userId: string; actor: string; now: Date }) {
  return db.transaction(async (tx) => {
    const [t] = await tx.select().from(transfers).where(eq(transfers.id, p.transferId)).for('update');
    if (!t) throw new DomainError('TRANSFER_NOT_FOUND', 'Không tìm thấy phiếu chuyển.', 404);
    if (t.fromBranchId !== p.branchId) throw new DomainError('TRANSFER_WRONG_BRANCH', 'Chỉ chi nhánh gửi mới nhận lại hàng chưa tới.', 403);
    const [again] = await tx.select({ id: documents.id, docNo: documents.docNo, payload: documents.payload }).from(documents).where(eq(documents.id, p.key));
    // QA 14/12 vòng 4 (lỗi 9): khóa đã dùng cho chứng từ khác (không phải "nhận lại hàng" của phiếu này) → báo, không trả như đã nhận lại.
    if (again && ((again.payload as { transferId?: string; step?: string } | null)?.transferId !== t.id || (again.payload as { step?: string } | null)?.step !== 'return'))
      throw new DomainError('IDEMPOTENCY_CONFLICT', 'Khóa gửi trùng đã dùng cho chứng từ khác', 409);
    if (again) return { transfer: t, duplicate: true, docNo: again.docNo };
    if (t.status !== 'in_transit' || !t.transitWarehouseId) throw new DomainError('TRANSFER_NOT_IN_TRANSIT', 'Phiếu không ở trạng thái đang chuyển.');
    if (p.reason.trim().length < 5) throw new DomainError('VALIDATION_FAILED', 'Ghi lý do nhận lại hàng (ít nhất 5 ký tự).');
    const stock: StockLine[] = [];
    const back: string[] = [];
    for (const l of t.lines as TransferLineSaved[]) {
      if (!l.serial || (await whereIsSerial(tx, l.serial))?.warehouseId !== t.transitWarehouseId) continue;
      const k = l.itemKind as StockLine['itemKind'];
      const value = new Decimal(l.value);
      stock.push({ warehouseId: t.transitWarehouseId, itemKind: k, productCode: l.productCode, serial: l.serial, qty: new Decimal(-1), value: value.neg() });
      stock.push({ warehouseId: t.fromWarehouseId, itemKind: k, productCode: l.productCode, serial: l.serial, qty: new Decimal(1), value });
      back.push(l.serial);
    }
    for (const [code, a] of await partsLeftOf(tx, t)) {
      const k = a.itemKind as StockLine['itemKind'];
      stock.push({ warehouseId: t.transitWarehouseId, itemKind: k, productCode: code, serial: null, qty: a.qty.neg(), value: a.value.neg() });
      stock.push({ warehouseId: t.fromWarehouseId, itemKind: k, productCode: code, serial: null, qty: a.qty, value: a.value });
      back.push(`${code} x${a.qty.toString()}`);
    }
    if (!stock.length) throw new DomainError('TRANSFER_NOTHING_LEFT', 'Phiếu không còn món nào ở kho Đang chuyển.');
    stock.sort((a, b) => Number(!a.qty.isNeg()) - Number(!b.qty.isNeg()));
    const doc = await engine.post({ id: p.key, docType: 'TRF', branchId: t.fromBranchId, createdBy: p.userId, stock, money: [], payload: { transferId: t.id, step: 'return', reason: p.reason.trim() } }, tx);
    const [done] = await tx
      .update(transfers)
      .set({ status: t.receiveDocId ? 'received' : 'cancelled' })
      .where(eq(transfers.id, t.id))
      .returning();
    await audit(tx, { actor: p.actor, action: 'return_remainder', entity: 'transfers', entityId: t.id, before: snapshot(t), after: { status: done!.status, docNo: doc.doc.docNo, back, reason: p.reason.trim() } });
    await syncTransferAlerts(tx, t.toBranchId, p.now);
    return { transfer: done!, duplicate: false, docNo: doc.doc.docNo, back };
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
    out.push({ what: 'xe', count: vins.rows.length, docNo: r.docNo ?? undefined });
  }
  if (gifts.rows.length) {
    const r = await createTransfer(db, engine, { id: sub('qua'), branchId: p.branchId, userId: p.userId, actor: p.actor, now: p.now, dto: { fromWarehouseId: main, toWarehouseId: gift, note: 'Xếp quà tặng về Kho quà tặng', lines: gifts.rows.map((g) => ({ productCode: g.product_code, qty: g.qty })) } });
    out.push({ what: 'quà tặng', count: gifts.rows.length, docNo: r.docNo ?? undefined });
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
  // Kiểm tra 13/12 (vòng 6, lỗi 9): chỉ trả tên (không trả tên đăng nhập) — thủ kho gọi được cho chi nhánh bất kỳ.
  const r = await q.execute<{ id: string; name: string }>(sql`
    select distinct u.id, u.full_name as name from users u join user_branch_roles ubr on ubr.user_id = u.id
    where ubr.branch_id = ${branchId}::uuid and u.active order by 2`);
  return r.rows;
}

/**
 * W30 — trang Chuyển hàng như KiotViet: phiếu của các chi nhánh tài khoản được xem. Lọc Chuyển đi, Nhận về (chi nhánh),
 * Trạng thái (Phiếu tạm, Đang chuyển, Đã nhận, Đã hủy), Thời gian theo ngày chuyển hoặc ngày nhận, Tình trạng nhận hàng
 * (khớp / không khớp = đã nhận một phần, còn thiếu). Ô tìm: mã phiếu, mã chứng từ, mã hàng, tên hàng, số khung, ghi chú, người giao / nhận.
 */
export interface TransferQuery {
  branchIds: string[];
  fromBranches?: string[];
  toBranches?: string[];
  statuses?: ('draft' | 'in_transit' | 'received' | 'cancelled')[];
  dateField?: 'ship' | 'receive';
  from?: string;
  to?: string;
  match?: 'ok' | 'mismatch';
  q?: string;
  product?: string;
  limit?: number;
}
export async function searchTransfers(q: Db, p: TransferQuery) {
  const ids = (l: string[]) => sql.join(l.map((x) => sql`${x}::uuid`), sql`, `);
  const conds = [sql`(t.from_branch_id in (${ids(p.branchIds)}) or t.to_branch_id in (${ids(p.branchIds)}))`];
  // Phiếu tạm (kể cả phiếu tạm đã hủy) chỉ bên tạo thấy.
  conds.push(sql`(t.ship_doc_id is not null or t.from_branch_id in (${ids(p.branchIds)}))`);
  // W31: chỉ chuyển giữa các chi nhánh; phiếu xếp kho trong cùng chi nhánh (cũ, hoặc nút Xếp lại kho) không hiện ở đây.
  conds.push(sql`t.from_branch_id <> t.to_branch_id`);
  if (p.fromBranches?.length) conds.push(sql`t.from_branch_id in (${ids(p.fromBranches)})`);
  if (p.toBranches?.length) conds.push(sql`t.to_branch_id in (${ids(p.toBranches)})`);
  if (p.statuses?.length) conds.push(sql`t.status::text in (${sql.join(p.statuses.map((s) => sql`${s}`), sql`, `)})`);
  const col = p.dateField === 'receive' ? sql`t.received_at` : sql`coalesce(t.shipped_at, t.created_at)`;
  if (p.from) conds.push(sql`(${col} at time zone 'Asia/Ho_Chi_Minh')::date >= ${p.from}::date`);
  if (p.to) conds.push(sql`(${col} at time zone 'Asia/Ho_Chi_Minh')::date <= ${p.to}::date`);
  if (p.match === 'mismatch') conds.push(sql`(t.status = 'in_transit' and t.receive_doc_id is not null)`);
  if (p.match === 'ok') conds.push(sql`not (t.status = 'in_transit' and t.receive_doc_id is not null)`);
  const like = (s: string) => `%${s.trim().replace(/[\\%_]/g, (c) => '\\' + c)}%`;
  const lineText = sql`(select string_agg(concat_ws(' ', l->>'productCode', l->>'serial', i.name), ' ') from jsonb_array_elements(case when t.status = 'draft' then coalesce(t.draft_lines, '[]'::jsonb) else t.lines end) l
    left join items i on i.company_id = fb.company_id and i.product_code = coalesce(l->>'productCode', (select su.product_code from serial_units su where su.serial = l->>'serial' limit 1)))`;
  if (p.product?.trim()) conds.push(sql`${lineText} ilike ${like(p.product)}`);
  if (p.q?.trim())
    conds.push(sql`concat_ws(' ', t.code, sd.doc_no, rd.doc_no, t.note, fb.name, tb.name, us.full_name, ur.full_name, ${lineText}) ilike ${like(p.q)}`);
  const r = await q.execute<Record<string, unknown>>(sql`
    select t.id, t.code, t.status::text status, t.created_at, t.shipped_at, t.received_at, t.note, t.needs_dms,
      t.from_branch_id, t.to_branch_id, fb.name from_branch, tb.name to_branch, fw.name from_wh, tw.name to_wh,
      sd.doc_no ship_doc_no, rd.doc_no receive_doc_no, us.full_name sender, ur.full_name receiver,
      (t.status = 'in_transit' and t.receive_doc_id is not null) mismatch,
      (select coalesce(sum((l->>'value')::numeric), 0) from jsonb_array_elements(t.lines) l)::text as value,
      (select coalesce(sum((l->>'qty')::numeric), 0) from jsonb_array_elements(case when t.status = 'draft' then coalesce(t.draft_lines, '[]'::jsonb) else t.lines end) l)::text as qty
    from transfers t
    join branches fb on fb.id = t.from_branch_id join branches tb on tb.id = t.to_branch_id
    join warehouses fw on fw.id = t.from_warehouse_id join warehouses tw on tw.id = t.to_warehouse_id
    left join documents sd on sd.id = t.ship_doc_id left join documents rd on rd.id = t.receive_doc_id and rd.id <> t.ship_doc_id
    left join users us on us.id = t.created_by left join users ur on ur.id = coalesce(t.received_by, t.receiver_id)
    where ${sql.join(conds, sql` and `)}
    order by coalesce(t.shipped_at, t.created_at) desc limit ${Math.min(Math.max(p.limit ?? 500, 1), 1000)}`);
  const rows = r.rows.map((x) => ({
    id: x.id as string,
    code: (x.code as string | null) ?? (x.ship_doc_no as string | null) ?? '',
    status: x.status as 'draft' | 'in_transit' | 'received' | 'cancelled',
    createdAt: x.created_at as string,
    shippedAt: x.shipped_at as string | null,
    receivedAt: x.status === 'received' || x.mismatch ? (x.received_at as string | null) : null,
    fromBranchId: x.from_branch_id as string,
    toBranchId: x.to_branch_id as string,
    fromBranch: x.from_branch as string,
    toBranch: x.to_branch as string,
    fromWarehouse: x.from_wh as string,
    toWarehouse: x.to_wh as string,
    shipDocNo: x.ship_doc_no as string | null,
    receiveDocNo: x.receive_doc_no as string | null,
    sender: x.sender as string | null,
    receiver: x.receiver as string | null,
    note: x.note as string | null,
    needsDms: x.needs_dms as boolean,
    mismatch: !!x.mismatch,
    value: new Decimal((x.value as string) ?? '0').toFixed(0),
    qty: new Decimal((x.qty as string) ?? '0').toString(),
  }));
  const live = rows.filter((x) => x.status !== 'cancelled');
  return { rows, summary: { count: live.length, value: live.reduce((s, x) => s.plus(x.value), new Decimal(0)).toFixed(0), qty: live.reduce((s, x) => s.plus(x.qty), new Decimal(0)).toString() } };
}

/** W30: một phiếu chuyển: dòng hàng (tên, ĐVT, số, giá trị), người, chứng từ; phần nhận thiếu (để nhận tiếp). */
export async function transferDetail(q: Db, id: string, branchIds: string[]) {
  const [t] = await q.select().from(transfers).where(eq(transfers.id, id));
  if (!t || (!branchIds.includes(t.fromBranchId) && !branchIds.includes(t.toBranchId)) || (!t.shipDocId && !branchIds.includes(t.fromBranchId)))
    throw new DomainError('TRANSFER_NOT_FOUND', 'Không tìm thấy phiếu chuyển.', 404);
  const raw = (t.status === 'draft' ? ((t.draftLines ?? []) as CreateTransfer['lines']).map((l) => ('serial' in l ? { serial: l.serial.toUpperCase(), productCode: null, qty: '1', value: null } : { serial: null, productCode: l.productCode, qty: l.qty, value: null })) : (t.lines as TransferLineSaved[]).map((l) => ({ ...l })));
  const serials = raw.filter((l) => l.serial).map((l) => l.serial!);
  const su = serials.length ? await q.execute<{ serial: string; product_code: string }>(sql`select serial, product_code from serial_units where serial in (${sql.join(serials.map((s) => sql`${s}`), sql`, `)})`) : { rows: [] };
  const codeOf = new Map(su.rows.map((r) => [r.serial, r.product_code]));
  const codes = [...new Set(raw.map((l) => l.productCode ?? codeOf.get(l.serial!) ?? '').filter(Boolean))];
  const meta = codes.length
    ? await q.execute<{ product_code: string; name: string; uom: string | null; location: string | null; spec: string | null }>(sql`
        select i.product_code, i.name, i.uom, i.location, nullif(concat_ws(' · ', i.group_name, i.model, i.color, i.brand), '') spec from items i join branches b on b.company_id = i.company_id
        where b.id = ${t.fromBranchId} and i.product_code in (${sql.join(codes.map((c) => sql`${c}`), sql`, `)})`)
    : { rows: [] };
  const m = new Map(meta.rows.map((r) => [r.product_code, r]));
  const lines = raw.map((l) => {
    const code = l.productCode ?? codeOf.get(l.serial!) ?? '';
    return { productCode: code, serial: l.serial, name: m.get(code)?.name ?? code, uom: m.get(code)?.uom ?? null, location: m.get(code)?.location ?? null, spec: m.get(code)?.spec ?? null, qty: l.qty, value: l.value };
  });
  const [extra] = await listTransfersByIds(q, [t]);
  const docNos = await q.execute<{ ship: string | null; recv: string | null }>(sql`select (select doc_no from documents where id = ${t.shipDocId}) ship, (select doc_no from documents where id = ${t.receiveDocId}) recv`);
  return { ...t, ...extra, lines, rawLines: t.lines, draftLines: t.draftLines, shipDocNo: docNos.rows[0]?.ship ?? null, receiveDocNo: docNos.rows[0]?.recv ?? null };
}

async function listTransfersByIds(q: Db, rows: (typeof transfers.$inferSelect)[]) {
  const out = [];
  for (const r of rows) {
    const received: string[] = [];
    if (r.status === 'in_transit' && r.receiveDocId)
      for (const l of r.lines as TransferLineSaved[]) if (l.serial && (await whereIsSerial(q, l.serial))?.warehouseId !== r.transitWarehouseId) received.push(l.serial);
    const partsLeft = r.status === 'in_transit' ? Object.fromEntries([...(await partsLeftOf(q, r))].map(([k, a]) => [k, a.qty.toString()])) : {};
    out.push({ receivedSerials: received, partsLeft, ...(await peopleOf(q, r)) });
  }
  return out;
}

/** W30: tồn theo mã ở kho cùng loại của một chi nhánh (cột "Tồn kho nhận" khi lập phiếu). */
export async function branchStock(q: Db, branchId: string, kind: 'main' | 'showroom' | 'gift', codes: string[]) {
  if (!codes.length) return {};
  const r = await q.execute<{ code: string; n: string }>(sql`
    select sl.product_code code, coalesce(sum(sl.qty), 0)::text n from stock_ledger sl join warehouses w on w.id = sl.warehouse_id
    where w.branch_id = ${branchId}::uuid and w.kind = ${kind} and sl.product_code in (${sql.join(codes.map((c) => sql`${c}`), sql`, `)}) group by 1`);
  return Object.fromEntries(r.rows.map((x) => [x.code, new Decimal(x.n).toString()]));
}
