/**
 * T04 / QT-10 — kiểm kê: quét xe thứ Hai, đếm phụ tùng xoay vòng theo kệ.
 * Lệch → `COUNT_DIFF_PENDING` chờ quản lý duyệt → chứng từ Điều chỉnh kho (ADJ) qua bộ ghi sổ. Không duyệt → đóng, không ghi sổ.
 */
import { and, asc, desc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { branches, dmsDeliveryOrderLines, items, locations, serialUnits, stockCountLines, stockCounts, stockLedger, vehicleSales, warehouses, type Db, type Tx } from '@vin/db';
import { Decimal, type CountEntry, type CreateCount } from '@vin/shared';
import { DomainError } from '../../../common/domain-error.js';
import { provideCountValuer, syncAlerts } from '../../alerts/index.js';
import type { PostingEngine, StockLine } from '../../ledger/index.js';
import { assertApproveDomain, assertApproveLevel, hasBranchPermission } from '../../approvals/index.js';
import { audit } from '../../platform/index.js';
import { costOf, countDiffs, fastMoversDue, shelvesDue, type CountLine } from './inventory-rules.js';
import { outflow4w, stockByLocation, warehouseOf, whereIsSerial } from './stock.service.js';

const COUNT_ALERTS = ['COUNT_DIFF_PENDING'] as const;
const n = (s: string | null) => (s === null ? null : new Decimal(s));

async function getCount(q: Db | Tx, id: string, branchId: string, lock = false) {
  // W40 (kiểm toán Gemini vòng 2): lúc gửi / duyệt khóa phiên — hai quản lý bấm Duyệt và Không duyệt cùng lúc chờ nhau.
  const [c] = lock ? await q.select().from(stockCounts).where(eq(stockCounts.id, id)).for('update') : await q.select().from(stockCounts).where(eq(stockCounts.id, id));
  if (!c || c.branchId !== branchId) throw new DomainError('COUNT_NOT_FOUND', 'Không tìm thấy phiên kiểm kê.', 404);
  return c;
}

async function linesOf(q: Db | Tx, countId: string): Promise<(CountLine & { id: string })[]> {
  const rows = await q.select().from(stockCountLines).where(eq(stockCountLines.countId, countId)).orderBy(asc(stockCountLines.productCode), asc(stockCountLines.serial));
  return rows.map((r) => ({ id: r.id, itemKind: r.itemKind, productCode: r.productCode, locationId: r.locationId, serial: r.serial, expectedQty: new Decimal(r.expectedQty), countedQty: n(r.countedQty) }));
}

async function syncCountAlerts(tx: Tx, branchId: string, now: Date) {
  const open = await tx.select().from(stockCounts).where(and(eq(stockCounts.branchId, branchId), eq(stockCounts.status, 'submitted')));
  const current = [];
  for (const c of open) {
    const d = countDiffs(await linesOf(tx, c.id), c.kind === 'vehicle_scan');
    if (d.length) current.push({ code: 'COUNT_DIFF_PENDING', refId: c.id, message: `Phiên kiểm kê ngày ${c.createdAt.toISOString().slice(0, 10)} lệch ${d.length} dòng, chờ quản lý duyệt.` });
  }
  await syncAlerts(tx, { branchId, codes: COUNT_ALERTS, current, now, resolvedBy: 'tự động (đã duyệt kiểm kê)' });
}

/** Mở phiên: chụp số trên sổ lúc mở (xe: danh sách số khung; phụ tùng: số theo mã và kệ). */
export async function openCount(db: Db, p: { id: string; branchId: string; dto: CreateCount; userId: string; now: Date }) {
  return db.transaction(async (tx) => {
    const old = await tx.query.stockCounts.findFirst({ where: eq(stockCounts.id, p.id) });
    // Kiểm tra 13/12 (vòng 7, lỗi 9): khóa trùng phiên của chi nhánh khác thì không trả phiên đó ra.
    if (old && old.branchId !== p.branchId) throw new DomainError('IDEMPOTENCY_CONFLICT', 'Khóa gửi trùng đã dùng cho phiên khác', 409);
    // QA 14/12 vòng 4 (lỗi 3): bấm lại cùng khóa (màn giữ một khóa) mà đã đổi kho / loại / kệ → báo, không mở phiên kho cũ như phiên mới.
    if (old && (old.warehouseId !== p.dto.warehouseId || old.kind !== p.dto.kind || [...old.locationIds].sort().join(',') !== [...(p.dto.locationIds ?? [])].sort().join(',')))
      throw new DomainError('IDEMPOTENCY_CONFLICT', 'Lần bấm trước đã mở một phiên kiểm kê khác (kho / loại / kệ khác). Tải lại trang để xem phiên đó.', 409);
    if (old) return old;
    const wh = await warehouseOf(tx, p.dto.warehouseId);
    if (wh.branchId !== p.branchId) throw new DomainError('COUNT_WRONG_BRANCH', 'Chỉ kiểm kho của chi nhánh đang chọn.', 403);
    const locIds = p.dto.locationIds ?? [];
    if (p.dto.kind === 'vehicle_scan' && locIds.length) throw new DomainError('VALIDATION_FAILED', 'Quét xe kiểm cả kho, không chọn kệ.');
    if (locIds.length) {
      const ok = await tx.select({ id: locations.id }).from(locations).where(and(inArray(locations.id, locIds), eq(locations.warehouseId, wh.id)));
      if (ok.length !== new Set(locIds).size) throw new DomainError('LOCATION_UNKNOWN', 'Có kệ không thuộc kho này.');
    }
    const serialMode = p.dto.kind === 'vehicle_scan';
    // Kiểm tra 13/12 (vòng 8, lỗi 6): một kho (hoặc một kệ) chỉ có một phiên đang đếm / chờ duyệt cùng loại. Hai phiên chồng nhau
    // cùng ghi thiếu một món thì duyệt cả hai sẽ trừ kho hai lần.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'count-open:' + wh.id}))`);
    const active = await tx.select({ id: stockCounts.id, kind: stockCounts.kind, locationIds: stockCounts.locationIds, status: stockCounts.status }).from(stockCounts).where(and(eq(stockCounts.warehouseId, wh.id), inArray(stockCounts.status, ['open', 'submitted'])));
    const clash = active.find((a) => (a.kind === 'vehicle_scan') === serialMode && (!a.locationIds.length || !locIds.length || a.locationIds.some((l) => locIds.includes(l))));
    if (clash) throw new DomainError('COUNT_ALREADY_OPEN', `${wh.name} đang có một phiên kiểm kê ${clash.status === 'open' ? 'đang đếm' : 'chờ duyệt'} trùng phạm vi: làm xong (gửi, duyệt hoặc không duyệt) phiên đó rồi mở phiên mới.`, 409);
    const rows = await tx
      .select({ itemKind: stockLedger.itemKind, productCode: stockLedger.productCode, locationId: stockLedger.locationId, serial: stockLedger.serial, qty: sql<string>`sum(${stockLedger.qty})` })
      .from(stockLedger)
      .where(
        and(
          eq(stockLedger.warehouseId, wh.id),
          // W40 (Gemini vòng 9): phiên quét số khung gồm mọi hàng theo số khung (xe, pin), không chỉ xe.
          serialMode ? isNotNull(stockLedger.serial) : isNull(stockLedger.serial),
          locIds.length ? inArray(stockLedger.locationId, locIds) : sql`true`,
        ),
      )
      .groupBy(stockLedger.itemKind, stockLedger.productCode, stockLedger.locationId, stockLedger.serial)
      .having(sql`sum(${stockLedger.qty}) <> 0`);
    const [c] = await tx.insert(stockCounts).values({ id: p.id, branchId: p.branchId, warehouseId: wh.id, kind: p.dto.kind, locationIds: locIds, createdBy: p.userId, createdAt: p.now }).returning();
    if (rows.length) {
      await tx.insert(stockCountLines).values(rows.map((r) => ({ countId: p.id, itemKind: r.itemKind, productCode: r.productCode, locationId: r.locationId, serial: r.serial, expectedQty: r.qty })));
    }
    return c!;
  });
}

/** Số trên sổ lúc này của một mã (không serial) ở một kệ của kho. */
async function bookQty(tx: Tx, warehouseId: string, productCode: string, locationId: string | null) {
  const [r] = await tx
    .select({ s: sql<string>`coalesce(sum(${stockLedger.qty}), 0)` })
    .from(stockLedger)
    .where(and(eq(stockLedger.warehouseId, warehouseId), eq(stockLedger.productCode, productCode), isNull(stockLedger.serial), locationId ? eq(stockLedger.locationId, locationId) : isNull(stockLedger.locationId)));
  return new Decimal(r!.s);
}

/**
 * Lúc duyệt: điều chỉnh = số đếm − số sổ lúc đếm. Hàng ra/vào sau lúc đếm có cả trên kệ lẫn trên sổ nên không ảnh hưởng.
 * Ghi số đếm. Xe: gửi cả danh sách số khung đã quét (thay danh sách cũ). Phụ tùng: số từng mã (mã ngoài sổ được thêm dòng). */
export async function recordCount(db: Db, p: { id: string; branchId: string; entry: CountEntry }) {
  return db.transaction(async (tx) => {
    // W40 (Gemini vòng 9): khóa phiên — người gửi phiên cùng lúc phải chờ, không lọt số đếm sau khi đã chốt.
    const c = await getCount(tx, p.id, p.branchId, true);
    if (c.status !== 'open') throw new DomainError('COUNT_CLOSED', 'Phiên kiểm kê đã gửi, không sửa được.');
    if (c.kind === 'vehicle_scan') {
      const seen = new Set((p.entry.serials ?? []).map((s) => s.trim().toUpperCase()));
      const lines = await linesOf(tx, c.id);
      for (const l of lines) {
        await tx.update(stockCountLines).set({ countedQty: l.serial && seen.has(l.serial) ? '1' : '0' }).where(eq(stockCountLines.id, l.id));
      }
      // Xe thấy mà sổ kho này không có: thêm dòng sổ = 0.
      const known = new Set(lines.map((l) => l.serial));
      for (const s of seen) {
        if (known.has(s)) continue;
        const at = await whereIsSerial(tx, s);
        const [card] = await tx.select({ productCode: serialUnits.productCode }).from(serialUnits).where(eq(serialUnits.serial, s));
        await tx.insert(stockCountLines).values({ countId: c.id, itemKind: (at?.itemKind as 'vehicle' | 'battery' | undefined) ?? 'vehicle', productCode: at?.productCode ?? card?.productCode ?? '?', serial: s, expectedQty: '0', countedQty: '1' });
      }
      // Bỏ dòng "thấy thêm" của lần quét trước mà lần này không còn.
      const extras = (await linesOf(tx, c.id)).filter((l) => l.expectedQty.isZero() && l.serial && !seen.has(l.serial));
      if (extras.length) await tx.delete(stockCountLines).where(inArray(stockCountLines.id, extras.map((e) => e.id)));
    } else {
      const lines = await linesOf(tx, c.id);
      for (const e of p.entry.counts ?? []) {
        const loc = e.locationId ?? null;
        if (c.locationIds.length && (!loc || !c.locationIds.includes(loc))) throw new DomainError('LOCATION_NOT_IN_COUNT', `Mã ${e.productCode}: kệ không thuộc phiên đếm này.`);
        const l = lines.find((x) => x.productCode === e.productCode && x.locationId === loc);
        // Số sổ lấy lại đúng lúc nhập số đếm: hàng bán / nhập giữa lúc mở phiên và lúc đếm không bị tính hai lần khi duyệt.
        const book = await bookQty(tx, c.warehouseId, e.productCode, loc);
        if (l) await tx.update(stockCountLines).set({ countedQty: e.qty, expectedQty: book.toString() }).where(eq(stockCountLines.id, l.id));
        else if (e.qty === null) continue;
        else {
          // W40 (Gemini vòng 8): mã theo số khung (xe, pin) không đếm theo số lượng — dùng phiên đếm xe (quét số khung).
          const [it] = await tx.select({ tracking: items.tracking, kind: items.kind }).from(items).innerJoin(warehouses, eq(warehouses.id, c.warehouseId)).innerJoin(branches, eq(branches.id, warehouses.branchId)).where(and(eq(items.companyId, branches.companyId), eq(items.productCode, e.productCode)));
          // W43 (Gemini H3): mã không có trong danh mục (gõ / quét nhầm) → không thêm vào phiếu (duyệt sẽ sinh tồn mã rác).
          if (!it) throw new DomainError('ITEM_NOT_FOUND', `Mã ${e.productCode} không có trong danh mục hàng hóa.`);
          if (it.tracking === 'serial' || it.kind === 'vehicle') throw new DomainError('COUNT_SERIAL_ITEM', `Mã ${e.productCode} quản lý theo số khung: đếm bằng phiên quét số khung, không gõ số lượng.`);
          // W40 (Gemini vòng 3): gửi 2 dòng cùng mã + kệ chưa có trên phiếu → dòng sau cập nhật dòng trước, không chèn trùng.
          const [ins] = await tx.insert(stockCountLines).values({ countId: c.id, itemKind: 'part', productCode: e.productCode, locationId: loc, expectedQty: book.toString(), countedQty: e.qty }).returning();
          lines.push({ id: ins!.id, itemKind: 'part', productCode: e.productCode, locationId: loc, serial: null, expectedQty: book, countedQty: new Decimal(e.qty!) });
        }
      }
    }
    return linesOf(tx, c.id);
  });
}

/**
 * W23: phiên đếm phụ tùng còn mã sổ có hàng mà chưa nhập số đếm: không lặng lẽ coi là khớp.
 * Người gửi phải chọn: `blank: 'zero'` (không thấy = 0, ghi thiếu) hoặc `blank: 'skip'` (chỉ đếm một phần, bỏ qua các mã đó).
 */
export async function submitCount(db: Db, p: { id: string; branchId: string; now: Date; actor: string; blank?: 'zero' | 'skip' }) {
  return db.transaction(async (tx) => {
    const c = await getCount(tx, p.id, p.branchId, true);
    if (c.status !== 'open') throw new DomainError('COUNT_CLOSED', 'Phiên đã gửi rồi.');
    let lines = await linesOf(tx, c.id);
    if (c.kind !== 'vehicle_scan') {
      const blanks = lines.filter((l) => l.countedQty === null && l.expectedQty.gt(0));
      if (blanks.length && !p.blank) {
        const codes = [...new Set(blanks.map((l) => l.productCode))];
        throw new DomainError('COUNT_BLANK_LINES', `Còn ${codes.length} mã sổ có hàng mà chưa nhập số đếm (${codes.slice(0, 5).join(', ')}${codes.length > 5 ? '…' : ''}). Chọn: không thấy thì tính 0, hoặc bỏ qua các mã này.`, 409, { codes });
      }
      if (blanks.length && p.blank === 'zero') {
        // Kiểm tra 13/12 (vòng 7, lỗi 7): "không thấy = 0" lấy lại số sổ LÚC NÀY như khi nhập số đếm tay (trước: giữ số sổ lúc mở phiên
        // → hàng đã bán sau lúc mở phiên bị trừ lần nữa, duyệt báo âm kho và cả phiên kẹt).
        for (const l of blanks) await tx.update(stockCountLines).set({ countedQty: '0', expectedQty: (await bookQty(tx, c.warehouseId, l.productCode, l.locationId)).toString() }).where(eq(stockCountLines.id, l.id));
        lines = await linesOf(tx, c.id);
      }
    }
    const diffs = countDiffs(lines, c.kind === 'vehicle_scan');
    // Không lệch → tự duyệt (không có gì để ghi sổ).
    const status = diffs.length ? 'submitted' : 'approved';
    await tx.update(stockCounts).set({ status, submittedAt: p.now, ...(diffs.length ? {} : { decidedAt: p.now, decisionNote: 'Khớp sổ' }) }).where(eq(stockCounts.id, c.id));
    await audit(tx, { actor: p.actor, action: 'submit', entity: 'stock_counts', entityId: c.id, after: { diffs: diffs.length, blank: p.blank ?? null } });
    await syncCountAlerts(tx, p.branchId, p.now);
    return { status, diffs: diffs.map((d) => ({ productCode: d.productCode, serial: d.serial, locationId: d.locationId, expected: d.expectedQty.toString(), counted: d.countedQty?.toString() ?? '0', diff: d.diff.toString() })) };
  });
}

/**
 * Quản lý duyệt: ghi chứng từ ADJ. Thiếu → xuất theo giá vốn bình quân; thừa → nhập theo giá vốn bình quân của mã ở kho (chưa có → 0, kế toán xem).
 * Xe thấy thêm mà sổ ghi ở kho khác: không tự chỉnh (làm phiếu chuyển), báo lại.
 */
/** Giá vốn một đơn vị ở lần nhập gần nhất của mã (trong chi nhánh, không có thì chi nhánh khác cùng công ty); chưa từng nhập thì 0. */
async function lastUnitCost(q: Db | Tx, branchId: string, productCode: string): Promise<Decimal> {
  const r = await q.execute<{ u: string }>(sql`
    select (sl.value / sl.qty)::text u from stock_ledger sl join documents d on d.id = sl.doc_id
    where sl.product_code = ${productCode} and sl.qty > 0 and sl.value > 0
      -- Kiểm tra 14/12 (vòng 21, lỗi 1): không lấy giá từ phiếu đã hủy hay từ chứng từ đảo (trước: phiếu nhập gõ nhầm giá đã hủy vẫn làm giá cho hàng kiểm thừa).
      and d.status <> 'cancelled' and d.reverses_id is null
      and sl.branch_id in (select b.id from branches b where b.company_id = (select company_id from branches where id = ${branchId}))
    order by (sl.branch_id = ${branchId}) desc, sl.txn_time desc limit 1`);
  return new Decimal(r.rows[0]?.u ?? '0');
}

/** Dòng Điều chỉnh kho từ chỗ lệch (giá vốn bình quân hiện tại) và các xe bỏ qua kèm lý do. */
async function adjPlan(q: Db | Tx, c: typeof stockCounts.$inferSelect) {
  const diffs = countDiffs(await linesOf(q, c.id), c.kind === 'vehicle_scan');
  const stock: StockLine[] = [];
  const skipped: string[] = [];
  // W22: thiếu cùng mã ở nhiều kệ: chia giá trị lần lượt trên phần còn lại (tổng đúng bằng giá trị sổ, không lệch làm tròn).
  const left = new Map<string, { qty: Decimal; value: Decimal }>();
  for (const d of diffs) {
    if (d.serial) {
      const at = await whereIsSerial(q, d.serial);
      if (d.diff.isNeg()) {
        if (!at || at.warehouseId !== c.warehouseId) continue; // đã rời kho sau lúc mở phiên
        // Kiểm tra 13/12 (vòng 2, lỗi 1): xe "thiếu" đang ghép cho đơn khách thì không tự trừ kho: tìm xe / bỏ ghép ở đơn trước.
        const [held] = await q.select({ id: vehicleSales.id }).from(vehicleSales).where(and(eq(vehicleSales.vin, d.serial), eq(vehicleSales.status, 'vin_matched')));
        if (held) {
          skipped.push(`${d.serial} (đang ghép cho đơn bán xe của khách: bỏ ghép số khung ở đơn trước khi ghi thiếu)`);
          continue;
        }
        stock.push({ warehouseId: c.warehouseId, itemKind: at.itemKind, productCode: at.productCode, serial: d.serial, qty: new Decimal(-1), value: at.value.neg() });
      } else {
        if (at) {
          // W18: xe nhập / chuyển vào chính kho này sau lúc mở phiên: sổ đã đúng, không ghi thừa (không cộng thêm xe giá 0).
          skipped.push(at.warehouseId === c.warehouseId ? `${d.serial} (đã nhập kho này sau lúc mở phiên: sổ đã đúng)` : `${d.serial} (sổ ghi ở kho khác: làm phiếu chuyển)`);
          continue;
        }
        if (d.productCode === '?') {
          skipped.push(`${d.serial} (chưa có thẻ xe, chờ file Kho Xe máy điện)`);
          continue;
        }
        // W22: không cộng xe thừa giá vốn 0 (giá vốn bán ra sẽ sai, thiếu nợ VinFast): xe có trong DO thì nhận ở màn Nhận hàng.
        const [doLine] = await q.select({ no: dmsDeliveryOrderLines.dmsDoNo }).from(dmsDeliveryOrderLines).where(eq(dmsDeliveryOrderLines.vin, d.serial)).limit(1);
        skipped.push(doLine ? `${d.serial} (có trong DO ${doLine.no}: nhận xe ở màn Nhận hàng để ghi giá vốn và nợ VinFast)` : `${d.serial} (không rõ nguồn: nhập bằng phiếu hàng ngoài có giá vốn)`);
      }
    } else {
      const s = await stockByLocation(q, c.warehouseId, d.productCode);
      const kind = (s.itemKind ?? d.itemKind) as StockLine['itemKind'];
      const rem = left.get(d.productCode) ?? { qty: s.qty, value: s.value };
      // Kiểm tra 13/12 (vòng 2, lỗi 2): hàng THỪA tính theo giá vốn bình quân × số thừa (sổ đang 0 thì theo giá nhập gần nhất).
      // Trước: dùng công thức giá XUẤT (thừa nhiều hơn tồn sổ chỉ ghi bằng giá trị tồn sổ; sổ 0 thì ghi 0đ) → giá vốn tụt.
      const unit = d.diff.isNeg()
        ? rem.qty.gt(0)
          ? costOf(d.diff.abs(), rem.qty, rem.value)
          : new Decimal(0)
        : (rem.qty.gt(0) && rem.value.gt(0) ? rem.value.div(rem.qty) : await lastUnitCost(q, c.branchId, d.productCode)).mul(d.diff).toDecimalPlaces(0, Decimal.ROUND_HALF_UP);
      if (d.diff.isNeg()) left.set(d.productCode, { qty: rem.qty.minus(d.diff.abs()), value: rem.value.minus(unit) });
      stock.push({ warehouseId: c.warehouseId, locationId: d.locationId, itemKind: kind, productCode: d.productCode, qty: d.diff, value: d.diff.isNeg() ? unit.neg() : unit });
    }
  }
  // Giá trị lệch (W10): cộng cả thiếu và thừa theo giá vốn, để biết quản lý hay chủ đại lý duyệt.
  const value = stock.reduce((a, l) => a.plus(l.value.abs()), new Decimal(0));
  return { stock, skipped, value };
}

/** Giá trị lệch của phiên đang chờ duyệt (đồng, giá vốn). */
export async function countDiffValue(q: Db | Tx, c: typeof stockCounts.$inferSelect) {
  return (await adjPlan(q, c)).value;
}
// W51 vòng 7 (4.12): hộp Chờ duyệt (alerts) lấy giá trị lệch qua cổng, không import ngược inventory.
provideCountValuer(countDiffValue);

export async function decideCount(db: Db, engine: PostingEngine, p: { id: string; branchId: string; approve: boolean; note?: string; userId: string; actor: string; now: Date }) {
  return db.transaction(async (tx) => {
    const c = await getCount(tx, p.id, p.branchId, true);
    if (c.status !== 'submitted') throw new DomainError('COUNT_NOT_SUBMITTED', 'Phiên chưa gửi hoặc đã duyệt.');
    // W40 (Gemini vòng 3): người mở phiên không tự duyệt chênh lệch của mình (như ca, ưu đãi xe); chủ đại lý là cấp cuối nên được.
    if (p.approve && c.createdBy === p.userId && !(await hasBranchPermission(tx, p.userId, p.branchId, 'approve.owner')))
      throw new DomainError('COUNT_SELF_APPROVE', 'Không tự duyệt phiên kiểm kê mình mở. Nhờ quản lý khác hoặc chủ đại lý duyệt.', 403);
    // Kiểm tra 13/12 (vòng 7, lỗi 10): người GỬI phiên (chốt số đếm) cũng không tự duyệt, dù phiên do người khác mở.
    if (p.approve && !(await hasBranchPermission(tx, p.userId, p.branchId, 'approve.owner'))) {
      const sent = await tx.execute(sql`select 1 from audit_log where entity = 'stock_counts' and entity_id = ${c.id} and action = 'submit' and actor = ${p.actor} limit 1`);
      if (sent.rows.length) throw new DomainError('COUNT_SELF_APPROVE', 'Không tự duyệt phiên kiểm kê mình gửi. Nhờ quản lý khác hoặc chủ đại lý duyệt.', 403);
    }
    let adjDocId: string | null = null;
    let docNo: string | null = null;
    let skipped: string[] = [];
    let value: Decimal | null = null;
    if (p.approve) {
      const plan = await adjPlan(tx, c);
      skipped = plan.skipped;
      value = plan.value;
      // Kiểm tra 13/12 (vòng 2, lỗi 9): người duyệt phải có quyền chuyên môn kho, như các nút duyệt khác.
      await assertApproveDomain(tx, { userId: p.userId, branchId: p.branchId, kind: 'count_diff' });
      await assertApproveLevel(tx, { userId: p.userId, branchId: p.branchId, kind: 'count_diff', amount: plan.value });
      const stock = plan.stock;
      if (stock.length) {
        stock.sort((a, b) => Number(!a.qty.isNeg()) - Number(!b.qty.isNeg()));
        const net = stock.reduce((a, l) => a.plus(l.value), new Decimal(0));
        const r = await engine.post({ id: c.id, docType: 'ADJ', branchId: c.branchId, createdBy: p.userId, stock,
          // W40 (Gemini vòng 2, sửa dấu ở vòng 3): sổ tiền theo giá trị RÒNG của sổ kho (thiếu → giảm tồn, tăng chi phí; thừa → ngược lại).
          // plan.value là tổng trị tuyệt đối, chỉ dùng để chọn cấp duyệt.
          money: net.isZero() ? [] : [{ account: 'inventory', amount: net, memo: 'Điều chỉnh kiểm kê' }, { account: 'dealer_expense', amount: net.neg(), memo: 'Điều chỉnh kiểm kê' }],
          payload: { countId: c.id, note: p.note ?? null, value: plan.value.toFixed(0) } }, tx);
        adjDocId = r.doc.id;
        docNo = r.doc.docNo;
      }
    }
    await tx
      .update(stockCounts)
      .set({ status: p.approve ? 'approved' : 'rejected', decidedBy: p.userId, decidedAt: p.now, decisionNote: p.note ?? null, adjDocId })
      .where(eq(stockCounts.id, c.id));
    await audit(tx, { actor: p.actor, action: p.approve ? 'approve' : 'reject', entity: 'stock_counts', entityId: c.id, after: { docNo, skipped, note: p.note, value: value?.toFixed(0) ?? null } });
    await syncCountAlerts(tx, p.branchId, p.now);
    return { status: p.approve ? 'approved' : 'rejected', docNo, skipped, value: value?.toFixed(0) ?? null };
  });
}

export async function countDetail(db: Db, id: string, branchId: string) {
  const c = await getCount(db, id, branchId);
  const lines = await linesOf(db, id);
  return {
    ...c,
    lines: lines.map((l) => ({ productCode: l.productCode, serial: l.serial, locationId: l.locationId, expected: l.expectedQty.toString(), counted: l.countedQty?.toString() ?? null })),
  };
}

/** Phiên kiểm kê gần đây của chi nhánh (mở tiếp phiên đang đếm dở). */
export async function listCounts(db: Db, branchId: string, status?: string) {
  const where = [eq(stockCounts.branchId, branchId)];
  if (status === 'open' || status === 'submitted' || status === 'approved' || status === 'rejected') where.push(eq(stockCounts.status, status));
  return db.select().from(stockCounts).where(and(...where)).orderBy(desc(stockCounts.createdAt)).limit(1000);
}

/** Việc đếm hôm nay của một kho: kệ đến lượt + mã bán chạy chưa đếm gần đây. */
export async function countsDue(db: Db, branchId: string, warehouseId: string, now: Date) {
  const wh = await warehouseOf(db, warehouseId);
  if (wh.branchId !== branchId) throw new DomainError('COUNT_WRONG_BRANCH', 'Kho không thuộc chi nhánh đang chọn.', 403);
  const shelves = await db.select({ id: locations.id, code: locations.code }).from(locations).where(and(eq(locations.warehouseId, warehouseId), eq(locations.active, true)));
  const done = await db
    .select({ locationIds: stockCounts.locationIds, at: stockCounts.submittedAt, id: stockCounts.id })
    .from(stockCounts)
    .where(and(eq(stockCounts.warehouseId, warehouseId), eq(stockCounts.kind, 'cycle'), isNotNull(stockCounts.submittedAt)))
    .orderBy(desc(stockCounts.submittedAt));
  const lastShelf = new Map<string, Date>();
  for (const d of done) for (const l of d.locationIds) if (!lastShelf.has(l)) lastShelf.set(l, d.at!);
  const lastCode = new Map<string, Date>();
  if (done.length) {
    const counted = await db
      .select({ productCode: stockCountLines.productCode, at: sql<Date>`max(${stockCounts.submittedAt})` })
      .from(stockCountLines)
      .innerJoin(stockCounts, eq(stockCounts.id, stockCountLines.countId))
      .where(and(eq(stockCounts.warehouseId, warehouseId), isNotNull(stockCounts.submittedAt), isNotNull(stockCountLines.countedQty)))
      .groupBy(stockCountLines.productCode);
    for (const r of counted) lastCode.set(r.productCode, new Date(r.at));
  }
  return {
    shelves: shelvesDue(shelves.map((s) => ({ ...s, lastCounted: lastShelf.get(s.id) ?? null })), now).map((s) => ({ id: s.id, code: s.code, lastCounted: s.lastCounted })),
    fastMovers: fastMoversDue(await outflow4w(db, warehouseId, now), lastCode, now).map((m) => ({ productCode: m.productCode, out4w: m.qty.toString() })),
  };
}
