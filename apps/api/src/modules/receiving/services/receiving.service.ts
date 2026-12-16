/**
 * T05 — nhận xe (QT-02), nhận phụ tùng/pin/phụ kiện theo DO (QT-03), nhập hàng ngoài.
 * Mọi phiếu nhập là chứng từ GRN qua bộ ghi sổ: Nợ Giá trị hàng tồn / Có Phải trả VinFast (hoặc nhà cung cấp).
 */
import { randomUUID } from 'node:crypto';
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm';
import { isCancelledDo } from '@vin/dms';
import { branches, dmsDeliveryOrderLines, documents, receiptLines, receipts, serialUnits, vehicleSales, type Db, type Tx } from '@vin/db';
import { Decimal, money, moneyFromDb, type ItemKind, type StockItemKind } from '@vin/shared';
import { DomainError } from '../../../common/domain-error.js';
import { ensureSupplierByName, getSupplier, supplierDebt, supplierPartner } from '../../purchasing/index.js';
import { syncAlerts } from '../../alerts/index.js';
import { assertApproveLevel } from '../../approvals/index.js';
import { companyOf, itemInfoOf, itemKindsOf, kindFromDms } from '../../catalog/index.js';
import { lockStocks, stockByLocation, warehouseOf, whereIsSerial } from '../../inventory/index.js';
import type { MoneyLine, PostingEngine, StockLine } from '../../ledger/index.js';
import { audit } from '../../platform/index.js';
import { isVin, planPartsReceipt, RECEIVING_ALERTS, RECEIVING_THRESHOLDS, ReceivingRuleError, receivingAlerts, type DoLine } from './receiving-rules.js';

type Q = Db | Tx;
const VF = 'VinFast';

function rule<T>(f: () => T): T {
  try {
    return f();
  } catch (e) {
    if (e instanceof ReceivingRuleError) throw new DomainError(e.code, e.message);
    throw e;
  }
}

const stockKind = (k: ItemKind | undefined, category: string | null): StockItemKind => {
  const kind = k ?? kindFromDms(category);
  return kind === 'labor' ? 'part' : kind;
};

async function ensureWarehouse(q: Q, warehouseId: string, branchId: string) {
  const wh = await warehouseOf(q, warehouseId);
  if (wh.branchId !== branchId) throw new DomainError('WAREHOUSE_WRONG_BRANCH', 'Chỉ nhập vào kho của chi nhánh đang chọn.', 403);
  if (wh.kind === 'in_transit' || wh.kind === 'scrap') throw new DomainError('WAREHOUSE_NOT_FOR_RECEIPT', `Không nhập hàng mua vào ${wh.name}.`);
  return wh;
}

function moneyLines(total: Decimal, account: 'ap_vf' | 'ap_supplier', partner: string, dmsRef: string | null, memo: string): MoneyLine[] {
  if (total.isZero()) return [];
  return [
    { account: 'inventory', amount: total, dmsRef, memo },
    { account, partner, amount: total.neg(), dmsRef, memo },
  ];
}

// ---------------------------------------------------------------- cảnh báo

export async function syncReceivingAlerts(tx: Tx, branchId: string, now: Date) {
  const [b] = await tx.select().from(branches).where(eq(branches.id, branchId));
  const since = new Date(now.getTime() - 90 * 86_400_000);
  const doLines = await tx
    .select()
    .from(dmsDeliveryOrderLines)
    .where(and(eq(dmsDeliveryOrderLines.branchId, branchId), or(isNull(dmsDeliveryOrderLines.pgiAt), gte(dmsDeliveryOrderLines.pgiAt, since))))
    .orderBy(desc(dmsDeliveryOrderLines.updatedAt));
  const got = await tx
    .select({ l: receiptLines, at: receipts.createdAt })
    .from(receiptLines)
    .innerJoin(receipts, eq(receipts.id, receiptLines.receiptId))
    .where(and(eq(receipts.branchId, branchId), eq(receiptLines.voided, false), or(gte(receipts.createdAt, since), and(eq(receiptLines.stub, true), isNull(receiptLines.stubResolvedAt)))));
  const alerts = receivingAlerts({
    doLines: doLines.map((d) => ({ dmsDoNo: d.dmsDoNo, lineKey: d.lineKey, productCode: d.productCode, vin: d.vin, qtyDelivered: d.qtyDelivered, pgiAt: d.pgiAt, receivedAt: d.receivedAt, wholesalePrice: d.wholesalePrice, cancelled: isCancelledDo(d.dmsStatus) })),
    received: got.map(({ l, at }) => ({
      receiptId: l.receiptId,
      receiptAt: at,
      dmsDoNo: l.dmsDoNo,
      doLineKey: l.doLineKey,
      productCode: l.productCode,
      serial: l.serial,
      qtyExpected: l.qtyExpected === null ? null : new Decimal(l.qtyExpected),
      qtyReceived: new Decimal(l.qtyReceived),
      stub: l.stub,
      stubResolvedAt: l.stubResolvedAt,
      unitCost: l.unitCost,
    })),
    alertsFrom: b!.dmsAlertsFrom,
    now,
  });
  await syncAlerts(tx, { branchId, codes: RECEIVING_ALERTS, current: alerts, now, resolvedBy: 'tự động (nhận hàng / file DO)' });
}

// ---------------------------------------------------------------- xe

/** Quét số khung: xe thuộc DO nào, số máy, pin trên DMS; đã nhận chưa. Xe chưa có trên file DMS → nhận tạm. */
// eslint-disable-next-line complexity -- nợ kỹ thuật W51 (docs/no-ky-thuat.md)
export async function scanVehicle(q: Q, branchId: string, vinRaw: string) {
  const vin = vinRaw.trim().toUpperCase();
  if (!isVin(vin)) throw new DomainError('VIN_INVALID', `${vin} không phải số khung (17 ký tự, không có I, O, Q).`);
  // Bỏ dòng DO đã hủy trên DMS; xe ở nhiều DO thì lấy dòng chưa nhận, mới nhất (W10b).
  const dos = await q.select().from(dmsDeliveryOrderLines).where(eq(dmsDeliveryOrderLines.vin, vin)).orderBy(desc(dmsDeliveryOrderLines.updatedAt));
  const live = dos.filter((x) => !isCancelledDo(x.dmsStatus));
  const d = live.find((x) => !x.receivedAt) ?? live[0];
  const [b] = await q.select({ companyId: branches.companyId }).from(branches).where(eq(branches.id, branchId));
  const [card] = await q.select().from(serialUnits).where(and(eq(serialUnits.companyId, b!.companyId), eq(serialUnits.serial, vin)));
  const inStock = await whereIsSerial(q, vin);
  if (d && d.branchId && d.branchId !== branchId) throw new DomainError('VEH_OTHER_BRANCH', `Xe ${vin} thuộc đơn giao hàng ${d.dmsDoNo} của chi nhánh khác.`);
  const code = d?.productCode ?? card?.productCode ?? null;
  const info = code ? (await itemInfoOf(q, b!.companyId, [code])).get(code) : undefined;
  return {
    uom: info?.uom ?? null,
    spec: info?.spec ?? '',
    vin,
    status: inStock ? ('in_stock' as const) : d ? ('on_do' as const) : ('stub' as const),
    dmsDoNo: d?.dmsDoNo ?? null,
    productCode: d?.productCode ?? card?.productCode ?? null,
    productName: info?.name ?? d?.productName ?? null,
    unitCost: d?.wholesalePrice ?? null,
    engineNo: card?.engineNo ?? null,
    batterySerials: card?.batterySerials ?? [],
  };
}

export interface VehicleIn {
  vin: string;
  engineNo?: string;
  batterySerial?: string;
  /** Xe chưa có trên file DMS: mã sản phẩm theo tem xe (để vào đúng mã). */
  productCode?: string;
  /** W52: giá nhập gõ tay (đồng). Trống = lấy giá sỉ trên DO; không có cả hai thì "nhận tạm". */
  unitCost?: string;
}

/**
 * QA 14/12 vòng 3 (lỗi 5–7): bấm Nhận lại cùng khóa (sau rớt mạng) mà đã sửa hàng, số lượng, giá, xe → báo 409, không trả phiếu cũ
 * như thể đã nhận theo nội dung mới (giá vốn, nợ nhà cung cấp, số xe trong kho lệch với điều người nhập thấy).
 */
async function assertSameReceipt(tx: Tx, old: typeof receipts.$inferSelect, want: { warehouseId: string; sig: (ls: (typeof receiptLines.$inferSelect)[]) => boolean }) {
  const ls = (await tx.select().from(receiptLines).where(eq(receiptLines.receiptId, old.id))).filter((l) => !!old.cancelledAt || !l.voided);
  if (old.warehouseId !== want.warehouseId || !want.sig(ls)) throw new DomainError('IDEMPOTENCY_CONFLICT', 'Lần bấm trước đã ghi phiếu nhập với nội dung khác. Mở phiếu vừa ghi để kiểm tra; sai thì hủy phiếu đó rồi nhập lại.', 409);
}
const qtySig = (xs: { code: string; qty: string | Decimal; cost?: string | Decimal }[]) => {
  const m = new Map<string, Decimal>();
  for (const x of xs) {
    const k = x.cost === undefined ? x.code : `${x.code}@${new Decimal(x.cost).toFixed(0)}`;
    m.set(k, (m.get(k) ?? new Decimal(0)).plus(x.qty));
  }
  return [...m].filter(([, q]) => !q.isZero()).map(([k, q]) => `${k}:${q.toString()}`).sort().join('|');
};

/** Nhận nhiều xe một lần (quét liên tục rồi bấm Nhận). Trả các số DO để xác nhận trên app DMS. */
export async function receiveVehicles(db: Db, engine: PostingEngine, p: { id: string; branchId: string; warehouseId: string; vehicles: VehicleIn[]; userId: string; actor: string; now: Date }) {
  // eslint-disable-next-line complexity -- nợ kỹ thuật W51 (docs/no-ky-thuat.md)
  return db.transaction(async (tx) => {
    // W43 (Gemini vòng 2): hai máy gửi cùng khóa chống trùng → người sau chờ, rồi nhận lại phiếu đã tạo (không lỗi 409).
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'receipt:' + p.id}))`);
    const old = await tx.query.receipts.findFirst({ where: eq(receipts.id, p.id) });
    // Kiểm tra 13/12 (vòng 6, lỗi 8): khóa trùng phiếu của chi nhánh khác thì không trả phiếu đó ra.
    if (old && old.branchId !== p.branchId) throw new DomainError('IDEMPOTENCY_CONFLICT', 'Khóa gửi trùng đã dùng cho phiếu khác', 409);
    if (old) {
      const vins = new Set(p.vehicles.map((v) => v.vin.trim().toUpperCase()));
      await assertSameReceipt(tx, old, { warehouseId: p.warehouseId, sig: (ls) => { const got = new Set(ls.filter((l) => l.itemKind === 'vehicle').map((l) => l.serial ?? '')); return got.size === vins.size && [...vins].every((v) => got.has(v)); } });
      return { receipt: old, duplicate: true, dmsDoNos: [] as string[] };
    }
    await ensureWarehouse(tx, p.warehouseId, p.branchId);
    const stock: StockLine[] = [];
    const lines: (typeof receiptLines.$inferInsert)[] = [];
    let total = new Decimal(0);
    const seen = new Set<string>();
    const dos = new Set<string>();
    // W40 (kiểm toán Gemini vòng 2): hai máy cùng nhận một số khung (khác khóa gửi) → khóa theo số khung, người sau thấy xe đã vào kho.
    for (const vin of [...new Set(p.vehicles.map((v) => v.vin.trim().toUpperCase()))].sort()) await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'vin:' + vin}))`);
    for (const v of p.vehicles) {
      const s = await scanVehicle(tx, p.branchId, v.vin);
      if (seen.has(s.vin)) throw new DomainError('VEH_DUP_SCAN', `Xe ${s.vin} quét 2 lần.`);
      seen.add(s.vin);
      if (s.status === 'in_stock') throw new DomainError('SERIAL_IN_STOCK', `Xe ${s.vin} đã có trong kho.`);
      // W40 (Gemini vòng 9): xe đã nhận ở phiếu còn hiệu lực (rồi bán / xuất đi) không nhận lại — tránh tồn ảo và ghi nợ VinFast hai lần.
      const [got] = await tx
        .select({ docNo: documents.docNo })
        .from(receiptLines)
        .innerJoin(receipts, eq(receipts.id, receiptLines.receiptId))
        .innerJoin(documents, eq(documents.id, receipts.docId))
        .where(and(eq(receiptLines.serial, s.vin), eq(documents.status, 'posted')))
        .limit(1);
      if (got) throw new DomainError('VEH_ALREADY_RECEIVED', `Xe ${s.vin} đã nhận ở phiếu ${got.docNo} (đã bán / xuất). Không nhận lại; xe khách trả thì làm "nhận lại xe" ở đơn bán.`);
      const eng = v.engineNo?.trim().toUpperCase();
      if (eng && s.engineNo && eng !== s.engineNo.toUpperCase()) throw new DomainError('VEH_SERIAL_MISMATCH', `Xe ${s.vin}: số máy ${eng} khác DMS (${s.engineNo}). Không nhận, báo VinFast.`);
      const bat = v.batterySerial?.trim().toUpperCase();
      if (bat && s.batterySerials.length && !s.batterySerials.map((x) => x.toUpperCase()).includes(bat)) throw new DomainError('VEH_SERIAL_MISMATCH', `Xe ${s.vin}: số pin ${bat} khác DMS. Không nhận, báo VinFast.`);
      const productCode = s.productCode ?? v.productCode?.trim();
      if (!productCode) throw new DomainError('VEH_STUB_NEEDS_CODE', `Xe ${s.vin} chưa có trên file DMS: nhập mã sản phẩm theo tem xe để nhận tạm.`);
      // W37: xe nhập tay (chưa có trên DMS) phải chọn đúng một mã xe có trong Hàng hóa.
      if (s.status === 'stub' && !s.productCode) {
        const k = (await itemKindsOf(tx, await companyOf(tx, p.branchId), [productCode])).get(productCode);
        if (k !== 'vehicle') throw new DomainError('VEH_CODE_UNKNOWN', `Mã ${productCode} không phải mã xe trong Hàng hóa. Chọn dòng xe có sẵn hoặc thêm mã xe mới.`);
      }
      // W52 (anh dặn 16/12/2026): giá gõ tay được ưu tiên; file DO chỉ để đối chiếu (lệch thì báo VEH_COST_DIFF).
      const typed = v.unitCost ? money(v.unitCost) : null;
      const cost = typed && typed.gt(0) ? typed : s.status === 'on_do' && s.unitCost ? money(s.unitCost) : new Decimal(0);
      const [d] = s.dmsDoNo ? await tx.select({ lineKey: dmsDeliveryOrderLines.lineKey }).from(dmsDeliveryOrderLines).where(and(eq(dmsDeliveryOrderLines.dmsDoNo, s.dmsDoNo), eq(dmsDeliveryOrderLines.vin, s.vin))) : [];
      stock.push({ warehouseId: p.warehouseId, itemKind: 'vehicle', productCode, serial: s.vin, qty: new Decimal(1), value: cost });
      lines.push({
        receiptId: p.id,
        dmsDoNo: s.dmsDoNo,
        doLineKey: d?.lineKey ?? null,
        productCode,
        itemKind: 'vehicle',
        serial: s.vin,
        qtyExpected: s.status === 'on_do' ? '1' : null,
        qtyReceived: '1',
        unitCost: cost.toFixed(0),
        value: cost.toFixed(0),
        // W40 (Gemini vòng 8): xe có trên DO mà DO chưa có giá sỉ → nhận tạm như xe chưa có DO (chặn giao, tự bổ sung giá vốn khi file DO có giá).
        // W52: xe chưa có trên DMS mà đã gõ giá nhập thì KHÔNG còn "nhận tạm" (giao được ngay); chỉ xe chưa có giá mới nhận tạm.
        stub: cost.isZero(),
        engineNoScanned: eng ?? null,
        batteryScanned: bat ?? null,
      });
      total = total.plus(cost);
      if (s.dmsDoNo) dos.add(s.dmsDoNo);
    }
    const [r] = await tx.insert(receipts).values({ id: p.id, branchId: p.branchId, warehouseId: p.warehouseId, kind: 'do_vehicle', createdBy: p.userId, createdAt: p.now }).returning();
    await tx.insert(receiptLines).values(lines);
    const doc = await engine.post({ id: p.id, docType: 'GRN', branchId: p.branchId, createdBy: p.userId, stock, money: moneyLines(total, 'ap_vf', VF, [...dos].join(',') || null, 'Nhận xe'), payload: { receiptId: p.id } }, tx);
    await tx.update(receipts).set({ docId: doc.doc.id }).where(eq(receipts.id, p.id));
    await audit(tx, { actor: p.actor, action: 'receive', entity: 'receipts', entityId: p.id, after: { docNo: doc.doc.docNo, vehicles: lines.length, stubs: lines.filter((l) => l.stub).length } });
    await syncReceivingAlerts(tx, p.branchId, p.now);
    return { receipt: { ...r!, docId: doc.doc.id }, duplicate: false, docNo: doc.doc.docNo, dmsDoNos: [...dos] };
  });
}

/**
 * Bổ sung giá vốn một xe nhận tạm: chứng từ GRV (Nợ hàng tồn / Có phải trả VinFast), dòng phiếu nhập hết "nhận tạm".
 * Dùng cho file DO về có giá (tự động) và W52: người nhập gõ giá tay.
 */
async function postStubCost(
  tx: Tx,
  engine: PostingEngine,
  p: { id?: string; branchId: string; line: typeof receiptLines.$inferSelect; at: { warehouseId: string; productCode: string; value: Decimal }; productCode: string; cost: Decimal; dmsDoNo: string | null; doLineKey: string | null; userId: string | null; now: Date; memo: string },
) {
  const { line: l, at, cost } = p;
  const stock: StockLine[] = [
    { warehouseId: at.warehouseId, itemKind: 'vehicle', productCode: at.productCode, serial: l.serial, qty: new Decimal(-1), value: at.value.neg() },
    { warehouseId: at.warehouseId, itemKind: 'vehicle', productCode: p.productCode, serial: l.serial, qty: new Decimal(1), value: at.value.plus(cost) },
  ];
  // W43 (Gemini vòng 2): xe nhận tạm đã chuyển sang chi nhánh khác → giá trị hàng tồn ghi ở chi nhánh đang giữ xe
  // (cùng chi nhánh với dòng sổ kho), nợ VinFast vẫn ở chi nhánh nhận xe.
  const wh = await warehouseOf(tx, at.warehouseId);
  const mLines = moneyLines(cost, 'ap_vf', VF, p.dmsDoNo, p.memo).map((m) => (m.account === 'inventory' && wh && wh.branchId !== p.branchId ? { ...m, branchId: wh.branchId } : m));
  const r = await engine.post({ id: p.id ?? randomUUID(), docType: 'GRV', branchId: p.branchId, createdBy: p.userId, stock, money: mLines, payload: { receiptLineId: l.id } }, tx);
  await tx
    .update(receiptLines)
    .set({ dmsDoNo: p.dmsDoNo ?? l.dmsDoNo, doLineKey: p.doLineKey ?? l.doLineKey, qtyExpected: p.dmsDoNo ? '1' : l.qtyExpected, unitCost: cost.toFixed(0), value: cost.toFixed(0), stubResolvedAt: p.now, stubDocId: r.doc.id })
    .where(eq(receiptLines.id, l.id));
  return r.doc;
}

/** File DO mới có số khung của xe nhận tạm → bổ sung giá vốn và phải trả VinFast (chứng từ GRV). */
export async function resolveStubs(tx: Tx, engine: PostingEngine, branchId: string, now: Date) {
  const stubs = await tx
    .select({ l: receiptLines })
    .from(receiptLines)
    .innerJoin(receipts, eq(receipts.id, receiptLines.receiptId))
    .where(and(eq(receipts.branchId, branchId), eq(receiptLines.stub, true), eq(receiptLines.voided, false), isNull(receiptLines.stubResolvedAt), isNotNull(receiptLines.serial)));
  let fixed = 0;
  for (const { l } of stubs) {
    const d = (await tx.select().from(dmsDeliveryOrderLines).where(eq(dmsDeliveryOrderLines.vin, l.serial!)).orderBy(desc(dmsDeliveryOrderLines.updatedAt))).find((x) => !isCancelledDo(x.dmsStatus));
    if (!d) continue;
    const at = await whereIsSerial(tx, l.serial!);
    if (!at) continue; // đã bán trước khi có file: để kế toán xử lý (vẫn báo VEH_STUB_PENDING)
    // W40 (Gemini vòng 4): dòng DO chưa có giá sỉ thì CHƯA chốt (vẫn "nhận tạm", chặn giao xe) — chờ file DO có giá, không chốt giá vốn 0đ.
    if (!d.wholesalePrice || money(d.wholesalePrice).lte(0)) continue;
    await postStubCost(tx, engine, { branchId, line: l, at, productCode: d.productCode, cost: money(d.wholesalePrice), dmsDoNo: d.dmsDoNo, doLineKey: d.lineKey, userId: null, now, memo: `Bổ sung giá vốn xe ${l.serial}` });
    fixed++;
  }
  return fixed;
}

/** W52 (anh dặn 16/12/2026: không phải chờ file DMS): gõ giá nhập cho một xe đang "nhận tạm". File DO về sau chỉ đối chiếu (VEH_COST_DIFF). */
export async function setStubCost(db: Db, engine: PostingEngine, p: { key: string; lineId: string; branchId: string; unitCost: string; userId: string; actor: string; now: Date }) {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({ l: receiptLines, branchId: receipts.branchId, cancelledAt: receipts.cancelledAt })
      .from(receiptLines)
      .innerJoin(receipts, eq(receipts.id, receiptLines.receiptId))
      .where(eq(receiptLines.id, p.lineId))
      .for('update');
    if (!row || row.branchId !== p.branchId || !row.l.serial) throw new DomainError('NOT_FOUND', 'Không tìm thấy xe trên phiếu nhập.', 404);
    const l = row.l;
    // Bấm lại cùng khóa (rớt mạng): trả kết quả cũ, không ghi hai lần.
    if (l.stubDocId === p.key) {
      const [d] = await tx.select({ docNo: documents.docNo }).from(documents).where(eq(documents.id, p.key));
      return { lineId: l.id, serial: l.serial, unitCost: l.unitCost, docNo: d?.docNo ?? null, duplicate: true };
    }
    if (row.cancelledAt || l.voided) throw new DomainError('RECEIPT_CANCELLED', 'Phiếu nhập đã hủy.', 409);
    if (!l.stub || l.stubResolvedAt) throw new DomainError('VEH_COST_ALREADY_SET', `Xe ${l.serial} đã có giá nhập ${moneyFromDb(l.unitCost)?.toFixed(0) ?? 0}đ. Sai giá thì hủy phiếu nhập rồi nhập lại.`, 409);
    const at = await whereIsSerial(tx, l.serial!);
    if (!at) throw new DomainError('RECEIPT_GOODS_MOVED', `Xe ${l.serial} không còn trong kho (đã bán / xuất): báo kế toán xử lý giá vốn.`, 409);
    const cost = money(p.unitCost);
    const doc = await postStubCost(tx, engine, { id: p.key, branchId: p.branchId, line: l, at, productCode: at.productCode, cost, dmsDoNo: null, doLineKey: null, userId: p.userId, now: p.now, memo: `Giá nhập xe ${l.serial} (gõ tay)` });
    await audit(tx, { actor: p.actor, action: 'set_cost', entity: 'receipt_lines', entityId: l.id, after: { serial: l.serial, unitCost: cost.toFixed(0), docNo: doc.docNo } });
    await syncReceivingAlerts(tx, p.branchId, p.now);
    return { lineId: l.id, serial: l.serial, unitCost: cost.toFixed(0), docNo: doc.docNo, duplicate: false };
  });
}

// ---------------------------------------------------------------- phụ tùng, pin, phụ kiện theo DO

/** DO đang về của chi nhánh (trừ dòng xe), kèm đã nhận chưa. */
export async function pendingDos(q: Q, branchId: string) {
  const lines = await q
    .select()
    .from(dmsDeliveryOrderLines)
    .where(and(eq(dmsDeliveryOrderLines.branchId, branchId), isNull(dmsDeliveryOrderLines.vin)))
    .orderBy(asc(dmsDeliveryOrderLines.dmsDoNo), asc(dmsDeliveryOrderLines.lineKey))
    // W40 (Gemini vòng 3): DO đã hủy trên DMS không hiện để nhận.
    .then((ls) => ls.filter((l) => !isCancelledDo(l.dmsStatus)));
  const got = lines.length
    ? await q
        .select({ no: receiptLines.dmsDoNo, key: receiptLines.doLineKey, qty: receiptLines.qtyReceived })
        .from(receiptLines)
        .where(and(inArray(receiptLines.dmsDoNo, [...new Set(lines.map((l) => l.dmsDoNo))]), eq(receiptLines.voided, false)))
    : [];
  const done = new Set(got.map((g) => `${g.no}|${g.key}`));
  // W45 (kiểm tra vòng 2, lỗi 6): số đã nhận theo từng dòng DO, để nhận tiếp phần về sau.
  const gotQty = new Map<string, Decimal>();
  for (const g of got) gotQty.set(`${g.no}|${g.key}`, (gotQty.get(`${g.no}|${g.key}`) ?? new Decimal(0)).plus(g.qty));
  const by = new Map<string, { dmsDoNo: string; pgiAt: Date | null; received: boolean; remaining: boolean; dmsConfirmed: boolean; lines: { qtyReceived: string;  productCode: string; productName: string | null; dmsName: string | null; uom: string | null; spec: string; location: string | null; onHand?: string; qty: number }[] }>();
  // W32: dòng DO hiện đủ thông tin hàng như Hàng hóa (tên, ĐVT, thông số, vị trí) để dễ nhận biết.
  const info = await itemInfoOf(q, await companyOf(q, branchId), lines.map((l) => l.productCode));
  for (const l of lines) {
    const g = by.get(l.dmsDoNo) ?? { dmsDoNo: l.dmsDoNo, pgiAt: l.pgiAt, received: true, remaining: false, dmsConfirmed: true, lines: [] };
    g.received &&= done.has(`${l.dmsDoNo}|${l.lineKey}`);
    const gq = gotQty.get(`${l.dmsDoNo}|${l.lineKey}`) ?? new Decimal(0);
    g.remaining ||= gq.lt(l.qtyDelivered);
    g.dmsConfirmed &&= !!l.receivedAt;
    const i = info.get(l.productCode);
    g.lines.push({ productCode: l.productCode, productName: i?.name ?? l.productName ?? null, dmsName: l.productName, uom: i?.uom ?? null, spec: i?.spec ?? '', location: i?.location ?? null, qty: l.qtyDelivered, qtyReceived: gq.toString() });
    by.set(l.dmsDoNo, g);
  }
  return [...by.values()];
}

/** Nhận một DO phụ tùng: không gửi dòng = **Nhận đủ**; chỉ gửi dòng lệch (số thực nhận + lý do). */
export async function receiveDo(
  db: Db,
  engine: PostingEngine,
  p: { id: string; branchId: string; dmsDoNo: string; warehouseId: string; edits: { productCode: string; qty: string; reason?: string }[]; userId: string; actor: string; now: Date },
) {
  return db.transaction(async (tx) => {
    // W43 (Gemini vòng 2): hai máy gửi cùng khóa chống trùng → người sau chờ, rồi nhận lại phiếu đã tạo (không lỗi 409).
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'receipt:' + p.id}))`);
    const old = await tx.query.receipts.findFirst({ where: eq(receipts.id, p.id) });
    // Kiểm tra 13/12 (vòng 6, lỗi 8): khóa trùng phiếu của chi nhánh khác thì không trả phiếu đó ra.
    if (old && old.branchId !== p.branchId) throw new DomainError('IDEMPOTENCY_CONFLICT', 'Khóa gửi trùng đã dùng cho phiếu khác', 409);
    if (old) {
      await assertSameReceipt(tx, old, {
        warehouseId: p.warehouseId,
        sig: (ls) => ls.every((l) => l.dmsDoNo === p.dmsDoNo) && p.edits.every((e) => ls.filter((l) => l.productCode === e.productCode).reduce((a, l) => a.plus(l.qtyReceived), new Decimal(0)).eq(e.qty)),
      });
      return { receipt: old, duplicate: true };
    }
    const wh = await ensureWarehouse(tx, p.warehouseId, p.branchId);
    // W40 (kiểm toán Gemini vòng 2): hai người cùng bấm Nhận một DO → khóa theo số DO, người sau gặp "đã nhận rồi".
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'do:' + p.dmsDoNo}))`);
    const doLines = await tx
      .select()
      .from(dmsDeliveryOrderLines)
      .where(and(eq(dmsDeliveryOrderLines.dmsDoNo, p.dmsDoNo), eq(dmsDeliveryOrderLines.branchId, p.branchId), isNull(dmsDeliveryOrderLines.vin)));
    if (doLines.length && doLines.every((d) => isCancelledDo(d.dmsStatus))) throw new DomainError('DO_CANCELLED', `Đơn giao hàng ${p.dmsDoNo} đã hủy trên DMS, không nhận vào kho.`, 409);
    if (doLines.some((d) => isCancelledDo(d.dmsStatus))) doLines.splice(0, doLines.length, ...doLines.filter((d) => !isCancelledDo(d.dmsStatus)));
    if (!doLines.length) throw new DomainError('DO_NOT_FOUND', `Chưa có đơn giao hàng ${p.dmsDoNo} của chi nhánh này trong file DMS sáng nay.`, 404);
    // Chỉ tính dòng phụ tùng: DO có cả xe thì nhận xe (quét số khung) không chặn nhận phần phụ tùng.
    // W45 (kiểm tra vòng 2, lỗi 6; anh bảo sửa): DO nhận thiếu thì nhận tiếp được phần về sau. Tính số còn lại của từng dòng DO
    // (trừ các phiếu chưa hủy); hết phần còn lại mới báo "đã nhận rồi".
    const before = await tx
      .select({ key: receiptLines.doLineKey, qty: receiptLines.qtyReceived })
      .from(receiptLines)
      .where(and(eq(receiptLines.dmsDoNo, p.dmsDoNo), isNull(receiptLines.serial), eq(receiptLines.voided, false)));
    const gotByKey = new Map<string, Decimal>();
    for (const x of before) if (x.key) gotByKey.set(x.key, (gotByKey.get(x.key) ?? new Decimal(0)).plus(x.qty));
    const leftOf = (d: { lineKey: string; qtyDelivered: number }) => new Decimal(d.qtyDelivered).minus(gotByKey.get(d.lineKey) ?? 0);
    const open = doLines.filter((d) => leftOf(d).gt(0));
    if (!open.length) throw new DomainError('DO_ALREADY_RECEIVED', `Đơn giao hàng ${p.dmsDoNo} đã nhận đủ rồi.`, 409);

    const asDo: DoLine[] = open.map((d) => ({ dmsDoNo: d.dmsDoNo, lineKey: d.lineKey, productCode: d.productCode, vin: null, qtyDelivered: leftOf(d).toNumber(), pgiAt: d.pgiAt, receivedAt: d.receivedAt }));
    const plan = rule(() => planPartsReceipt(asDo, p.edits.map((e) => ({ productCode: e.productCode, qty: new Decimal(e.qty), reason: e.reason }))));
    const kinds = await itemKindsOf(tx, wh.companyId, [...new Set(doLines.map((d) => d.productCode))]);
    const byKey = new Map(doLines.map((d) => [d.lineKey, d]));
    const stock: StockLine[] = [];
    const lines: (typeof receiptLines.$inferInsert)[] = [];
    let total = new Decimal(0);
    for (const l of plan) {
      const d = byKey.get(l.lineKey)!;
      // Kiểm tra 13/12 (vòng 8, lỗi 1): dòng DO CHƯA có giá (ô giá trống, khác giá 0đ của hàng tặng) thì chưa nhận: nhận sẽ ghi
      // giá vốn 0đ và không ghi nợ VinFast, sau này không có bước nào bổ sung (xe thì có "nhận tạm", phụ tùng thì không).
      if (d.wholesalePrice === null && l.received.gt(0))
        throw new DomainError('DO_LINE_NO_PRICE', `Mã ${d.productCode} trên đơn giao hàng ${p.dmsDoNo} chưa có giá trong file DMS: tải lại file đơn giao hàng có giá rồi nhận (nhận bây giờ sẽ ghi giá vốn 0đ).`, 409);
      const unit = moneyFromDb(d.wholesalePrice) ?? new Decimal(0);
      const value = unit.mul(l.received).toDecimalPlaces(0, Decimal.ROUND_HALF_UP);
      const kind = stockKind(kinds.get(d.productCode), d.category);
      if (!l.received.isZero()) stock.push({ warehouseId: wh.id, itemKind: kind, productCode: d.productCode, qty: l.received, value });
      lines.push({
        receiptId: p.id,
        dmsDoNo: p.dmsDoNo,
        doLineKey: l.lineKey,
        productCode: d.productCode,
        itemKind: kind,
        qtyExpected: l.expected.toString(),
        qtyReceived: l.received.toString(),
        unitCost: unit.toFixed(0),
        value: value.toFixed(0),
        diffReason: l.expected.eq(l.received) ? null : l.reason,
      });
      total = total.plus(value);
    }
    const [r] = await tx.insert(receipts).values({ id: p.id, branchId: p.branchId, warehouseId: wh.id, kind: 'do_parts', createdBy: p.userId, createdAt: p.now }).returning();
    await tx.insert(receiptLines).values(lines);
    let docNo: string | null = null;
    if (stock.length) {
      const doc = await engine.post({ id: p.id, docType: 'GRN', branchId: p.branchId, createdBy: p.userId, stock, money: moneyLines(total, 'ap_vf', VF, p.dmsDoNo, `Nhận DO ${p.dmsDoNo}`), payload: { receiptId: p.id } }, tx);
      await tx.update(receipts).set({ docId: doc.doc.id }).where(eq(receipts.id, p.id));
      docNo = doc.doc.docNo;
    }
    const diffs = lines.filter((l) => l.qtyExpected !== l.qtyReceived).length;
    await audit(tx, { actor: p.actor, action: 'receive', entity: 'receipts', entityId: p.id, after: { dmsDoNo: p.dmsDoNo, docNo, lines: lines.length, diffs } });
    await syncReceivingAlerts(tx, p.branchId, p.now);
    return { receipt: r!, duplicate: false, docNo, diffs };
  });
}

// ---------------------------------------------------------------- hàng ngoài

export async function receiveManual(
  db: Db,
  engine: PostingEngine,
  p: { id: string; branchId: string; warehouseId: string; supplier: string; supplierId?: string; lines: { productCode: string; qty: string; unitCost: string }[]; note?: string; userId: string; actor: string; now: Date },
) {
  return db.transaction(async (tx) => {
    // W43 (Gemini vòng 2): hai máy gửi cùng khóa chống trùng → người sau chờ, rồi nhận lại phiếu đã tạo (không lỗi 409).
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'receipt:' + p.id}))`);
    const old = await tx.query.receipts.findFirst({ where: eq(receipts.id, p.id) });
    // Kiểm tra 13/12 (vòng 6, lỗi 8): khóa trùng phiếu của chi nhánh khác thì không trả phiếu đó ra.
    if (old && old.branchId !== p.branchId) throw new DomainError('IDEMPOTENCY_CONFLICT', 'Khóa gửi trùng đã dùng cho phiếu khác', 409);
    if (old) {
      await assertSameReceipt(tx, old, {
        warehouseId: p.warehouseId,
        sig: (ls) => qtySig(ls.map((l) => ({ code: l.productCode, qty: l.qtyReceived, cost: l.unitCost }))) === qtySig(p.lines.map((l) => ({ code: l.productCode, qty: l.qty, cost: l.unitCost }))),
      });
      // QA 14/12 vòng 6 (lỗi 8): cùng hàng nhưng đã đổi nhà cung cấp → báo (trước trả "đã nhập": công nợ ghi cho NCC cũ, NCC mới không có nợ).
      if (p.supplierId ? old.supplierId !== p.supplierId : (old.supplier ?? '').trim().toLowerCase() !== p.supplier.trim().toLowerCase())
        throw new DomainError('IDEMPOTENCY_CONFLICT', `Lần bấm trước đã ghi phiếu nhập này cho nhà cung cấp ${old.supplier ?? 'khác'}. Mở phiếu vừa ghi để kiểm tra; sai thì hủy phiếu đó rồi nhập lại.`, 409);
      return { receipt: old, duplicate: true };
    }
    const wh = await ensureWarehouse(tx, p.warehouseId, p.branchId);
    // W39: chọn NCC trong danh mục thì tên theo danh mục, công nợ ghi theo NCC (supplier:<id>); không thì như cũ (tên gõ tay).
    // Kiểm tra 13/12 (vòng 2, lỗi 5): không chọn NCC trong danh mục thì tìm / tạo NCC theo tên, công nợ không còn ghi theo tên gõ tay.
    const sup = p.supplierId ? await getSupplier(tx, wh.companyId, p.supplierId) : await ensureSupplierByName(tx, { companyId: wh.companyId, name: p.supplier, branchId: p.branchId, userId: p.userId });
    if (sup && !sup.active) throw new DomainError('SUPPLIER_INACTIVE', `NCC «${sup.name}» đang ngừng hoạt động.`);
    const supplierName = sup?.name ?? p.supplier;
    const partner = sup ? supplierPartner(sup.id) : p.supplier;
    const kinds = await itemKindsOf(tx, wh.companyId, [...new Set(p.lines.map((l) => l.productCode))]);
    const stock: StockLine[] = [];
    const lines: (typeof receiptLines.$inferInsert)[] = [];
    let total = new Decimal(0);
    for (const l of p.lines) {
      const k = kinds.get(l.productCode);
      if (!k) throw new DomainError('ITEM_NOT_FOUND', `Mã ${l.productCode} chưa có trong danh mục. Thêm mã trước.`);
      if (k === 'vehicle' || k === 'battery') throw new DomainError('RECEIPT_USE_DO', `Mã ${l.productCode} là hàng VinFast theo serial: nhận theo đơn giao hàng.`);
      if (k === 'labor') throw new DomainError('RECEIPT_LABOR', `Mã ${l.productCode} là công việc xưởng, không nhập kho.`);
      const qty = new Decimal(l.qty);
      const unit = money(l.unitCost);
      const value = unit.mul(qty).toDecimalPlaces(0, Decimal.ROUND_HALF_UP);
      stock.push({ warehouseId: wh.id, itemKind: k, productCode: l.productCode, qty, value });
      lines.push({ receiptId: p.id, productCode: l.productCode, itemKind: k, qtyReceived: qty.toString(), unitCost: unit.toFixed(0), value: value.toFixed(0) });
      total = total.plus(value);
    }
    const [r] = await tx.insert(receipts).values({ id: p.id, branchId: p.branchId, warehouseId: wh.id, kind: 'manual', supplier: supplierName, supplierId: sup?.id ?? null, note: p.note ?? null, createdBy: p.userId, createdAt: p.now }).returning();
    await tx.insert(receiptLines).values(lines);
    const doc = await engine.post({ id: p.id, docType: 'GRN', branchId: p.branchId, createdBy: p.userId, stock, money: moneyLines(total, 'ap_supplier', partner, null, `Nhập hàng ${supplierName}`), payload: { receiptId: p.id, supplierId: sup?.id ?? null } }, tx);
    await tx.update(receipts).set({ docId: doc.doc.id }).where(eq(receipts.id, p.id));
    await audit(tx, { actor: p.actor, action: 'receive', entity: 'receipts', entityId: p.id, after: { docNo: doc.doc.docNo, supplier: supplierName, lines: lines.length } });
    return { receipt: r!, duplicate: false, docNo: doc.doc.docNo };
  });
}

// ---------------------------------------------------------------- hủy phiếu nhập

/**
 * W45 (kiểm tra vòng 2, lỗi 4; anh bảo sửa): hủy phiếu nhập hàng = đảo chứng từ GRN (hàng ra khỏi kho, công nợ VinFast / NCC giảm lại).
 * Cần quản lý (ô «hủy phiếu nhập»), giá trị vượt ngưỡng quản lý thì chủ đại lý. Hàng đã bán / đã chuyển đi thì không hủy được
 * (bộ ghi sổ chặn tồn âm; xe, pin phải còn ở đúng kho nhập và chưa ghép đơn khách). Phiếu vẫn giữ, dòng đánh dấu `voided`
 * để DO được nhận lại.
 */
export async function cancelReceipt(db: Db, engine: PostingEngine, p: { key: string; receiptId: string; branchId: string; reason: string; userId: string; actor: string; now: Date }) {
  return db.transaction(async (tx) => {
    const [r] = await tx.select().from(receipts).where(eq(receipts.id, p.receiptId)).for('update');
    if (!r || r.branchId !== p.branchId) throw new DomainError('NOT_FOUND', 'Không tìm thấy phiếu nhập.', 404);
    if (r.cancelledAt) {
      // QA 14/12 vòng 7 (lỗi 7): chỉ trả "đã hủy" cho chính lần bấm đó (cùng khóa = chứng từ đảo). Người khác bấm hủy sau (lý do khác)
      // trước cũng được báo "đã hủy" như do mình làm: hai người cùng tưởng mình xử lý, lý do thứ hai không được ghi ở đâu.
      const [rev] = r.docId ? await tx.select({ id: documents.id, docNo: documents.docNo }).from(documents).where(eq(documents.reversesId, r.docId)) : [];
      if (!rev || rev.id === p.key) return { receipt: r, duplicate: true };
      throw new DomainError('ALREADY_CANCELLED', `Phiếu nhập đã hủy trước đó (chứng từ đảo ${rev.docNo}). Tải lại để xem.`, 409);
    }
    const lines = await tx.select().from(receiptLines).where(and(eq(receiptLines.receiptId, r.id), eq(receiptLines.voided, false)));
    for (const l of lines) {
      if (!l.serial) continue;
      const at = await whereIsSerial(tx, l.serial);
      if (!at || at.warehouseId !== r.warehouseId) throw new DomainError('RECEIPT_GOODS_MOVED', `${l.serial} không còn ở kho nhập (đã bán, đã chuyển hoặc đã xuất): không hủy phiếu nhập được.`, 409);
      const [held] = await tx.select({ id: vehicleSales.id }).from(vehicleSales).where(and(eq(vehicleSales.vin, l.serial), eq(vehicleSales.status, 'vin_matched')));
      if (held) throw new DomainError('VIN_RESERVED', `${l.serial} đã ghép cho đơn bán xe của khách. Bỏ ghép số khung ở đơn trước khi hủy phiếu nhập.`, 409);
    }
    // Kiểm tra 13/12 (vòng 14, lỗi 2): bộ ghi sổ chỉ chặn SỐ LƯỢNG âm. Hàng nhập sai giá mà đã xuất bớt theo giá vốn bình quân thì
    // đảo phiếu (rút đúng giá trị lúc nhập) làm GIÁ TRỊ tồn âm hoặc còn giá trị khi hết hàng → giá vốn các lần bán sau sai. Chặn trước.
    const outBy = new Map<string, { qty: Decimal; value: Decimal }>();
    for (const l of lines) {
      if (l.serial) continue;
      const g = outBy.get(l.productCode) ?? { qty: new Decimal(0), value: new Decimal(0) };
      outBy.set(l.productCode, { qty: g.qty.plus(l.qtyReceived), value: g.value.plus(l.value) });
    }
    await lockStocks(tx, r.warehouseId, [...outBy.keys()].sort());
    for (const [code, out] of outBy) {
      if (out.qty.isZero()) continue;
      const now = await stockByLocation(tx, r.warehouseId, code);
      const qtyLeft = now.qty.minus(out.qty);
      const valueLeft = now.value.minus(out.value);
      if (qtyLeft.isNeg()) throw new DomainError('RECEIPT_GOODS_MOVED', `Mã ${code}: kho nhập chỉ còn ${now.qty.toString()}, phiếu nhập ${out.qty.toString()} (hàng đã bán / xuất bớt): không hủy phiếu nhập được.`, 409);
      if (valueLeft.isNeg() || (qtyLeft.isZero() && !valueLeft.isZero()))
        throw new DomainError('RECEIPT_GOODS_MOVED', `Mã ${code}: hàng của phiếu này đã xuất bớt theo giá vốn bình quân, hủy phiếu sẽ làm giá trị tồn kho sai. Sửa bằng kiểm kho hoặc nhập lại đúng giá cho lô sau.`, 409);
    }
    const value = lines.reduce((s, l) => s.plus(l.value), new Decimal(0));
    await assertApproveLevel(tx, { userId: p.userId, branchId: p.branchId, kind: 'stock_issue', amount: value });
    // Kiểm tra 14/12 (vòng 20, lỗi 2): phiếu nhập hàng ngoài đã trả tiền NCC mà hủy thì nợ NCC thành ÂM (NCC nợ ngược đại lý) và app không có
    // phiếu nào để thu lại khoản đó: tiền đã chi nằm ngoài sổ. Chặn; người dùng hủy phiếu chi trả NCC trước (cùng khóa với phiếu chi trả NCC).
    if (r.kind === 'manual' && r.supplierId && value.gt(0)) {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'supplier:' + r.supplierId}))`);
      const owe = await supplierDebt(tx, r.supplierId);
      if (owe.lt(value))
        throw new DomainError(
          'RECEIPT_SUPPLIER_PAID',
          `Đã trả tiền nhà cung cấp cho phiếu nhập này (đại lý chỉ còn nợ NCC ${owe.toFixed(0)}đ, phiếu nhập ${value.toFixed(0)}đ). Hủy phiếu chi trả NCC ở Sổ quỹ trước, rồi hủy phiếu nhập.`,
          409,
        );
    }
    // Xe nhận tạm đã bổ sung giá vốn (chứng từ GRV): đảo chứng từ bổ sung trước, rồi đảo phiếu nhập.
    for (const l of lines) if (l.stubDocId) await engine.cancel({ id: randomUUID(), docId: l.stubDocId, reason: p.reason, by: p.userId }, tx);
    let docNo: string | null = null;
    if (r.docId) docNo = (await engine.cancel({ id: p.key, docId: r.docId, reason: p.reason, by: p.userId }, tx)).doc.docNo;
    await tx.update(receiptLines).set({ voided: true }).where(eq(receiptLines.receiptId, r.id));
    const [done] = await tx.update(receipts).set({ cancelledAt: p.now, cancelledBy: p.userId, cancelReason: p.reason }).where(eq(receipts.id, r.id)).returning();
    await audit(tx, { actor: p.actor, action: 'cancel', entity: 'receipts', entityId: r.id, after: { docNo, value: value.toFixed(0), lines: lines.length, reason: p.reason } });
    await syncReceivingAlerts(tx, p.branchId, p.now);
    return { receipt: done!, duplicate: false, docNo };
  });
}

export { RECEIVING_THRESHOLDS };

/**
 * W31: danh sách phiếu nhập hàng của chi nhánh (mới trước) cho màn danh sách kiểu KiotViet:
 * mã phiếu (GRN), lúc nhập, kho, loại (xe theo DO, phụ tùng theo DO, hàng ngoài), nhà cung cấp, số DO, người nhập, tổng SL, tổng giá trị, các dòng.
 */
export async function listReceipts(db: Db, branchId: string) {
  const r = await db.execute<{
    id: string;
    doc_no: string | null;
    kind: 'do_vehicle' | 'do_parts' | 'manual';
    created_at: string;
    warehouse: string;
    supplier: string | null;
    note: string | null;
    who: string | null;
    dos: string | null;
    qty: string;
    value: string;
    lines: { id: string; productCode: string; name: string | null; uom: string | null; spec: string | null; serial: string | null; qtyExpected: string | null; qty: string; unitCost: string; value: string; stub: boolean }[];
    cancelled_at: string | null;
    cancel_reason: string | null;
  }>(sql`
    select r.id, d.doc_no, r.kind, r.created_at, r.cancelled_at, r.cancel_reason, w.name warehouse, r.supplier, r.note, u.full_name who,
      string_agg(distinct l.dms_do_no, ', ') dos, coalesce(sum(l.qty_received), 0)::text qty, coalesce(sum(l.value), 0)::text "value",
      coalesce(json_agg(json_build_object('id', l.id, 'productCode', l.product_code, 'name', i.name, 'serial', l.serial, 'qtyExpected', l.qty_expected::text,
        'uom', i.uom, 'spec', nullif(concat_ws(' · ', i.group_name, i.model, i.color, i.brand), ''),
        'qty', l.qty_received::text, 'unitCost', l.unit_cost::text, 'value', l.value::text, 'stub', l.stub and l.stub_resolved_at is null and not l.voided) order by l.product_code, l.serial) filter (where l.id is not null), '[]') lines
    from receipts r join warehouses w on w.id = r.warehouse_id
    left join documents d on d.id = r.doc_id left join users u on u.id = r.created_by
    left join receipt_lines l on l.receipt_id = r.id left join branches b on b.id = r.branch_id left join items i on i.product_code = l.product_code and i.company_id = b.company_id
    where r.branch_id = ${branchId}
    group by r.id, d.doc_no, w.name, u.full_name
    order by r.created_at desc limit 2000`);
  return r.rows.map((x) => ({
    id: x.id,
    docNo: x.doc_no,
    kind: x.kind,
    createdAt: new Date(x.created_at).toISOString(),
    warehouse: x.warehouse,
    supplier: x.kind === 'manual' ? x.supplier : VF,
    note: x.note,
    createdByName: x.who,
    dos: x.dos,
    qty: x.qty,
    value: x.value,
    lines: x.lines,
    cancelledAt: x.cancelled_at ? new Date(x.cancelled_at).toISOString() : null,
    cancelReason: x.cancel_reason,
  }));
}
