/**
 * T07 — dữ liệu đầu kỳ khi rời KiotViet: phụ tùng (file Hàng hóa KiotViet), khách hàng + công nợ (file Khách hàng),
 * xe đang có (từ file Kho Xe máy điện DMS, giá vốn theo đơn giao hàng), tiền mặt / ngân hàng. Mỗi lần: xem trước → ghi (chứng từ OB).
 * Đối ứng: tài khoản `opening_balance`. Ghi rồi muốn làm lại: hủy chứng từ OB (đảo) rồi nhập lại.
 */
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { branches, customers, dmsDeliveryOrderLines, dmsWarehouseScooters, documents, itemPrices, items, openingImports, type Db, type Tx } from '@vin/db';
import { Decimal, money, vnToUtc, type OpeningKind } from '@vin/shared';
import { DomainError } from '../../../common/domain-error.js';
import { companyOfBranch } from '../../cash/index.js';
import { warehouseOf, whereIsSerial } from '../../inventory/index.js';
import type { MoneyLine, PostingEngine, StockLine } from '../../ledger/index.js';
import { audit, snapshot } from '../../platform/index.js';
import { KiotVietFileError, parseCustomers, parseParts, type CustomerRow, type PartRow } from './kiotviet-parse.js';

/** W23: giá vốn xe thấp hơn mức này coi là gõ nhầm (thiếu số không). */
const VEHICLE_MIN_COST = 1_000_000;

type Q = Db | Tx;
type Err = { rowNo?: number; vin?: string; message: string };
interface VehicleRow {
  vin: string;
  productCode: string;
  productName: string | null;
  cost: string;
  costFrom: 'input' | 'dms_do';
}
interface CashRow {
  cash: string;
  bank: string;
}

async function checkWarehouse(q: Q, branchId: string, warehouseId: string) {
  const wh = await warehouseOf(q, warehouseId);
  if (wh.branchId !== branchId) throw new DomainError('WAREHOUSE_WRONG_BRANCH', 'Chọn kho của chi nhánh đang làm.', 403);
  if (wh.kind === 'in_transit' || wh.kind === 'scrap') throw new DomainError('WAREHOUSE_NOT_FOR_SALE', `Không nhập đầu kỳ vào ${wh.name}.`);
  return wh;
}

async function savePreview(db: Db, v: { branchId: string; kind: OpeningKind; warehouseId?: string | null; fileName?: string | null; rows: unknown[]; errors: Err[]; summary: object; userId: string }) {
  const [r] = await db
    .insert(openingImports)
    .values({ branchId: v.branchId, kind: v.kind, warehouseId: v.warehouseId ?? null, fileName: v.fileName ?? null, rows: v.rows, errors: v.errors, summary: v.summary, createdBy: v.userId })
    .returning();
  return r!;
}

/** Xem trước file KiotViet: đọc, chuẩn hóa, đếm; chưa ghi gì vào sổ. */
export async function previewFile(db: Db, p: { branchId: string; kind: 'parts' | 'customers'; warehouseId?: string; fileName: string; buf: Uint8Array; userId: string }) {
  const companyId = await companyOfBranch(db, p.branchId);
  try {
    if (p.kind === 'parts') {
      if (!p.warehouseId) throw new DomainError('VALIDATION_FAILED', 'Chọn kho nhận tồn đầu kỳ.');
      await checkWarehouse(db, p.branchId, p.warehouseId);
      const r = await parseParts(p.buf);
      if (r.missing.length) throw new DomainError('OPENING_COLUMNS_MISSING', `File thiếu cột: ${r.missing.join(', ')}.`);
      const codes = r.rows.map((x) => x.productCode);
      const have = codes.length ? await db.select({ c: items.productCode, kind: items.kind }).from(items).where(and(eq(items.companyId, companyId), inArray(items.productCode, codes))) : [];
      const kinds = new Map(have.map((h) => [h.c, h.kind]));
      const errors: Err[] = [...r.errors];
      const rows = r.rows.filter((x) => {
        const k = kinds.get(x.productCode);
        if (k && !['part', 'accessory', 'external'].includes(k)) {
          errors.push({ rowNo: x.rowNo, message: `Mã ${x.productCode} trong danh mục là ${k}: xe, pin nhập theo số khung/serial, không nhập ở đây.` });
          return false;
        }
        return true;
      });
      const value = rows.reduce((s, x) => s.plus(new Decimal(x.cost).mul(x.qty).toDecimalPlaces(0, Decimal.ROUND_HALF_UP)), new Decimal(0));
      const summary = { lines: rows.length, withStock: rows.filter((x) => new Decimal(x.qty).gt(0)).length, value: value.toFixed(0), newItems: rows.filter((x) => !kinds.has(x.productCode)).length, unknownColumns: r.unknownColumns };
      return savePreview(db, { branchId: p.branchId, kind: 'parts', warehouseId: p.warehouseId, fileName: p.fileName, rows, errors, summary, userId: p.userId });
    }
    const r = await parseCustomers(p.buf);
    if (r.missing.length) throw new DomainError('OPENING_COLUMNS_MISSING', `File thiếu cột: ${r.missing.join(', ')}.`);
    const phones = r.rows.map((x) => x.phone).filter((x): x is string => !!x);
    const have = phones.length ? await db.select({ phone: customers.phone }).from(customers).where(and(eq(customers.companyId, companyId), inArray(customers.phone, phones))) : [];
    const debt = r.rows.reduce((s, x) => s.plus(x.debt), new Decimal(0));
    const summary = { customers: r.rows.length, alreadyInApp: have.length, badPhones: r.badPhones ?? [], debtTotal: debt.toFixed(0), withDebt: r.rows.filter((x) => new Decimal(x.debt).gt(0)).length, unknownColumns: r.unknownColumns };
    return savePreview(db, { branchId: p.branchId, kind: 'customers', fileName: p.fileName, rows: r.rows, errors: r.errors, summary, userId: p.userId });
  } catch (e) {
    if (e instanceof KiotVietFileError) throw new DomainError('OPENING_FILE_INVALID', e.message);
    throw e;
  }
}

/** Xe có trên file Kho Xe máy điện DMS của chi nhánh mà PM chưa có trong kho; giá vốn theo đơn giao hàng (hoặc gõ tay). */
export async function previewVehicles(db: Db, p: { branchId: string; warehouseId: string; costs: { vin: string; cost: string }[]; userId: string }) {
  await checkWarehouse(db, p.branchId, p.warehouseId);
  const snap = await db.select().from(dmsWarehouseScooters).where(eq(dmsWarehouseScooters.branchId, p.branchId));
  if (!snap.length) throw new DomainError('OPENING_NO_DMS_STOCK', 'Chưa có file Kho Xe máy điện của chi nhánh: thả file DMS trước.');
  const input = new Map(p.costs.map((c) => [c.vin.trim().toUpperCase(), c.cost]));
  const rows: VehicleRow[] = [];
  const errors: Err[] = [];
  let skipped = 0;
  for (const s of snap) {
    if (await whereIsSerial(db, s.vin)) {
      skipped++;
      continue;
    }
    const [d] = await db.select({ price: dmsDeliveryOrderLines.wholesalePrice }).from(dmsDeliveryOrderLines).where(eq(dmsDeliveryOrderLines.vin, s.vin)).orderBy(desc(dmsDeliveryOrderLines.updatedAt)).limit(1);
    // W23: giá trên DO bằng 0 coi như không có giá (không nhập xe giá vốn 0).
    const doPrice = d?.price && new Decimal(d.price).gt(0) ? d.price : null;
    // Kiểm tra 13/12 (vòng 5, lỗi 7): có giá trên đơn giao hàng DMS thì dùng giá đó; giá gõ tay chỉ cho xe không có giá DO
    // (trước: giá gõ tay đè giá DO → gõ 1 triệu cho xe 30 triệu, lãi gộp ảo).
    const typed = doPrice ? undefined : input.get(s.vin);
    const cost = doPrice ?? typed;
    if (!cost) {
      errors.push({ vin: s.vin, message: `Xe ${s.vin}: không có giá trên đơn giao hàng DMS, gõ giá vốn.` });
      continue;
    }
    // W23: giá vốn xe dưới 1 triệu gần như chắc là gõ thiếu số (vd "25.000.00"): báo, không nhận.
    if (new Decimal(cost).lt(VEHICLE_MIN_COST)) {
      errors.push({ vin: s.vin, message: `Xe ${s.vin}: giá vốn ${new Decimal(cost).toFixed(0)}đ quá thấp, kiểm lại số đã gõ.` });
      continue;
    }
    rows.push({ vin: s.vin, productCode: s.productCode, productName: s.productName, cost: new Decimal(cost).toFixed(0), costFrom: typed ? 'input' : 'dms_do' });
  }
  const value = rows.reduce((s, r) => s.plus(r.cost), new Decimal(0));
  return savePreview(db, { branchId: p.branchId, kind: 'vehicles', warehouseId: p.warehouseId, rows, errors, summary: { vehicles: rows.length, alreadyInStock: skipped, value: value.toFixed(0) }, userId: p.userId });
}

export async function previewCash(db: Db, p: { branchId: string; cash: string; bank: string; userId: string }) {
  const rows: CashRow[] = [{ cash: money(p.cash).toFixed(0), bank: money(p.bank).toFixed(0) }];
  return savePreview(db, { branchId: p.branchId, kind: 'cash', rows, errors: [], summary: rows[0]!, userId: p.userId });
}

/** Ghi bản xem trước thành chứng từ OB. Còn dòng lỗi → sửa file rồi xem lại. Phụ tùng, khách, tiền chỉ ghi một lần mỗi chi nhánh. */
export async function postOpening(db: Db, engine: PostingEngine, p: { id: string; key: string; branchId: string; userId: string; actor: string; now: Date }) {
  // eslint-disable-next-line complexity -- nợ kỹ thuật W51 (docs/no-ky-thuat.md)
  return db.transaction(async (tx) => {
    // W40 (Gemini vòng 4): hai người Ghi hai bản xem trước cùng lúc → khóa theo chi nhánh, người sau chờ rồi thấy OPENING_ALREADY_POSTED.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'opening:' + p.branchId}))`);
    const [imp] = await tx.select().from(openingImports).where(eq(openingImports.id, p.id)).for('update');
    if (!imp || imp.branchId !== p.branchId) throw new DomainError('OPENING_NOT_FOUND', 'Không tìm thấy bản xem trước.', 404);
    if (imp.status === 'posted') {
      if (imp.docId === p.key) return { import: imp, duplicate: true };
      throw new DomainError('OPENING_ALREADY_POSTED', 'Bản này đã ghi.');
    }
    if (imp.status === 'discarded') throw new DomainError('OPENING_DISCARDED', 'Bản này đã bỏ.');
    if ((imp.errors as Err[]).length) throw new DomainError('OPENING_HAS_ERRORS', `Còn ${(imp.errors as Err[]).length} dòng lỗi: sửa file rồi xem trước lại.`);
    if (imp.kind !== 'vehicles') {
      const live = await tx
        .select({ id: openingImports.id })
        .from(openingImports)
        .innerJoin(documents, eq(documents.id, openingImports.docId))
        .where(
          and(
            eq(openingImports.branchId, p.branchId),
            eq(openingImports.kind, imp.kind),
            eq(openingImports.status, 'posted'),
            sql`not exists (select 1 from documents r where r.reverses_id = ${documents.id})`,
          ),
        );
      if (live.length) throw new DomainError('OPENING_ALREADY_POSTED', 'Chi nhánh đã nhập đầu kỳ phần này. Muốn làm lại: hủy chứng từ đầu kỳ cũ trước.', 409);
    }
    const companyId = await companyOfBranch(tx, p.branchId);
    const stock: StockLine[] = [];
    const m: MoneyLine[] = [];
    let created = 0;
    let debtSkipped = 0;
    if (imp.kind === 'parts') {
      const rows = imp.rows as PartRow[];
      const have = new Map(
        (rows.length ? await tx.select().from(items).where(and(eq(items.companyId, companyId), inArray(items.productCode, rows.map((r) => r.productCode)))) : []).map((i) => [i.productCode, i]),
      );
      for (const r of rows) {
        let it = have.get(r.productCode);
        if (!it) {
          [it] = await tx
            .insert(items)
            .values({ companyId, kind: r.kind, productCode: r.productCode, name: r.name, tracking: 'qty', barcodes: r.barcode ? [r.barcode] : [], source: 'manual' })
            .returning();
          created++;
        }
        if (r.retailPrice) {
          // W23: nhập lại đầu kỳ sau khi hủy: giá bán trong file mới khác giá đang dùng thì ghi giá mới (trước chỉ ghi khi chưa có giá).
          const [pr] = await tx
            .select({ price: itemPrices.price })
            .from(itemPrices)
            .where(and(eq(itemPrices.itemId, it!.id), eq(itemPrices.kind, 'retail')))
            .orderBy(desc(itemPrices.effectiveFrom), desc(itemPrices.createdAt))
            .limit(1);
          if (!pr || !new Decimal(pr.price).eq(r.retailPrice)) await tx.insert(itemPrices).values({ itemId: it!.id, kind: 'retail', price: r.retailPrice, effectiveFrom: p.now, source: 'manual' });
        }
        const qty = new Decimal(r.qty);
        if (qty.lte(0)) continue;
        stock.push({ warehouseId: imp.warehouseId!, itemKind: it!.kind as 'part' | 'accessory' | 'external', productCode: r.productCode, qty, value: new Decimal(r.cost).mul(qty).toDecimalPlaces(0, Decimal.ROUND_HALF_UP) });
      }
    } else if (imp.kind === 'vehicles') {
      for (const r of imp.rows as VehicleRow[]) {
        if (await whereIsSerial(tx, r.vin)) continue; // đã nhận trong lúc chờ
        const [it] = await tx.select({ id: items.id }).from(items).where(and(eq(items.companyId, companyId), eq(items.productCode, r.productCode)));
        if (!it) {
          await tx.insert(items).values({ companyId, kind: 'vehicle', productCode: r.productCode, name: r.productName ?? r.productCode, dmsName: r.productName, tracking: 'serial', source: 'dms' });
          created++;
        }
        stock.push({ warehouseId: imp.warehouseId!, itemKind: 'vehicle', productCode: r.productCode, serial: r.vin, qty: new Decimal(1), value: new Decimal(r.cost) });
      }
    } else if (imp.kind === 'customers') {
      for (const r of imp.rows as CustomerRow[]) {
        let id: string | undefined;
        if (r.phone) id = (await tx.select({ id: customers.id }).from(customers).where(and(eq(customers.companyId, companyId), eq(customers.phone, r.phone))))[0]?.id;
        // W19: không có SĐT mà có mã số thuế → ghép khách đã có cùng mã số thuế (không tách nợ sang hồ sơ mới).
        if (!id && r.taxCode) id = (await tx.select({ id: customers.id }).from(customers).where(and(eq(customers.companyId, companyId), eq(customers.taxCode, r.taxCode))))[0]?.id;
        // W40 (Gemini vòng 9): không SĐT, không MST mà cùng mã khách KiotViet → cùng một khách.
        if (!id && r.code) id = (await tx.select({ id: customers.id }).from(customers).where(and(eq(customers.companyId, companyId), eq(customers.code, r.code))))[0]?.id;
        if (!id) {
          // W29: giữ mã khách KiotViet (KH…) nếu chưa trùng mã khách khác.
          const keep = r.code && !(await tx.select({ id: customers.id }).from(customers).where(and(eq(customers.companyId, companyId), eq(customers.code, r.code))))[0];
          const [c] = await tx.insert(customers).values({ companyId, name: r.name, phone: r.phone, address: r.address, taxCode: r.taxCode, ...(keep ? { code: r.code } : {}) }).returning({ id: customers.id });
          id = c!.id;
          created++;
        }
        const d = new Decimal(r.debt);
        // Kiểm tra 13/12 (vòng 5, lỗi 1): phiếu đảo (hủy đầu kỳ) cũng mang ghi chú này và ở trạng thái posted → phải loại ra,
        // không thì hủy rồi nhập lại là bỏ qua hết nợ.
        // W40 (Gemini vòng 9): nợ khách KiotViet là nợ chung công ty → file khách của chi nhánh thứ hai không ghi lại nợ đầu kỳ đã ghi.
        if (!d.isZero()) {
          const [had] = await tx.execute<{ n: number }>(
            sql`select count(*)::int n from money_ledger l join documents x on x.id = l.doc_id where l.partner = ${id} and l.account in ('ar_customer', 'customer_deposit') and l.memo like '%đầu kỳ (KiotViet)%' and x.status = 'posted' and x.reverses_id is null`,
          ).then((x) => x.rows);
          if (had && had.n > 0) {
            debtSkipped++;
            continue;
          }
        }
        if (d.gt(0)) m.push({ account: 'ar_customer', partner: id, amount: d, memo: 'Nợ đầu kỳ (KiotViet)' });
        if (d.lt(0)) m.push({ account: 'customer_deposit', partner: id, amount: d, memo: 'Khách trả trước đầu kỳ (KiotViet)' });
      }
    } else {
      const c = (imp.rows as CashRow[])[0]!;
      if (new Decimal(c.cash).gt(0)) m.push({ account: 'cash', amount: new Decimal(c.cash), memo: 'Tiền mặt đầu kỳ' });
      if (new Decimal(c.bank).gt(0)) m.push({ account: 'bank', amount: new Decimal(c.bank), memo: 'Tiền ngân hàng đầu kỳ' });
    }
    const stockValue = stock.reduce((s, l) => s.plus(l.value), new Decimal(0));
    if (stockValue.gt(0)) m.push({ account: 'inventory', amount: stockValue, memo: 'Tồn kho đầu kỳ' });
    const sum = m.reduce((s, l) => s.plus(l.amount), new Decimal(0));
    if (!sum.isZero()) m.push({ account: 'opening_balance', amount: sum.neg(), memo: 'Đối ứng đầu kỳ' });
    const doc = await engine.post({ id: p.key, docType: 'OB', branchId: p.branchId, createdBy: p.userId, stock, money: m, payload: { openingImportId: imp.id, kind: imp.kind } }, tx);
    const [r] = await tx.update(openingImports).set({ status: 'posted', docId: doc.doc.id, postedAt: p.now }).where(eq(openingImports.id, imp.id)).returning();
    await audit(tx, { actor: p.actor, action: 'post_opening', entity: 'opening_imports', entityId: imp.id, after: { kind: imp.kind, docNo: doc.doc.docNo, created } });
    return { import: r!, duplicate: false, docNo: doc.doc.docNo, created, debtSkipped };
  });
}

export async function discardOpening(db: Db, p: { id: string; branchId: string }) {
  const [r] = await db
    .update(openingImports)
    .set({ status: 'discarded' })
    .where(and(eq(openingImports.id, p.id), eq(openingImports.branchId, p.branchId), eq(openingImports.status, 'preview')))
    .returning();
  if (!r) throw new DomainError('OPENING_NOT_FOUND', 'Không có bản xem trước để bỏ.', 404);
  return r;
}

/** Ngày bắt đầu dùng PM: từ ngày này bật cảnh báo "chỉ có trên DMS" (đơn, LSC, DO cũ trước đó không báo). */
export async function goLive(db: Db, p: { branchId: string; date: string; actor: string }) {
  const [y, m, d] = p.date.split('-').map(Number);
  return db.transaction(async (tx) => {
    const [b] = await tx.update(branches).set({ dmsAlertsFrom: vnToUtc(y!, m!, d!) }).where(eq(branches.id, p.branchId)).returning();
    await audit(tx, { actor: p.actor, action: 'go_live', entity: 'branches', entityId: p.branchId, after: { date: p.date } });
    return { branchId: b!.id, dmsAlertsFrom: b!.dmsAlertsFrom };
  });
}

/** Hủy phần đầu kỳ đã ghi (đảo chứng từ OB) để nhập lại phần đó. Khách, mã hàng đã tạo vẫn giữ (nhập lại sẽ dùng lại). */
export async function cancelOpening(db: Db, engine: PostingEngine, p: { id: string; key: string; branchId: string; reason: string; userId: string; actor: string }) {
  return db.transaction(async (tx) => {
    const [imp] = await tx.select().from(openingImports).where(eq(openingImports.id, p.id)).for('update');
    if (!imp || imp.branchId !== p.branchId) throw new DomainError('OPENING_NOT_FOUND', 'Không tìm thấy phần đầu kỳ này.', 404);
    if (imp.status !== 'posted' || !imp.docId) throw new DomainError('OPENING_NOT_POSTED', 'Phần này chưa ghi, chỉ cần Bỏ.');
    const r = await engine.cancel({ id: p.key, docId: imp.docId, reason: p.reason, by: p.userId }, tx);
    await audit(tx, { actor: p.actor, action: 'opening_cancel', entity: 'opening_imports', entityId: imp.id, before: snapshot(imp), after: { docId: imp.docId, reason: p.reason } });
    return { import: imp, docNo: r.doc.docNo, duplicate: r.duplicate };
  });
}

/** Việc chuyển đổi của chi nhánh: phần nào đã ghi, xe DMS còn chưa có trên PM, ngày bắt đầu dùng. */
export async function openingStatus(q: Q, branchId: string) {
  const imps = await q.select().from(openingImports).where(eq(openingImports.branchId, branchId)).orderBy(desc(openingImports.createdAt));
  const reversed = new Set(
    (await q.execute<{ reverses_id: string }>(sql`select reverses_id from documents where reverses_id is not null and branch_id = ${branchId}`)).rows.map((r) => r.reverses_id),
  );
  const done = (k: OpeningKind) => imps.some((i) => i.kind === k && i.status === 'posted' && i.docId && !reversed.has(i.docId));
  const snap = await q.select({ vin: dmsWarehouseScooters.vin }).from(dmsWarehouseScooters).where(eq(dmsWarehouseScooters.branchId, branchId));
  let missing = 0;
  for (const s of snap) if (!(await whereIsSerial(q, s.vin))) missing++;
  const [b] = await q.select({ d: branches.dmsAlertsFrom }).from(branches).where(eq(branches.id, branchId));
  return {
    parts: done('parts'),
    customers: done('customers'),
    cash: done('cash'),
    vehiclesMissing: missing,
    goLive: b?.d ?? null,
    imports: imps.map(({ rows: _rows, ...i }) => ({ ...i, errorCount: (i.errors as Err[]).length, cancelled: !!i.docId && reversed.has(i.docId) })),
  };
}

export async function openingView(q: Q, branchId: string, id: string) {
  const [r] = await q.select().from(openingImports).where(eq(openingImports.id, id));
  if (!r || r.branchId !== branchId) throw new DomainError('OPENING_NOT_FOUND', 'Không tìm thấy bản xem trước.', 404);
  return r;
}
