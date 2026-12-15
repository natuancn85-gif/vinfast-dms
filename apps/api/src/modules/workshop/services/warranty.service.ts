/**
 * T11 / QT-07 — bảo hành W1: kiểm hạn xe và hạng mục ngay lúc lập lệnh (ngoài điều kiện → quản lý duyệt),
 * quét phụ tùng cũ vào kho xác (chứng từ XC), hồ sơ ĐXBH tự gom + bảng chép, theo dõi tới khi có quyết định (chứng từ QB).
 * Trạng thái ĐXBH, WCS, tiền: đọc từ file DMS (T12A `dms_warranty_claims`), không gõ.
 */
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import {
  branches,
  dmsSalesOrders,
  dmsWarrantyClaims,
  items,
  repairOrderLines,
  repairOrders,
  roTechLogs,
  serialUnits,
  vehicleSales,
  warehouses,
  warrantyPolicies,
  wtyBookings,
  wtyDecisions,
  wtyParts,
  type Db,
  type Tx,
} from '@vin/db';
import { Decimal, dmsLabel, money, type DmsFieldKey } from '@vin/shared';
import { DomainError } from '../../../common/domain-error.js';
import { syncAlerts } from '../../alerts/index.js';
import { assertApproveLevel, hasBranchPermission } from '../../approvals/index.js';
import { companyOfBranch, customerDebt } from '../../cash/index.js';
import type { MoneyLine, PostingEngine } from '../../ledger/index.js';
import { audit } from '../../platform/index.js';
import { claimMissing, isExcluded, pickPolicy, WARRANTY_ALERTS, WARRANTY_THRESHOLDS, warrantyAlerts, warrantyState, type WarrantyState } from './warranty-rules.js';

type Q = Db | Tx;
const D = (v: string | null | undefined) => new Decimal(v ?? '0');
const isRejected = (s: string, locked: string | null) => /từ chối|tu choi|khóa|khoá/i.test(s) || /^(có|co|x|true|1)$/i.test((locked ?? '').trim());

/** Hạn bảo hành xe: tính từ ngày giao (đơn bán xe PM, hoặc file Đơn hàng XMĐ & Pin), theo chính sách mẫu xe. */
export async function vehicleWarranty(q: Q, companyId: string, vinIn: string, odometer: number | null, at: Date): Promise<WarrantyState & { productCode: string | null }> {
  const vin = vinIn.trim().toUpperCase();
  const [sale] = await q
    .select({ at: vehicleSales.deliveredAt, productCode: vehicleSales.productCode })
    .from(vehicleSales)
    .innerJoin(branches, eq(branches.id, vehicleSales.branchId))
    .where(and(eq(vehicleSales.vin, vin), eq(vehicleSales.status, 'delivered'), eq(branches.companyId, companyId)));
  const [so] = sale ? [] : await q.select({ at: dmsSalesOrders.deliveredAt, productCode: dmsSalesOrders.productCode }).from(dmsSalesOrders).where(eq(dmsSalesOrders.vin, vin)).limit(1);
  const [card] = await q.select({ productCode: serialUnits.productCode }).from(serialUnits).where(and(eq(serialUnits.companyId, companyId), eq(serialUnits.serial, vin)));
  const productCode = sale?.productCode ?? so?.productCode ?? card?.productCode ?? null;
  const policies = await q.select().from(warrantyPolicies).where(eq(warrantyPolicies.companyId, companyId));
  const pol = pickPolicy(policies, productCode);
  return { ...warrantyState({ start: sale?.at ?? so?.at ?? null, months: pol?.months ?? WARRANTY_THRESHOLDS.defaultMonths, maxKm: pol?.maxKm ?? null, odometer, at }), productCode };
}

/**
 * Dòng Phân loại TT = Bảo hành: xe phải còn hạn, hạng mục phải được bảo hành. Ngoài điều kiện: người có quyền duyệt
 * (quản lý) lập thì ghi người duyệt + lý do (APV_WTY_EXPIRED theo 06), người khác thì chặn.
 */
export async function checkWarrantyLines(tx: Tx, p: { branchId: string; vin: string; odometer: number | null; codes: string[]; canApprove: boolean; userId: string; now: Date }) {
  if (!p.codes.length) return null;
  const companyId = await companyOfBranch(tx, p.branchId);
  const w = await vehicleWarranty(tx, companyId, p.vin, p.odometer, p.now);
  const its = await tx.select({ code: items.productCode, name: items.name, wtyExcluded: items.wtyExcluded }).from(items).where(and(eq(items.companyId, companyId), inArray(items.productCode, p.codes)));
  const excluded = its.filter(isExcluded).map((i) => i.code);
  const reasons: string[] = [];
  if (w.status !== 'valid') reasons.push(`xe ${w.status === 'expired' ? w.reason : 'chưa rõ hạn bảo hành: ' + w.reason}`);
  if (excluded.length) reasons.push(`hạng mục không bảo hành: ${excluded.join(', ')}`);
  if (!reasons.length) return null;
  if (!p.canApprove) throw new DomainError(excluded.length ? 'WTY_ITEM_EXCLUDED' : 'WTY_NEEDS_APPROVAL', `Dòng bảo hành cần quản lý duyệt: ${reasons.join('; ')}.`, 403);
  return { approvedBy: p.userId, reason: reasons.join('; ') };
}

async function scrapWarehouse(q: Q, branchId: string) {
  const [w] = await q.select().from(warehouses).where(and(eq(warehouses.branchId, branchId), eq(warehouses.kind, 'scrap')));
  if (!w) throw new DomainError('SCRAP_WAREHOUSE_MISSING', 'Chi nhánh chưa có Kho xác.');
  return w;
}

/** Số phụ tùng cũ đã quét theo dòng lệnh. */
export async function scrapCount(q: Q, roId: string): Promise<Map<string, number>> {
  const rows = await q.select({ l: wtyParts.roLineId, n: sql<number>`count(*)::int` }).from(wtyParts).where(eq(wtyParts.roId, roId)).groupBy(wtyParts.roLineId);
  return new Map(rows.map((r) => [r.l, r.n]));
}

/** Dòng phụ tùng bảo hành còn thiếu phụ tùng cũ (chặn đóng lệnh). */
export async function missingScrap(q: Q, roId: string) {
  const lines = await q.select().from(repairOrderLines).where(and(eq(repairOrderLines.roId, roId), eq(repairOrderLines.payType, 'warranty'), eq(repairOrderLines.lineType, 'part')));
  const got = await scrapCount(q, roId);
  return lines.map((l) => ({ productCode: l.productCode, need: D(l.qty).toNumber() - (got.get(l.id) ?? 0) })).filter((x) => x.need > 0);
}

/** KTV quét phụ tùng cũ khi tháo: vào kho xác (giá trị 0), kèm serial mới, mã hư hỏng, ảnh. */
export async function recordWtyPart(
  db: Db,
  engine: PostingEngine,
  p: { key: string; roId: string; branchId: string; userId: string; dto: { lineId: string; newSerial?: string; oldSerial: string; faultCode: string; photos: string[] } },
) {
  return db.transaction(async (tx) => {
    const [ro] = await tx.select().from(repairOrders).where(eq(repairOrders.id, p.roId)).for('update');
    if (!ro || ro.branchId !== p.branchId) throw new DomainError('RO_NOT_FOUND', 'Không tìm thấy lệnh sửa chữa.', 404);
    const [dup] = await tx.select().from(wtyParts).where(eq(wtyParts.scrapDocId, p.key));
    // QA 14/12 vòng 4 (lỗi 5): khóa trùng của lệnh khác, hoặc bấm lại mà đã đổi dòng / serial cũ → báo, không trả phụ tùng đã quét trước như serial mới.
    if (dup && (dup.roId !== ro.id || dup.roLineId !== p.dto.lineId || dup.oldSerial !== p.dto.oldSerial.trim().toUpperCase()))
      throw new DomainError('IDEMPOTENCY_CONFLICT', 'Lần bấm trước đã quét một phụ tùng cũ khác. Tải lại lệnh để xem phụ tùng đã quét.', 409);
    if (dup) return { part: dup, duplicate: true };
    if (ro.status !== 'in_progress' && ro.status !== 'done') throw new DomainError('RO_BAD_STATUS', 'Chỉ quét phụ tùng cũ khi lệnh đang làm.');
    const [line] = await tx.select().from(repairOrderLines).where(eq(repairOrderLines.id, p.dto.lineId));
    if (!line || line.roId !== ro.id || line.payType !== 'warranty' || line.lineType !== 'part') throw new DomainError('WTY_LINE_INVALID', 'Chọn dòng phụ tùng bảo hành của lệnh này.');
    const n = (await scrapCount(tx, ro.id)).get(line.id) ?? 0;
    if (n >= D(line.qty).toNumber()) throw new DomainError('WTY_SCRAP_TOO_MANY', `Dòng ${line.productCode} đã quét đủ ${n} phụ tùng cũ.`);
    const oldSerial = p.dto.oldSerial.trim().toUpperCase();
    const [taken] = await tx.select({ id: wtyParts.id }).from(wtyParts).where(and(eq(wtyParts.productCode, line.productCode), eq(wtyParts.oldSerial, oldSerial)));
    if (taken) throw new DomainError('WTY_OLD_SERIAL_TAKEN', `Serial cũ ${oldSerial} đã quét ở lệnh khác.`, 409);
    const wh = await scrapWarehouse(tx, p.branchId);
    const doc = await engine.post(
      { id: p.key, docType: 'XC', branchId: p.branchId, createdBy: p.userId, stock: [{ warehouseId: wh.id, itemKind: 'part', productCode: line.productCode, serial: oldSerial, qty: new Decimal(1), value: new Decimal(0) }], money: [], payload: { roId: ro.id } },
      tx,
    );
    const [part] = await tx
      .insert(wtyParts)
      .values({ roId: ro.id, roLineId: line.id, productCode: line.productCode, newSerial: p.dto.newSerial?.trim().toUpperCase() ?? null, oldSerial, faultCode: p.dto.faultCode, photos: p.dto.photos, scrapWarehouseId: wh.id, scrapDocId: doc.doc.id, createdBy: p.userId })
      .returning();
    return { part: part!, duplicate: false, docNo: doc.doc.docNo };
  });
}

/** Hồ sơ ĐXBH tự gom từ lệnh + bảng chép sang DMS; `missing` = còn thiếu gì. */
export async function claimDossier(q: Q, branchId: string, roId: string) {
  const [ro] = await q.select().from(repairOrders).where(eq(repairOrders.id, roId));
  if (!ro || ro.branchId !== branchId) throw new DomainError('RO_NOT_FOUND', 'Không tìm thấy lệnh sửa chữa.', 404);
  const lines = (await q.select().from(repairOrderLines).where(eq(repairOrderLines.roId, roId)).orderBy(asc(repairOrderLines.lineNo))).filter((l) => l.payType === 'warranty');
  if (!lines.length) throw new DomainError('RO_NO_WARRANTY', 'Lệnh không có dòng bảo hành.');
  const parts = await q.select().from(wtyParts).where(eq(wtyParts.roId, roId)).orderBy(asc(wtyParts.createdAt));
  const tech = await q.select({ photos: roTechLogs.photos }).from(roTechLogs).where(eq(roTechLogs.roId, roId));
  const photos = [...tech.flatMap((t) => t.photos), ...parts.flatMap((x) => x.photos)];
  const companyId = await companyOfBranch(q, branchId);
  const w = await vehicleWarranty(q, companyId, ro.vin, ro.odometer, ro.openedAt);
  const f = (key: DmsFieldKey, value: string | number | null | undefined) => ({ key, label: dmsLabel(key), value: value === null || value === undefined ? '' : String(value) });
  const labor = lines.filter((l) => l.lineType === 'labor');
  const partLines = lines.filter((l) => l.lineType === 'part');
  const gross = (l: (typeof lines)[number]) => D(l.unitPrice).mul(l.qty).toDecimalPlaces(0, Decimal.ROUND_HALF_UP);
  const laborAmt = labor.reduce((s, l) => s.plus(gross(l)), new Decimal(0));
  const partsAmt = partLines.reduce((s, l) => s.plus(gross(l)), new Decimal(0));
  const missing = claimMissing({
    lines: lines.map((l) => ({ id: l.id, lineType: l.lineType, productCode: l.productCode, qty: D(l.qty), scrapped: parts.filter((x) => x.roLineId === l.id).length })),
    odometer: ro.odometer,
    photos: photos.length,
    faultCodes: parts.length,
  });
  // W40 (Gemini vòng 7): một lệnh có thể có nhiều ĐXBH → trả đủ danh sách (dms = ĐXBH đầu theo số, giữ như cũ).
  const wcs = ro.dmsRoNo ? await q.select().from(dmsWarrantyClaims).where(eq(dmsWarrantyClaims.dmsRoNo, ro.dmsRoNo)).orderBy(asc(dmsWarrantyClaims.dmsWcNo)) : [];
  const wc = wcs[0];
  return {
    roId: ro.id,
    roNo: ro.roNo,
    ready: !missing.length,
    missing,
    warranty: w,
    approvals: lines.filter((l) => l.wtyApprovedBy).map((l) => ({ productCode: l.productCode, reason: l.wtyApprovalReason })),
    head: [f('dmsRoNo', ro.dmsRoNo), f('vin', ro.vin), f('odometer', ro.odometer), f('roOpenedAt', ro.openedAt.toISOString().slice(0, 10).split('-').reverse().join('/'))],
    labor: labor.map((l) => [f('itemCode', l.productCode), f('itemName', l.name), f('qty', D(l.qty).toString()), f('unitPrice', D(l.unitPrice).toFixed(0))]),
    parts: parts.map((x) => [f('itemCode', x.productCode), f('partSerialNew', x.newSerial), f('partSerialOld', x.oldSerial), f('faultCode', x.faultCode)]),
    totals: [f('laborAmountRequested', laborAmt.toFixed(0)), f('partsAmountRequested', partsAmt.toFixed(0)), f('totalRequested', laborAmt.plus(partsAmt).toFixed(0))],
    photos,
    dms: wc ? { dmsWcNo: wc.dmsWcNo, dmsStatus: wc.dmsStatus, approvedAmount: wc.approvedAmount, dmsWcsNo: wc.dmsWcsNo } : null,
    dmsAll: wcs.map((x) => ({ dmsWcNo: x.dmsWcNo, dmsStatus: x.dmsStatus, requested: x.totalRequested, approvedAmount: x.approvedAmount, dmsWcsNo: x.dmsWcsNo })),
  };
}

// ---------------------------------------------------------------- chính sách, danh mục

export async function setPolicy(db: Db, branchId: string, dto: { modelPrefix: string; months: number; maxKm?: number }, actor: string, userId?: string) {
  const companyId = await companyOfBranch(db, branchId);
  return db.transaction(async (tx) => {
    const v = { companyId, modelPrefix: dto.modelPrefix.toUpperCase(), months: dto.months, maxKm: dto.maxKm ?? null };
    // Kiểm tra 13/12 (vòng 4, lỗi 4): số tháng / số km bảo hành quyết định dòng "VinFast trả" có phải duyệt không
    // → chỉ chủ đại lý thêm / đổi (trước: ai sửa được danh mục dịch vụ cũng kéo dài hạn để lách kiểm).
    const [old] = await tx.select().from(warrantyPolicies).where(and(eq(warrantyPolicies.companyId, companyId), eq(warrantyPolicies.modelPrefix, v.modelPrefix)));
    const changed = !old || old.months !== v.months || (old.maxKm ?? null) !== v.maxKm;
    if (changed && userId && !(await hasBranchPermission(tx, userId, branchId, 'approve.owner')))
      throw new DomainError('NEEDS_OWNER_APPROVAL', 'Thêm hoặc đổi thời hạn bảo hành (số tháng, số km): chủ đại lý làm.', 403);
    const [r] = await tx.insert(warrantyPolicies).values(v).onConflictDoUpdate({ target: [warrantyPolicies.companyId, warrantyPolicies.modelPrefix], set: { months: v.months, maxKm: v.maxKm } }).returning();
    await audit(tx, { actor, action: 'upsert', entity: 'warranty_policies', entityId: r!.id, after: v });
    return r!;
  });
}
export async function listPolicies(q: Q, branchId: string) {
  return q.select().from(warrantyPolicies).where(eq(warrantyPolicies.companyId, await companyOfBranch(q, branchId))).orderBy(asc(warrantyPolicies.modelPrefix));
}
export async function setExcluded(db: Db, branchId: string, productCode: string, excluded: boolean, actor: string, userId?: string) {
  const companyId = await companyOfBranch(db, branchId);
  return db.transaction(async (tx) => {
    // Kiểm tra 13/12 (vòng 10, lỗi 3): bỏ dấu "không bảo hành" là bỏ luôn bước quản lý duyệt dòng bảo hành của mã đó → chỉ quản lý bỏ.
    if (!excluded && userId && !(await hasBranchPermission(tx, userId, branchId, 'approve.manager')))
      throw new DomainError('NEEDS_MANAGER', 'Bỏ dấu "không được bảo hành" của một mã: quản lý làm.', 403);
    const [r] = await tx.update(items).set({ wtyExcluded: excluded }).where(and(eq(items.companyId, companyId), eq(items.productCode, productCode))).returning();
    if (!r) throw new DomainError('ITEM_NOT_FOUND', `Không có mã ${productCode}.`, 404);
    await audit(tx, { actor, action: 'wty_excluded', entity: 'items', entityId: r.id, after: { excluded } });
    return { productCode: r.productCode, wtyExcluded: r.wtyExcluded };
  });
}

// ---------------------------------------------------------------- quyết định khi bị từ chối / duyệt thiếu

/**
 * Khách trả: ghi khách nợ + doanh thu xưởng phần đó, giá vốn tương ứng chuyển từ "chờ VinFast" sang giá vốn.
 * Đại lý chịu: giá vốn tương ứng chuyển sang chi phí đại lý. Giá vốn chia theo tỉ lệ số tiền / tổng yêu cầu.
 */
export async function decideWarranty(db: Db, engine: PostingEngine, p: { key: string; branchId: string; userId: string; actor: string; dto: { roId: string; dmsWcNo: string; bearer: 'customer' | 'dealer'; amount: string; note?: string }; now: Date }) {
  // eslint-disable-next-line complexity -- nợ kỹ thuật W51 (docs/no-ky-thuat.md)
  return db.transaction(async (tx) => {
    const [old] = await tx.select().from(wtyDecisions).where(eq(wtyDecisions.id, p.key));
    // Kiểm tra 13/12 (vòng 8, lỗi 5): khóa trùng của lệnh / chi nhánh khác thì không trả quyết định đó ra.
    if (old && (old.branchId !== p.branchId || old.roId !== p.dto.roId)) throw new DomainError('IDEMPOTENCY_CONFLICT', 'Khóa gửi trùng đã dùng cho việc khác', 409);
    // QA 14/12 vòng 3 (lỗi 4): bấm lại cùng khóa mà đã đổi ai chịu / số tiền / ĐXBH → báo, không trả quyết định cũ như đã ghi theo số mới.
    if (old && (old.dmsWcNo !== p.dto.dmsWcNo || old.bearer !== p.dto.bearer || !money(old.amount).eq(money(p.dto.amount))))
      throw new DomainError('IDEMPOTENCY_CONFLICT', `Lần bấm trước đã ghi: ${old.bearer === 'customer' ? 'khách trả' : 'đại lý chịu'} ${money(old.amount).toFixed(0)}đ. Tải lại để xem quyết định đã ghi.`, 409);
    if (old) return { decision: old, duplicate: true };
    const [ro] = await tx.select().from(repairOrders).where(eq(repairOrders.id, p.dto.roId)).for('update');
    if (!ro || ro.branchId !== p.branchId) throw new DomainError('RO_NOT_FOUND', 'Không tìm thấy lệnh sửa chữa.', 404);
    const [wc] = await tx.select().from(dmsWarrantyClaims).where(eq(dmsWarrantyClaims.dmsWcNo, p.dto.dmsWcNo));
    if (!wc || !ro.dmsRoNo || wc.dmsRoNo !== ro.dmsRoNo) throw new DomainError('WTY_CLAIM_NOT_OF_RO', `ĐXBH ${p.dto.dmsWcNo} không thuộc lệnh này (theo file DMS).`);
    // W43 (Gemini G3): giá vốn chuyển khỏi "chờ VinFast" chia theo dòng bảo hành của lệnh: lệnh chưa đóng thì dòng còn đổi
    // và giá vốn chưa vào "chờ VinFast" → chốt trước khi đóng làm tài khoản này lệch.
    if (ro.status !== 'closed') throw new DomainError('RO_NOT_CLOSED', `Lệnh ${ro.roNo} chưa đóng: đóng lệnh rồi mới chốt phần bảo hành bị từ chối / duyệt thiếu.`);
    const rejected = isRejected(wc.dmsStatus, wc.locked);
    const diff = rejected ? D(wc.totalRequested) : D(wc.totalRequested).minus(D(wc.approvedAmount));
    const done = await tx.select({ s: sql<string>`coalesce(sum(${wtyDecisions.amount}), 0)` }).from(wtyDecisions).where(eq(wtyDecisions.dmsWcNo, wc.dmsWcNo));
    const left = diff.minus(done[0]!.s);
    const amount = money(p.dto.amount);
    if (!rejected && wc.approvedAmount === null) throw new DomainError('WTY_NOT_DECIDED_BY_VF', 'VinFast chưa duyệt / từ chối ĐXBH này.');
    if (amount.lte(0) || amount.gt(left)) throw new DomainError('WTY_DECISION_AMOUNT', `Số tiền phải từ 1đ tới ${left.toFixed(0)}đ (phần bị từ chối / duyệt thiếu chưa quyết).`);
    if (p.dto.bearer === 'customer' && !ro.customerId) throw new DomainError('RO_NO_CUSTOMER', 'Lệnh không có khách.');
    // Kiểm tra 13/12 (vòng 10, lỗi 2): "khách trả" ghi khách nợ. Đóng lệnh cho nợ quá 5 triệu phải chủ đại lý, ghi nợ ở đây cũng xét
    // cùng ngưỡng trên tổng nợ của khách sau khi ghi.
    if (p.dto.bearer === 'customer')
      await assertApproveLevel(tx, { userId: p.userId, branchId: p.branchId, kind: 'ro_debt', amount: amount.plus(Decimal.max(0, await customerDebt(tx, ro.customerId!))) });

    const wl = await tx.select().from(repairOrderLines).where(and(eq(repairOrderLines.roId, ro.id), eq(repairOrderLines.payType, 'warranty')));
    const wCost = wl.reduce((s, l) => s.plus(l.cost), new Decimal(0));
    // W40 (Gemini vòng 7): cùng cách chia với lúc ghi sổ ĐXBH được duyệt (mẫu số = tổng đề nghị mọi ĐXBH của lệnh), khóa theo lệnh,
    // và không chuyển quá phần giá vốn lệnh còn lại (đã ghi sổ duyệt + đã quyết trước đó).
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'wty-book-ro:' + ro.id}))`);
    const sibs = await tx.select({ req: dmsWarrantyClaims.totalRequested }).from(dmsWarrantyClaims).where(eq(dmsWarrantyClaims.dmsRoNo, ro.dmsRoNo));
    const den = sibs.reduce((a, x) => a.plus(D(x.req)), new Decimal(0));
    const [bk] = await tx.select({ s: sql<string>`coalesce(sum(${wtyBookings.cost}), 0)` }).from(wtyBookings).where(eq(wtyBookings.roId, ro.id));
    const [dc] = await tx.select({ s: sql<string>`coalesce(sum(${wtyDecisions.cost}), 0)` }).from(wtyDecisions).where(eq(wtyDecisions.roId, ro.id));
    const costLeft = Decimal.max(0, wCost.minus(bk!.s).minus(dc!.s));
    const cost = den.isZero() ? new Decimal(0) : Decimal.min(costLeft, wCost.mul(amount).div(den)).toDecimalPlaces(0, Decimal.ROUND_HALF_UP);
    const m: MoneyLine[] = [];
    if (p.dto.bearer === 'customer') {
      const vatRate = wl[0]?.vatRate ?? 10;
      const net = amount.mul(100).div(100 + vatRate).toDecimalPlaces(0, Decimal.ROUND_HALF_UP);
      m.push({ account: 'ar_customer', partner: ro.customerId!, amount, memo: `Bảo hành ${wc.dmsWcNo}: khách trả` });
      m.push({ account: 'revenue_service', amount: net.neg(), memo: `Bảo hành ${wc.dmsWcNo}: khách trả` });
      if (amount.minus(net).gt(0)) m.push({ account: 'vat_output', amount: amount.minus(net).neg(), memo: `Bảo hành ${wc.dmsWcNo}: khách trả` });
      if (cost.gt(0)) m.push({ account: 'cogs', amount: cost, memo: `Bảo hành ${wc.dmsWcNo}` }, { account: 'wty_pending', amount: cost.neg(), memo: `Bảo hành ${wc.dmsWcNo}` });
    } else if (cost.gt(0)) {
      m.push({ account: 'dealer_expense', amount: cost, memo: `Bảo hành ${wc.dmsWcNo}: đại lý chịu` }, { account: 'wty_pending', amount: cost.neg(), memo: `Bảo hành ${wc.dmsWcNo}: đại lý chịu` });
    }
    const doc = await engine.post({ id: p.key, docType: 'QB', branchId: p.branchId, createdBy: p.userId, stock: [], money: m, payload: { roId: ro.id, dmsWcNo: wc.dmsWcNo, bearer: p.dto.bearer } }, tx);
    const [r] = await tx
      .insert(wtyDecisions)
      .values({ id: p.key, branchId: p.branchId, roId: ro.id, dmsWcNo: wc.dmsWcNo, bearer: p.dto.bearer, amount: amount.toFixed(0), cost: cost.toFixed(0), note: p.dto.note ?? null, docId: doc.doc.id, decidedBy: p.userId })
      .returning();
    await audit(tx, { actor: p.actor, action: 'wty_decision', entity: 'repair_orders', entityId: ro.id, after: { dmsWcNo: wc.dmsWcNo, bearer: p.dto.bearer, amount: amount.toFixed(0) } });
    await syncWarrantyAlerts(tx, p.branchId, p.now);
    return { decision: r!, duplicate: false, docNo: doc.doc.docNo };
  });
}

// ---------------------------------------------------------------- cảnh báo

export async function syncWarrantyAlerts(tx: Tx, branchId: string, now: Date) {
  const ros = await tx
    .select({ ro: repairOrders, wtyLines: sql<number>`count(${repairOrderLines.id})::int` })
    .from(repairOrders)
    .innerJoin(repairOrderLines, and(eq(repairOrderLines.roId, repairOrders.id), eq(repairOrderLines.payType, 'warranty')))
    .where(and(eq(repairOrders.branchId, branchId), sql`${repairOrders.status} in ('done','closed')`, sql`${repairOrders.openedAt} > now() - interval '365 days'`))
    .groupBy(repairOrders.id);
  const rows = [];
  for (const { ro, wtyLines } of ros) rows.push({ id: ro.id, roNo: ro.roNo, status: ro.status, closedAt: ro.closedAt, dmsRoNo: ro.dmsRoNo, wtyLines, missingScrap: ro.status === 'done' ? (await missingScrap(tx, ro.id)).reduce((s, x) => s + x.need, 0) : 0 });
  const roNos = rows.map((r) => r.dmsRoNo).filter((x): x is string => !!x);
  const wcs = roNos.length ? await tx.select().from(dmsWarrantyClaims).where(inArray(dmsWarrantyClaims.dmsRoNo, roNos)) : [];
  const decided = new Set((await tx.select({ w: wtyDecisions.dmsWcNo }).from(wtyDecisions).where(eq(wtyDecisions.branchId, branchId))).map((x) => x.w));
  const scrap = await tx
    .select({ id: wtyParts.id, productCode: wtyParts.productCode, oldSerial: wtyParts.oldSerial, at: wtyParts.createdAt })
    .from(wtyParts)
    .innerJoin(warehouses, eq(warehouses.id, wtyParts.scrapWarehouseId))
    .where(and(eq(warehouses.branchId, branchId), sql`exists (select 1 from stock_ledger s where s.serial = ${wtyParts.oldSerial} and s.warehouse_id = ${wtyParts.scrapWarehouseId} group by s.serial having sum(s.qty) > 0)`));
  const current = warrantyAlerts({
    ros: rows,
    wcs: wcs.map((w) => ({ dmsWcNo: w.dmsWcNo, dmsRoNo: w.dmsRoNo, totalRequested: D(w.totalRequested), approvedAmount: w.approvedAmount === null ? null : D(w.approvedAmount), rejected: isRejected(w.dmsStatus, w.locked) })),
    decided,
    scrap,
    now,
  });
  await syncAlerts(tx, { branchId, codes: WARRANTY_ALERTS, current, now, resolvedBy: 'tự động (bảo hành)' });
}
