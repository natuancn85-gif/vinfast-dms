/**
 * T06 / QT-01 — đặt hàng. Phụ tùng: Gợi ý đặt → phiếu → **Tạo file đặt** (Nhập dữ liệu Excel của DMS) → PO tự ghép khi file POSO/DO về.
 * Xe: đặt thẳng trên DMS; PM chỉ có báo cáo Gợi ý đặt xe và theo dõi PO → POSO → DO → nhận.
 */
import { and, asc, desc, eq, gte, inArray, isNotNull, ne, sql } from 'drizzle-orm';
import ExcelJS from 'exceljs';
import { dmsDeliveryOrderLines, dmsMinmax, dmsPosoLines, documents, purchaseOrderLines, purchaseOrders, receiptLines, repairOrderLines, repairOrders, stockLedger, warehouses, type Db, type Tx } from '@vin/db';
import { Decimal, dmsLabel, vnToUtc, type CreatePurchase } from '@vin/shared';
import { DomainError } from '../../../common/domain-error.js';
import { syncAlerts } from '../../alerts/index.js';
import { companyOf, itemInfoOf, itemKindsOf } from '../../catalog/index.js';
import { partsOnHand } from '../../inventory/index.js';
import { audit, snapshot } from '../../platform/index.js';
import { matchPurchaseOrders, PURCHASING_ALERTS, purchasingAlerts, suggest, type PoTrack } from './purchasing-rules.js';

type Q = Db | Tx;

/** Gợi ý đặt phụ tùng: số Min/Max của DMS + tồn thật PM (+ phụ tùng chờ cho LSC: T10). */
export async function suggestions(q: Q, branchId: string) {
  const rows = await q.select().from(dmsMinmax).where(eq(dmsMinmax.branchId, branchId)).orderBy(asc(dmsMinmax.productCode));
  const out = suggest(rows, await partsOnHand(q, branchId), await partsWaitingForRo(q, branchId));
  // W32: gợi ý đủ thông tin hàng (tên danh mục, ĐVT, thông số) để điền phiếu đặt.
  const info = await itemInfoOf(q, await companyOf(q, branchId), out.map((g) => g.productCode));
  return out.map((g) => {
    const i = info.get(g.productCode);
    return { ...g, productName: i?.name ?? g.productName, uom: i?.uom ?? null, spec: i?.spec ?? '', location: i?.location ?? null };
  });
}

/** W22: phụ tùng các lệnh sửa chữa đang mở còn chờ xuất kho (đã có trên lệnh, chưa xuất): tính là đã giữ chỗ khi gợi ý đặt. */
export async function partsWaitingForRo(q: Q, branchId: string) {
  const rows = await q
    .select({ code: repairOrderLines.productCode, n: sql<string>`sum(greatest(${repairOrderLines.qty} - ${repairOrderLines.qtyIssued} + ${repairOrderLines.qtyReturned}, 0))::text` })
    .from(repairOrderLines)
    .innerJoin(repairOrders, eq(repairOrders.id, repairOrderLines.roId))
    .where(and(eq(repairOrders.branchId, branchId), inArray(repairOrders.status, ['draft', 'quoted', 'in_progress']), eq(repairOrderLines.lineType, 'part')))
    .groupBy(repairOrderLines.productCode);
  return new Map(rows.map((r) => [r.code, new Decimal(r.n)] as const).filter(([, n]) => n.gt(0)));
}

/** W22: PO trong file POSO chưa ghép phiếu nào, tạo từ lúc tải file đặt: để chọn (không gõ mã DMS). */
export async function poCandidates(q: Q, branchId: string, id: string) {
  const [o] = await q.select().from(purchaseOrders).where(eq(purchaseOrders.id, id));
  if (!o || o.branchId !== branchId) throw new DomainError('PURCHASE_NOT_FOUND', 'Không tìm thấy phiếu đặt.', 404);
  const rows = await q
    .select()
    .from(dmsPosoLines)
    .where(and(eq(dmsPosoLines.branchId, branchId), sql`not exists (select 1 from ${purchaseOrders} p where p.dms_po_no = ${dmsPosoLines.dmsPoNo})`));
  const by = new Map<string, { dmsPoNo: string; createdAt: Date | null; lines: { productCode: string; qty: number }[] }>();
  for (const r of rows) {
    if (o.exportedAt && r.dmsCreatedAt && r.dmsCreatedAt.getTime() < o.exportedAt.getTime() - 86_400_000) continue;
    const p = by.get(r.dmsPoNo) ?? { dmsPoNo: r.dmsPoNo, createdAt: r.dmsCreatedAt, lines: [] };
    p.lines.push({ productCode: r.productCode, qty: r.qtyOrdered });
    by.set(r.dmsPoNo, p);
  }
  return [...by.values()];
}

/** W22: ghép tay phiếu đặt với số PO của DMS (đã sửa số lượng / bỏ mã trên DMS trước khi gửi nên không tự ghép được). */
export async function linkOrder(db: Db, p: { id: string; branchId: string; dmsPoNo: string; actor: string; now: Date }) {
  return db.transaction(async (tx) => {
    const [o] = await tx.select().from(purchaseOrders).where(eq(purchaseOrders.id, p.id)).for('update');
    if (!o || o.branchId !== p.branchId) throw new DomainError('PURCHASE_NOT_FOUND', 'Không tìm thấy phiếu đặt.', 404);
    if (o.status === 'matched' && o.dmsPoNo === p.dmsPoNo) return { order: o, duplicate: true };
    if (o.status !== 'exported') throw new DomainError('PURCHASE_STATE', 'Chỉ ghép phiếu đã ra file, chưa ghép PO.');
    const [po] = await tx.select({ no: dmsPosoLines.dmsPoNo }).from(dmsPosoLines).where(and(eq(dmsPosoLines.branchId, p.branchId), eq(dmsPosoLines.dmsPoNo, p.dmsPoNo))).limit(1);
    if (!po) throw new DomainError('PO_NOT_IN_DMS', `Chưa thấy PO ${p.dmsPoNo} trong file POSO của chi nhánh: thả file POSO mới rồi ghép.`, 404);
    const [taken] = await tx.select({ id: purchaseOrders.id }).from(purchaseOrders).where(eq(purchaseOrders.dmsPoNo, p.dmsPoNo));
    if (taken) throw new DomainError('PO_TAKEN', `PO ${p.dmsPoNo} đã ghép với phiếu đặt khác.`, 409);
    const [r] = await tx.update(purchaseOrders).set({ status: 'matched', dmsPoNo: p.dmsPoNo, matchedAt: p.now }).where(eq(purchaseOrders.id, o.id)).returning();
    await audit(tx, { actor: p.actor, action: 'link_po', entity: 'purchase_orders', entityId: o.id, after: { dmsPoNo: p.dmsPoNo } });
    await syncPurchasingAlerts(tx, p.branchId, p.now);
    return { order: r!, duplicate: false };
  });
}

export async function createOrder(db: Db, p: { id: string; branchId: string; dto: CreatePurchase; userId: string; actor: string }) {
  return db.transaction(async (tx) => {
    const old = await tx.query.purchaseOrders.findFirst({ where: eq(purchaseOrders.id, p.id) });
    // Kiểm tra 13/12 (vòng 6, lỗi 8): khóa trùng phiếu của chi nhánh khác thì không trả phiếu đó ra.
    if (old && old.branchId !== p.branchId) throw new DomainError('IDEMPOTENCY_CONFLICT', 'Khóa gửi trùng đã dùng cho phiếu khác', 409);
    if (old) {
      // QA 14/12 vòng 5 (lỗi 5): bấm lại cùng khóa (màn giữ một khóa) mà đã sửa mã / số lượng → báo, không trả phiếu cũ như đã lưu số mới.
      const had = await tx.select({ c: purchaseOrderLines.productCode, q: purchaseOrderLines.qty }).from(purchaseOrderLines).where(eq(purchaseOrderLines.orderId, old.id));
      const sig = (xs: { c: string; q: string | number }[]) => xs.map((x) => `${x.c}:${new Decimal(x.q).toString()}`).sort().join('|');
      if (sig(had) !== sig(p.dto.lines.map((l) => ({ c: l.productCode, q: l.qty })))) throw new DomainError('IDEMPOTENCY_CONFLICT', 'Lần bấm trước đã lưu phiếu đặt với dòng khác. Mở phiếu đó để sửa.', 409);
      return { order: old, duplicate: true };
    }
    const codes = [...new Set(p.dto.lines.map((l) => l.productCode))];
    if (codes.length !== p.dto.lines.length) throw new DomainError('PURCHASE_DUP_CODE', 'Một mã chỉ ghi một dòng trên phiếu đặt.');
    const kinds = await itemKindsOf(tx, await companyOf(tx, p.branchId), codes);
    const unknown = codes.filter((c) => !kinds.has(c));
    if (unknown.length) throw new DomainError('ITEM_NOT_FOUND', `Mã chưa có trong danh mục: ${unknown.join(', ')}.`);
    const vehicles = codes.filter((c) => kinds.get(c) === 'vehicle');
    if (vehicles.length) throw new DomainError('PURCHASE_VEHICLE', `Xe đặt thẳng trên DMS (Đơn mua XMĐ, Pin), không qua file: ${vehicles.join(', ')}.`);
    const notVf = codes.filter((c) => kinds.get(c) === 'external' || kinds.get(c) === 'labor');
    if (notVf.length) throw new DomainError('PURCHASE_NOT_VF', `Mã không phải hàng VinFast: ${notVf.join(', ')}.`);
    const [d] = p.dto.desiredDate ? [p.dto.desiredDate.split('-').map(Number)] : [];
    const [o] = await tx
      .insert(purchaseOrders)
      .values({
        id: p.id,
        branchId: p.branchId,
        orderType: p.dto.orderType,
        dmsRoNo: p.dto.dmsRoNo ?? null,
        desiredDate: d ? vnToUtc(d[0]!, d[1]!, d[2]!) : null,
        note: p.dto.note ?? null,
        createdBy: p.userId,
      })
      .returning();
    await tx.insert(purchaseOrderLines).values(p.dto.lines.map((l) => ({ orderId: p.id, productCode: l.productCode, qty: l.qty, suggestedQty: l.suggestedQty ?? null })));
    await audit(tx, { actor: p.actor, action: 'create', entity: 'purchase_orders', entityId: p.id, after: { lines: p.dto.lines.length, orderType: p.dto.orderType } });
    return { order: o!, duplicate: false };
  });
}

async function getOrder(q: Q, id: string, branchId: string) {
  // Kiểm tra 14/12 (vòng 25, lỗi 1): khóa dòng phiếu đặt: "Tải file đặt" và "Hủy phiếu" bấm cùng lúc thì làm lần lượt
  // (trước: phiếu vừa hủy bị lần tải file ghi đè lại thành "chờ ghép PO").
  const [o] = await q.select().from(purchaseOrders).where(eq(purchaseOrders.id, id)).for('update');
  if (!o || o.branchId !== branchId) throw new DomainError('PURCHASE_NOT_FOUND', 'Không tìm thấy phiếu đặt.', 404);
  return o;
}

/** **Tạo file đặt**: đúng mẫu Nhập dữ liệu Excel của DMS (Mã sản phẩm, Số lượng). Lần đầu ra file → phiếu chờ ghép PO. */
export async function exportOrderFile(db: Db, p: { id: string; branchId: string; actor: string; now: Date }) {
  return db.transaction(async (tx) => {
    const o = await getOrder(tx, p.id, p.branchId);
    if (o.status === 'cancelled') throw new DomainError('PURCHASE_CANCELLED', 'Phiếu đã hủy.');
    const lines = await tx.select().from(purchaseOrderLines).where(eq(purchaseOrderLines.orderId, o.id)).orderBy(asc(purchaseOrderLines.productCode));
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Sheet1');
    // Mẫu Nhập dữ liệu Excel của DMS: CHƯA so với file mẫu thật (K: tải mẫu trên DMS rồi so cột).
    ws.addRow([dmsLabel('productCode'), dmsLabel('qty')]);
    for (const l of lines) ws.addRow([l.productCode, l.qty]);
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    if (o.status === 'draft') {
      await tx.update(purchaseOrders).set({ status: 'exported', exportedAt: p.now }).where(eq(purchaseOrders.id, o.id));
      await audit(tx, { actor: p.actor, action: 'export', entity: 'purchase_orders', entityId: o.id });
    }
    return { fileName: `dat-phu-tung-${o.id.slice(0, 8)}.xlsx`, buffer: buf };
  });
}

export async function cancelOrder(db: Db, p: { id: string; branchId: string; reason: string; actor: string; now: Date }) {
  return db.transaction(async (tx) => {
    const o = await getOrder(tx, p.id, p.branchId);
    if (o.status === 'matched') throw new DomainError('PURCHASE_MATCHED', `Phiếu đã có PO ${o.dmsPoNo} trên DMS: hủy trên DMS.`);
    if (o.status === 'cancelled') return o;
    const [r] = await tx.update(purchaseOrders).set({ status: 'cancelled', note: [o.note, `Hủy: ${p.reason}`].filter(Boolean).join(' · ') }).where(eq(purchaseOrders.id, o.id)).returning();
    await audit(tx, { actor: p.actor, action: 'cancel', entity: 'purchase_orders', entityId: o.id, before: snapshot(o), after: { status: 'cancelled', reason: p.reason } });
    await syncPurchasingAlerts(tx, p.branchId, p.now);
    return r!;
  });
}

/** Theo dõi các PO của chi nhánh: đặt → SAP xác nhận → giao (DO) → nhận (PM). */
async function poTracks(q: Q, branchId: string, since: Date): Promise<PoTrack[]> {
  const lines = await q.select().from(dmsPosoLines).where(and(eq(dmsPosoLines.branchId, branchId), gte(dmsPosoLines.updatedAt, since)));
  if (!lines.length) return [];
  const poNos = [...new Set(lines.map((l) => l.dmsPoNo))];
  const delivered = await q
    .select({ po: dmsDeliveryOrderLines.dmsPoNo, code: dmsDeliveryOrderLines.productCode, qty: sql<string>`sum(${dmsDeliveryOrderLines.qtyDelivered})` })
    .from(dmsDeliveryOrderLines)
    .where(inArray(dmsDeliveryOrderLines.dmsPoNo, poNos))
    .groupBy(dmsDeliveryOrderLines.dmsPoNo, dmsDeliveryOrderLines.productCode);
  const received = await q
    .select({ po: dmsDeliveryOrderLines.dmsPoNo, code: dmsDeliveryOrderLines.productCode, qty: sql<string>`sum(${receiptLines.qtyReceived})` })
    .from(receiptLines)
    .innerJoin(dmsDeliveryOrderLines, and(eq(dmsDeliveryOrderLines.dmsDoNo, receiptLines.dmsDoNo), eq(dmsDeliveryOrderLines.lineKey, receiptLines.doLineKey)))
    .where(and(inArray(dmsDeliveryOrderLines.dmsPoNo, poNos), eq(receiptLines.voided, false)))
    .groupBy(dmsDeliveryOrderLines.dmsPoNo, dmsDeliveryOrderLines.productCode);
  const key = (po: string | null, c: string) => `${po}|${c}`;
  const dMap = new Map(delivered.map((d) => [key(d.po, d.code), Number(d.qty)]));
  const rMap = new Map(received.map((r) => [key(r.po, r.code), new Decimal(r.qty)]));
  const by = new Map<string, PoTrack>();
  for (const l of lines) {
    const t = by.get(l.dmsPoNo) ?? { dmsPoNo: l.dmsPoNo, createdAt: l.dmsCreatedAt, desiredDate: l.desiredDate, lines: [] };
    const ex = t.lines.find((x) => x.productCode === l.productCode);
    if (ex) {
      ex.ordered += l.qtyOrdered;
      ex.confirmed = ex.confirmed === null && l.qtyConfirmed === null ? null : (ex.confirmed ?? 0) + (l.qtyConfirmed ?? 0);
    } else {
      t.lines.push({ productCode: l.productCode, ordered: l.qtyOrdered, confirmed: l.qtyConfirmed, delivered: dMap.get(key(l.dmsPoNo, l.productCode)) ?? 0, received: rMap.get(key(l.dmsPoNo, l.productCode)) ?? new Decimal(0) });
    }
    by.set(l.dmsPoNo, t);
  }
  return [...by.values()];
}

/** Ghép phiếu đặt đã ra file với PO của DMS, rồi cập nhật cảnh báo đặt hàng. */
export async function syncPurchasing(tx: Tx, branchId: string, now: Date) {
  const exported = await tx.select().from(purchaseOrders).where(and(eq(purchaseOrders.branchId, branchId), eq(purchaseOrders.status, 'exported')));
  let linked = 0;
  if (exported.length) {
    const lines = await tx.select().from(purchaseOrderLines).where(inArray(purchaseOrderLines.orderId, exported.map((o) => o.id)));
    const posoRows = await tx.select().from(dmsPosoLines).where(eq(dmsPosoLines.branchId, branchId));
    const pos = new Map<string, { dmsPoNo: string; createdAt: Date | null; lines: { productCode: string; qtyOrdered: number }[] }>();
    for (const r of posoRows) {
      const p = pos.get(r.dmsPoNo) ?? { dmsPoNo: r.dmsPoNo, createdAt: r.dmsCreatedAt, lines: [] };
      p.lines.push({ productCode: r.productCode, qtyOrdered: r.qtyOrdered });
      pos.set(r.dmsPoNo, p);
    }
    const taken = await tx.select({ po: purchaseOrders.dmsPoNo }).from(purchaseOrders).where(isNotNull(purchaseOrders.dmsPoNo));
    const m = matchPurchaseOrders(
      exported.map((o) => ({ id: o.id, exportedAt: o.exportedAt!, lines: lines.filter((l) => l.orderId === o.id) })),
      [...pos.values()],
      new Set(taken.map((t) => t.po!)),
    );
    for (const x of m) {
      await tx.update(purchaseOrders).set({ status: 'matched', dmsPoNo: x.dmsPoNo, matchedAt: now }).where(eq(purchaseOrders.id, x.orderId));
      linked++;
    }
  }
  await syncPurchasingAlerts(tx, branchId, now);
  return linked;
}

async function syncPurchasingAlerts(tx: Tx, branchId: string, now: Date) {
  const unmatched = await tx.select({ id: purchaseOrders.id, exportedAt: purchaseOrders.exportedAt }).from(purchaseOrders).where(and(eq(purchaseOrders.branchId, branchId), eq(purchaseOrders.status, 'exported')));
  const pos = await poTracks(tx, branchId, new Date(now.getTime() - 120 * 86_400_000));
  const alerts = purchasingAlerts({ unmatched: unmatched.map((u) => ({ id: u.id, exportedAt: u.exportedAt! })), pos, now });
  await syncAlerts(tx, { branchId, codes: PURCHASING_ALERTS, current: alerts, now, resolvedBy: 'tự động (file POSO / DO)' });
}

/** Phiếu đặt của chi nhánh kèm theo dõi PO. */
export async function listOrders(q: Db, branchId: string, now: Date) {
  const orders = await q.select().from(purchaseOrders).where(and(eq(purchaseOrders.branchId, branchId), ne(purchaseOrders.status, 'cancelled'))).orderBy(desc(purchaseOrders.createdAt)).limit(100);
  const tracks = new Map((await poTracks(q, branchId, new Date(now.getTime() - 120 * 86_400_000))).map((t) => [t.dmsPoNo, t]));
  const lines = orders.length ? await q.select().from(purchaseOrderLines).where(inArray(purchaseOrderLines.orderId, orders.map((o) => o.id))) : [];
  // W32: dòng phiếu đặt kèm thông tin Hàng hóa (tên, ĐVT, thông số) để dễ tìm, dễ nhận biết.
  const codes = [...new Set(lines.map((l) => l.productCode))];
  const info = codes.length
    ? await q.execute<{ c: string; name: string; uom: string | null; spec: string | null }>(sql`
        select i.product_code c, i.name, i.uom, nullif(concat_ws(' · ', i.group_name, i.model, i.color, i.brand), '') spec
        from items i join branches b on b.company_id = i.company_id where b.id = ${branchId} and i.product_code in (${sql.join(codes.map((c) => sql`${c}`), sql`, `)})`)
    : { rows: [] };
  const im = new Map(info.rows.map((r) => [r.c, r]));
  return orders.map((o) => ({
    ...o,
    lines: lines
      .filter((l) => l.orderId === o.id)
      .map((l) => ({ productCode: l.productCode, name: im.get(l.productCode)?.name ?? null, uom: im.get(l.productCode)?.uom ?? null, spec: im.get(l.productCode)?.spec ?? null, qty: l.qty, suggestedQty: l.suggestedQty })),
    tracking: o.dmsPoNo ? (tracks.get(o.dmsPoNo)?.lines.map((l) => ({ ...l, received: l.received.toString() })) ?? null) : null,
  }));
}

/** Báo cáo Gợi ý đặt xe (QT-01): bán 4 và 8 tuần, tồn, đang về — để chốt với quản lý vùng. Đặt thẳng trên DMS. */
export async function vehicleSuggestions(q: Db, branchId: string, now: Date) {
  const w8 = new Date(now.getTime() - 56 * 86_400_000);
  const w4 = new Date(now.getTime() - 28 * 86_400_000);
  const sold = await q
    .select({
      code: stockLedger.productCode,
      // Kiểm tra 14/12 (vòng 22, lỗi 2): chỉ tính chứng từ giao xe (BX) và trừ lại dòng đảo khi nhận lại xe. Trước: cộng mọi dòng xuất
      // (kể cả dòng đảo của phiếu NHẬP đã hủy) và không trừ xe đã nhận lại → "đã bán" cao hơn thật, gợi ý đặt xe dư.
      s8: sql<string>`greatest(0, -sum(${stockLedger.qty}))`,
      s4: sql<string>`greatest(0, -coalesce(sum(${stockLedger.qty}) filter (where ${stockLedger.txnTime} > ${w4}), 0))`,
    })
    .from(stockLedger)
    .innerJoin(documents, eq(documents.id, stockLedger.docId))
    .where(and(eq(stockLedger.branchId, branchId), eq(stockLedger.itemKind, 'vehicle'), gte(stockLedger.txnTime, w8), sql`${documents.docType} = 'BX'`))
    .groupBy(stockLedger.productCode);
  const stock = await q
    .select({ code: stockLedger.productCode, qty: sql<string>`sum(${stockLedger.qty})` })
    .from(stockLedger)
    .innerJoin(warehouses, eq(warehouses.id, stockLedger.warehouseId))
    // Kiểm tra 14/12 (vòng 24, lỗi 1): "tồn" chỉ tính xe bán được, như Tổng quan và Tìm xe (trước: cộng cả xe ở kho Đang chuyển và Kho xác → gợi ý đặt thiếu).
    .where(and(eq(warehouses.branchId, branchId), eq(stockLedger.itemKind, 'vehicle'), sql`${warehouses.kind} not in ('in_transit', 'scrap')`))
    .groupBy(stockLedger.productCode);
  const incoming = await q
    .select({ code: dmsDeliveryOrderLines.productCode, qty: sql<string>`count(*)` })
    .from(dmsDeliveryOrderLines)
    .leftJoin(receiptLines, and(eq(receiptLines.serial, dmsDeliveryOrderLines.vin), eq(receiptLines.voided, false)))
    .where(and(eq(dmsDeliveryOrderLines.branchId, branchId), isNotNull(dmsDeliveryOrderLines.vin), sql`${receiptLines.id} is null`))
    .groupBy(dmsDeliveryOrderLines.productCode);
  const codes = new Set([...sold, ...stock, ...incoming].map((r) => r.code));
  const f = (rows: { code: string }[], c: string, k: string) => Number((rows.find((r) => r.code === c) as Record<string, string> | undefined)?.[k] ?? 0);
  return [...codes]
    .sort()
    .map((c) => ({ productCode: c, sold4w: f(sold, c, 's4'), sold8w: f(sold, c, 's8'), inStock: f(stock, c, 'qty'), incoming: f(incoming, c, 'qty') }))
    .filter((r) => r.sold8w || r.inStock || r.incoming);
}
