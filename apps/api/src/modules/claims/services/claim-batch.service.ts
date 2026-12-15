/**
 * T12B (QT-08) — đợt claim hỗ trợ bán xe (DC) mỗi tuần một đợt, 3 bước:
 * 1. PM mở đợt: tick sẵn xe đủ điều kiện (đã giao, đã xuất hóa đơn, DMS "Chưa tạo" hoặc chưa có trong file), người làm bỏ tick nếu cần.
 * 2. PM tạo bộ hồ sơ: Bảng kê, ĐNTT, 1 file hóa đơn gộp đúng thứ tự bảng kê, 1 file tri ân gộp (mỗi file ≤ 10MB).
 * 3. Người làm tạo đề nghị trên DMS, tải file, Lưu, Gửi (PM KHÔNG làm thay), rồi bấm "Đã gửi" trên PM → chứng từ CL ghi VinFast nợ.
 * File thứ Hai (Danh sách đơn hàng claim, Đề nghị thanh toán XMĐ) tự gắn Mã đề nghị, trạng thái; bị từ chối → mở lại, sửa, gửi lại.
 */
import { createHash } from 'node:crypto';
import { and, asc, desc, eq, inArray, isNotNull, ne, sql } from 'drizzle-orm';
import {
  branches,
  claimBatches,
  claimBatchLines,
  claimFiles,
  claimPolicies,
  dmsClaimOrders,
  dmsDcClaims,
  documents,
  dmsGsmClaims,
  gsmBookings,
  vehicleSales,
  type Db,
  type Tx,
} from '@vin/db';
import { Decimal, money, vnDay } from '@vin/shared';
import { DomainError } from '../../../common/domain-error.js';
import { syncAlerts } from '../../alerts/index.js';
import { companyOfBranch } from '../../cash/index.js';
import type { PostingEngine } from '../../ledger/index.js';
import { audit, snapshot } from '../../platform/index.js';
import { hasBranchPermission, requireApproval } from '../../approvals/index.js';
import {
  CLAIM_ALERTS,
  claimAlerts,
  dcStage,
  gsmApproved,
  invoiceNoFromFileName,
  isBlocking,
  isClaimNotCreated,
  lineProblems,
  pickClaimPolicy,
  vinFromFileName,
} from './claim-rules.js';

type Q = Db | Tx;
const D = (v: string | null | undefined) => new Decimal(v ?? '0');
const EDITABLE = ['draft', 'built', 'rejected'] as const;

// ---------------------------------------------------------------- chính sách

export async function setClaimPolicy(
  db: Db,
  p: { branchId: string; userId: string; actor: string; dto: { code: string; name: string; modelPrefix?: string; amount: string; validFrom: string; validTo?: string; needsThanks: boolean; note?: string; approvalId?: string } },
) {
  const companyId = await companyOfBranch(db, p.branchId);
  if (p.dto.validTo && p.dto.validTo < p.dto.validFrom) throw new DomainError('CLAIM_POLICY_DATES', 'Ngày hết hạn phải sau ngày bắt đầu.');
  return db.transaction(async (tx) => {
    const v = {
      companyId,
      code: p.dto.code,
      name: p.dto.name,
      modelPrefix: p.dto.modelPrefix ? p.dto.modelPrefix.toUpperCase() : null,
      amount: money(p.dto.amount).toFixed(0),
      validFrom: p.dto.validFrom,
      validTo: p.dto.validTo ?? null,
      needsThanks: p.dto.needsThanks,
      note: p.dto.note ?? null,
      createdBy: p.userId,
    };
    const { companyId: _c, createdBy: _b, ...set } = v;
    // W43 (người thử 09/12): tiền giảm theo chương trình VinFast không tính vào ngưỡng ưu đãi bán xe (VinFast trả lại).
    // Quản lý tự tạo chương trình giả rồi áp cho đơn = giảm giá không ai duyệt. Thêm mới hoặc đổi tiền / mẫu xe / ngày → chủ đại lý duyệt.
    const [old] = await tx.select().from(claimPolicies).where(and(eq(claimPolicies.companyId, companyId), eq(claimPolicies.code, v.code))).for('update');
    const changed = !old || old.amount !== v.amount || (old.modelPrefix ?? null) !== v.modelPrefix || old.validFrom !== v.validFrom || (old.validTo ?? null) !== v.validTo;
    if (changed)
      await requireApproval(tx, {
        branchId: p.branchId,
        userId: p.userId,
        canApprove: await hasBranchPermission(tx, p.userId, p.branchId, 'approve.manager'),
        approvalId: p.dto.approvalId,
        kind: 'vf_program',
        amount: new Decimal(v.amount),
        summary: `Chương trình VinFast ${v.code}: giảm ${v.amount}đ mỗi xe, ${v.modelPrefix ? `mã xe ${v.modelPrefix}` : 'mọi mẫu xe'}, từ ${v.validFrom}${v.validTo ? ` đến ${v.validTo}` : ', chưa có hạn'}`,
        code: 'VF_PROGRAM_NEEDS_OWNER',
        message: 'Thêm hoặc đổi tiền, mẫu xe, ngày của chương trình VinFast cần quản lý duyệt.',
      });
    const [r] = await tx.insert(claimPolicies).values(v).onConflictDoUpdate({ target: [claimPolicies.companyId, claimPolicies.code], set }).returning();
    await audit(tx, { actor: p.actor, action: 'upsert', entity: 'claim_policies', entityId: r!.id, after: set });
    return r!;
  });
}

export async function listClaimPolicies(q: Q, branchId: string) {
  return q.select().from(claimPolicies).where(eq(claimPolicies.companyId, await companyOfBranch(q, branchId))).orderBy(desc(claimPolicies.validFrom), asc(claimPolicies.code));
}

// ---------------------------------------------------------------- xe đủ điều kiện

/** Xe đã giao, đã xuất hóa đơn tới hết ngày `upTo`, chưa nằm ở đợt nào còn hiệu lực, DMS chưa tạo đề nghị. */
export async function eligibleSales(q: Q, branchId: string, upTo: string) {
  const rows = await q
    .select({ sale: vehicleSales, co: dmsClaimOrders })
    .from(vehicleSales)
    .leftJoin(dmsClaimOrders, eq(dmsClaimOrders.dmsSoCode, vehicleSales.dmsSoCode))
    .where(
      and(
        eq(vehicleSales.branchId, branchId),
        eq(vehicleSales.status, 'delivered'),
        isNotNull(vehicleSales.vin),
        isNotNull(vehicleSales.dmsInvoicedAt),
        sql`(${vehicleSales.dmsInvoicedAt} at time zone 'Asia/Ho_Chi_Minh')::date <= ${upTo}::date`,
        sql`not exists (select 1 from ${claimBatchLines} l join ${claimBatches} b on b.id = l.batch_id
              where l.vehicle_sale_id = ${vehicleSales.id} and l.included and b.status <> 'cancelled')`,
      ),
    )
    .orderBy(asc(vehicleSales.dmsInvoicedAt), asc(vehicleSales.dmsSoCode));
  return rows.filter((r) => !r.co || (isClaimNotCreated(r.co.claimStatus) && !r.co.dmsDcNo));
}

// ---------------------------------------------------------------- đợt claim

async function nextBatchNo(tx: Tx, branchId: string, now: Date) {
  const [b] = await tx.select({ code: branches.dmsDealerCode }).from(branches).where(eq(branches.id, branchId));
  const yymm = vnDay(now).slice(2, 7).replace('-', '');
  const prefix = `DC-${b!.code}-${yymm}-`;
  const [{ n }] = (await tx.select({ n: sql<number>`count(*)::int` }).from(claimBatches).where(and(eq(claimBatches.branchId, branchId), sql`${claimBatches.batchNo} like ${prefix + '%'}`))) as [{ n: number }];
  return prefix + String(n + 1).padStart(2, '0');
}

export async function createClaimBatch(db: Db, p: { key: string; branchId: string; userId: string; actor: string; dto: { upTo?: string; note?: string }; now: Date }) {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'claim-batch:' + p.branchId}))`);
    const [old] = await tx.select().from(claimBatches).where(eq(claimBatches.id, p.key));
    if (old) {
      if (old.branchId !== p.branchId) throw new DomainError('IDEMPOTENCY_CONFLICT', 'Khóa gửi trùng đã dùng cho việc khác', 409);
      // QA 14/12 vòng 3 (lỗi 10): bấm lại cùng khóa mà đã đổi ngày "tính tới" → báo, không trả đợt cũ như đợt theo ngày mới.
      if (p.dto.upTo && p.dto.upTo !== old.upTo) throw new DomainError('IDEMPOTENCY_CONFLICT', `Lần bấm trước đã mở đợt ${old.batchNo} tính tới ${old.upTo}. Mở đợt đó để xem; cần ngày khác thì hủy đợt đó rồi mở lại.`, 409);
      return { batch: old, duplicate: true };
    }
    const upTo = p.dto.upTo ?? vnDay(p.now);
    const sales = await eligibleSales(tx, p.branchId, upTo);
    if (!sales.length) throw new DomainError('CLAIM_NOTHING_ELIGIBLE', 'Không có xe nào đủ điều kiện claim (đã giao, đã xuất hóa đơn, chưa có đề nghị).');
    const policies = await listClaimPolicies(tx, p.branchId);
    const batchNo = await nextBatchNo(tx, p.branchId, p.now);
    const [batch] = await tx.insert(claimBatches).values({ id: p.key, branchId: p.branchId, batchNo, upTo, note: p.dto.note ?? null, createdBy: p.userId }).returning();
    let pos = 0;
    for (const { sale, co } of sales) {
      // W25: đơn đã chọn chương trình VinFast lúc bán → claim đúng chương trình đó; chưa chọn thì tự tìm như cũ.
      const pol = (sale.vfPolicyId ? policies.find((x) => x.id === sale.vfPolicyId) : undefined) ?? pickClaimPolicy(policies, sale.productCode, vnDay(sale.dmsInvoicedAt!));
      await tx.insert(claimBatchLines).values({
        batchId: batch!.id,
        vehicleSaleId: sale.id,
        policyId: pol?.id ?? null,
        included: !!pol,
        position: ++pos,
        vin: sale.vin!,
        dmsSoCode: sale.dmsSoCode,
        invoiceNo: co?.dmsEinvoiceNo ?? null,
        invoicedAt: sale.dmsInvoicedAt,
        amount: pol ? pol.amount : '0',
      });
    }
    await refreshBatch(tx, batch!.id);
    await audit(tx, { actor: p.actor, action: 'create', entity: 'claim_batches', entityId: batch!.id, after: { batchNo, upTo, lines: sales.length } });
    const [fresh] = await tx.select().from(claimBatches).where(eq(claimBatches.id, batch!.id));
    return { batch: fresh!, duplicate: false };
  });
}

/** Tính lại vấn đề từng dòng, thứ tự (theo ngày hóa đơn, số hóa đơn), tổng tiền. */
async function refreshBatch(tx: Tx, batchId: string) {
  const lines = await tx
    .select({ l: claimBatchLines, needsThanks: claimPolicies.needsThanks, dmsAmount: dmsClaimOrders.claimAmount })
    .from(claimBatchLines)
    .leftJoin(claimPolicies, eq(claimPolicies.id, claimBatchLines.policyId))
    .leftJoin(dmsClaimOrders, eq(dmsClaimOrders.dmsSoCode, claimBatchLines.dmsSoCode))
    .where(eq(claimBatchLines.batchId, batchId));
  const saleIds = lines.map((x) => x.l.vehicleSaleId);
  const files = saleIds.length ? await tx.select({ sale: claimFiles.vehicleSaleId, kind: claimFiles.kind, invoiceNo: claimFiles.invoiceNo }).from(claimFiles).where(inArray(claimFiles.vehicleSaleId, saleIds)) : [];
  const has = (sale: string, kind: 'invoice' | 'thanks', inv?: string | null) => files.some((f) => f.sale === sale && f.kind === kind && (kind === 'thanks' || f.invoiceNo === inv));
  lines.sort((a, b) => (a.l.invoicedAt?.getTime() ?? 0) - (b.l.invoicedAt?.getTime() ?? 0) || (a.l.invoiceNo ?? '').localeCompare(b.l.invoiceNo ?? ''));
  let total = new Decimal(0);
  let pos = 0;
  for (const { l, needsThanks, dmsAmount } of lines) {
    const problems = lineProblems({
      hasPolicy: !!l.policyId,
      invoiceNo: l.invoiceNo,
      hasInvoiceFile: has(l.vehicleSaleId, 'invoice', l.invoiceNo),
      needsThanks: needsThanks ?? false,
      hasThanksFile: has(l.vehicleSaleId, 'thanks'),
      dmsAmount: dmsAmount ?? null,
      amount: l.amount,
    });
    if (l.included) total = total.plus(l.amount);
    await tx.update(claimBatchLines).set({ problems, position: l.included ? ++pos : 1000 + pos }).where(eq(claimBatchLines.id, l.id));
  }
  await tx.update(claimBatches).set({ total: total.toFixed(0), updatedAt: new Date() }).where(eq(claimBatches.id, batchId));
}

async function lockBatch(tx: Tx, branchId: string, batchId: string) {
  const [b] = await tx.select().from(claimBatches).where(eq(claimBatches.id, batchId)).for('update');
  if (!b || b.branchId !== branchId) throw new DomainError('CLAIM_BATCH_NOT_FOUND', 'Không tìm thấy đợt claim.', 404);
  return b;
}

/** Bỏ tick / tick lại, sửa số hóa đơn. Đợt đã tạo hồ sơ thì quay về nháp (phải tạo lại). */
export async function setBatchLines(db: Db, p: { branchId: string; batchId: string; actor: string; lines: { vehicleSaleId: string; included?: boolean; invoiceNo?: string }[] }) {
  return db.transaction(async (tx) => {
    // Cùng khóa với lúc mở đợt (W10b): hai người tick lại cùng một xe ở hai đợt cùng lúc thì chạy lần lượt, đợt sau thấy xe đã có.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'claim-batch:' + p.branchId}))`);
    const b = await lockBatch(tx, p.branchId, p.batchId);
    if (!(EDITABLE as readonly string[]).includes(b.status)) throw new DomainError('CLAIM_BATCH_LOCKED', 'Đợt đã gửi VinFast: mở lại đợt trước khi sửa.');
    for (const x of p.lines) {
      const [l] = await tx.select().from(claimBatchLines).where(and(eq(claimBatchLines.batchId, b.id), eq(claimBatchLines.vehicleSaleId, x.vehicleSaleId)));
      if (!l) throw new DomainError('CLAIM_LINE_NOT_FOUND', 'Xe không có trong đợt này.', 404);
      if (x.included === true && !l.included) {
        if (!l.policyId) throw new DomainError('CLAIM_NO_POLICY', `Xe ${l.vin} chưa có chính sách hỗ trợ khớp: thêm chính sách trước.`);
        const [other] = await tx
          .select({ no: claimBatches.batchNo })
          .from(claimBatchLines)
          .innerJoin(claimBatches, eq(claimBatches.id, claimBatchLines.batchId))
          .where(and(eq(claimBatchLines.vehicleSaleId, x.vehicleSaleId), eq(claimBatchLines.included, true), ne(claimBatches.id, b.id), ne(claimBatches.status, 'cancelled')));
        if (other) throw new DomainError('CLAIM_SALE_IN_OTHER_BATCH', `Xe ${l.vin} đang ở đợt ${other.no}.`);
      }
      await tx
        .update(claimBatchLines)
        .set({ included: x.included ?? l.included, invoiceNo: x.invoiceNo ?? l.invoiceNo })
        .where(eq(claimBatchLines.id, l.id));
    }
    if (b.status === 'built') await tx.update(claimBatches).set({ status: 'draft', dossier: null }).where(eq(claimBatches.id, b.id));
    await refreshBatch(tx, b.id);
    await audit(tx, { actor: p.actor, action: 'lines', entity: 'claim_batches', entityId: b.id, after: { lines: p.lines } });
    return batchView(tx, p.branchId, b.id);
  });
}

export async function batchView(q: Q, branchId: string, batchId: string) {
  const [b] = await q.select().from(claimBatches).where(eq(claimBatches.id, batchId));
  if (!b || b.branchId !== branchId) throw new DomainError('CLAIM_BATCH_NOT_FOUND', 'Không tìm thấy đợt claim.', 404);
  const lines = await q
    .select({ l: claimBatchLines, policyCode: claimPolicies.code, policyName: claimPolicies.name, model: vehicleSales.model, productCode: vehicleSales.productCode, dmsClaimStatus: dmsClaimOrders.claimStatus, dmsAmount: dmsClaimOrders.claimAmount })
    .from(claimBatchLines)
    .innerJoin(vehicleSales, eq(vehicleSales.id, claimBatchLines.vehicleSaleId))
    .leftJoin(claimPolicies, eq(claimPolicies.id, claimBatchLines.policyId))
    .leftJoin(dmsClaimOrders, eq(dmsClaimOrders.dmsSoCode, claimBatchLines.dmsSoCode))
    .where(eq(claimBatchLines.batchId, b.id))
    .orderBy(asc(claimBatchLines.position));
  const included = lines.filter((x) => x.l.included);
  return {
    batch: b,
    ready: included.length > 0 && included.every((x) => !x.l.problems.some(isBlocking)),
    lines: lines.map((x) => ({ ...x.l, policyCode: x.policyCode, policyName: x.policyName, model: x.model, productCode: x.productCode, dmsClaimStatus: x.dmsClaimStatus, dmsAmount: x.dmsAmount })),
  };
}

export async function listClaimBatches(q: Q, branchId: string) {
  return q.select().from(claimBatches).where(eq(claimBatches.branchId, branchId)).orderBy(desc(claimBatches.createdAt)).limit(100);
}

// ---------------------------------------------------------------- file hóa đơn, tri ân

const isPdf = (buf: Uint8Array) => buf.length > 4 && Buffer.from(buf.subarray(0, 5)).toString('latin1') === '%PDF-';

/**
 * Thả nhiều file PDF một lần. Hóa đơn: tự gắn theo số hóa đơn trong tên file (với các dòng đợt chưa gửi).
 * Tri ân: tự gắn theo số khung trong tên file. Không nhận ra → báo lại để gắn tay.
 */
export async function uploadClaimFiles(db: Db, p: { branchId: string; userId: string; actor: string; kind: 'invoice' | 'thanks'; files: { name: string; buf: Uint8Array }[] }) {
  return db.transaction(async (tx) => {
    const open = await tx
      .select({ l: claimBatchLines })
      .from(claimBatchLines)
      .innerJoin(claimBatches, eq(claimBatches.id, claimBatchLines.batchId))
      .where(and(eq(claimBatches.branchId, p.branchId), inArray(claimBatches.status, [...EDITABLE])));
    // W43 (Gemini vòng 3): một xe có thể nằm ở nhiều đợt đang mở (đợt khác bỏ tick) → gắn file vào dòng ĐANG TICK
    // (Map giữ dòng sau cùng: đưa dòng đang tick xuống cuối).
    open.sort((a, b) => Number(a.l.included) - Number(b.l.included));
    const byInvoice = new Map(open.filter((x) => x.l.invoiceNo).map((x) => [x.l.invoiceNo!, x.l]));
    const byVin = new Map(open.map((x) => [x.l.vin, x.l]));
    const out: { fileName: string; status: 'linked' | 'unmatched' | 'duplicate' | 'not_pdf'; vin?: string; invoiceNo?: string; fileId?: string }[] = [];
    const touched = new Set<string>();
    for (const f of p.files) {
      if (!isPdf(f.buf)) {
        out.push({ fileName: f.name, status: 'not_pdf' });
        continue;
      }
      const sha256 = createHash('sha256').update(f.buf).digest('hex');
      const [dup] = await tx.select({ id: claimFiles.id }).from(claimFiles).where(and(eq(claimFiles.branchId, p.branchId), eq(claimFiles.kind, p.kind), eq(claimFiles.sha256, sha256)));
      if (dup) {
        out.push({ fileName: f.name, status: 'duplicate', fileId: dup.id });
        continue;
      }
      let line = null as (typeof open)[number]['l'] | null;
      let invoiceNo: string | null = null;
      if (p.kind === 'invoice') {
        invoiceNo = invoiceNoFromFileName(f.name, [...byInvoice.keys()]);
        line = invoiceNo ? byInvoice.get(invoiceNo)! : null;
      } else {
        const vin = vinFromFileName(f.name, [...byVin.keys()]);
        line = vin ? byVin.get(vin)! : null;
      }
      const [row] = await tx
        .insert(claimFiles)
        .values({ branchId: p.branchId, kind: p.kind, vehicleSaleId: line?.vehicleSaleId ?? null, invoiceNo, vin: line?.vin ?? null, fileName: f.name, sha256, bytes: f.buf.length, content: Buffer.from(f.buf), uploadedBy: p.userId })
        .returning({ id: claimFiles.id });
      if (line) touched.add(line.batchId);
      out.push({ fileName: f.name, status: line ? 'linked' : 'unmatched', vin: line?.vin, invoiceNo: invoiceNo ?? undefined, fileId: row!.id });
    }
    // W21: đợt đã tạo hồ sơ mà thêm file → hồ sơ cũ không còn đúng: về nháp, tạo lại hồ sơ.
    if (touched.size) await tx.update(claimBatches).set({ status: 'draft', dossier: null }).where(and(inArray(claimBatches.id, [...touched]), eq(claimBatches.status, 'built')));
    for (const b of touched) await refreshBatch(tx, b);
    await audit(tx, { actor: p.actor, action: 'upload', entity: 'claim_files', entityId: p.branchId, after: { kind: p.kind, files: out.map((o) => ({ name: o.fileName, status: o.status })) } });
    return { files: out };
  });
}

/** Gắn tay một file chưa nhận ra vào xe của đợt. */
export async function linkClaimFile(db: Db, p: { branchId: string; fileId: string; batchId: string; vehicleSaleId: string; actor: string }) {
  return db.transaction(async (tx) => {
    const b = await lockBatch(tx, p.branchId, p.batchId);
    if (!(EDITABLE as readonly string[]).includes(b.status)) throw new DomainError('CLAIM_BATCH_LOCKED', 'Đợt đã gửi VinFast: mở lại đợt trước khi sửa.');
    const [f] = await tx.select({ id: claimFiles.id, branchId: claimFiles.branchId, kind: claimFiles.kind }).from(claimFiles).where(eq(claimFiles.id, p.fileId));
    if (!f || f.branchId !== p.branchId) throw new DomainError('CLAIM_FILE_NOT_FOUND', 'Không tìm thấy file.', 404);
    const [l] = await tx.select().from(claimBatchLines).where(and(eq(claimBatchLines.batchId, b.id), eq(claimBatchLines.vehicleSaleId, p.vehicleSaleId)));
    if (!l) throw new DomainError('CLAIM_LINE_NOT_FOUND', 'Xe không có trong đợt này.', 404);
    if (f.kind === 'invoice' && !l.invoiceNo) throw new DomainError('CLAIM_NO_INVOICE_NO', `Xe ${l.vin} chưa có số hóa đơn: nhập số hóa đơn trước.`);
    await tx.update(claimFiles).set({ vehicleSaleId: l.vehicleSaleId, vin: l.vin, invoiceNo: f.kind === 'invoice' ? l.invoiceNo : null }).where(eq(claimFiles.id, f.id));
    if (b.status === 'built') await tx.update(claimBatches).set({ status: 'draft', dossier: null }).where(eq(claimBatches.id, b.id));
    await refreshBatch(tx, b.id);
    await audit(tx, { actor: p.actor, action: 'link', entity: 'claim_files', entityId: f.id, after: { vehicleSaleId: l.vehicleSaleId } });
    return batchView(tx, p.branchId, b.id);
  });
}

/** File PDF theo thứ tự bảng kê, cho bộ hồ sơ. Mỗi xe: file hóa đơn mới nhất đúng số, file tri ân mới nhất. */
export async function dossierInputs(q: Q, branchId: string, batchId: string) {
  const v = await batchView(q, branchId, batchId);
  const included = v.lines.filter((l) => l.included);
  const ids = included.map((l) => l.vehicleSaleId);
  const files = ids.length
    ? await q.select().from(claimFiles).where(and(inArray(claimFiles.vehicleSaleId, ids), eq(claimFiles.branchId, branchId))).orderBy(desc(claimFiles.createdAt))
    : [];
  const pick = (sale: string, kind: 'invoice' | 'thanks', inv: string | null) => files.find((f) => f.vehicleSaleId === sale && f.kind === kind && (kind === 'thanks' || f.invoiceNo === inv));
  return {
    ...v,
    included: included.map((l) => ({ line: l, invoice: pick(l.vehicleSaleId, 'invoice', l.invoiceNo) ?? null, thanks: pick(l.vehicleSaleId, 'thanks', null) ?? null })),
  };
}

export async function markBuilt(db: Db, p: { branchId: string; batchId: string; dossier: string; actor: string; now: Date }) {
  return db.transaction(async (tx) => {
    const b = await lockBatch(tx, p.branchId, p.batchId);
    if (!(EDITABLE as readonly string[]).includes(b.status)) throw new DomainError('CLAIM_BATCH_LOCKED', 'Đợt đã gửi VinFast: mở lại đợt trước khi tạo lại hồ sơ.');
    await tx.update(claimBatches).set({ status: 'built', builtAt: p.now, dossier: p.dossier, updatedAt: p.now }).where(eq(claimBatches.id, b.id));
    await audit(tx, { actor: p.actor, action: 'build', entity: 'claim_batches', entityId: b.id, after: { dossier: p.dossier } });
  });
}

// ---------------------------------------------------------------- gửi, mở lại, hủy

/**
 * Người làm đã Gửi đến VF trên DMS → ghi VinFast nợ (chứng từ CL): Nợ ar_vf_dc / Có doanh thu bán xe.
 * TẠM: hạch toán toàn bộ tiền hỗ trợ vào doanh thu bán xe (chưa tách thuế) — kế toán chốt ở T13.
 */
export async function markBatchSent(db: Db, engine: PostingEngine, p: { key: string; branchId: string; batchId: string; userId: string; actor: string; dmsDcNo?: string; now: Date }) {
  return db.transaction(async (tx) => {
    const b = await lockBatch(tx, p.branchId, p.batchId);
    if (b.sentDocId === p.key) {
      // QA 14/12 vòng 5 (lỗi 6): bấm lại mà đã sửa số DC của DMS → báo, không giữ im số cũ (đối chiếu tiền VinFast trả theo số DC).
      if (p.dmsDcNo && b.dmsDcNo && p.dmsDcNo.trim() !== b.dmsDcNo) throw new DomainError('IDEMPOTENCY_CONFLICT', `Đợt đã ghi "Đã gửi" với số DC ${b.dmsDcNo}.`, 409);
      return { batch: b, duplicate: true };
    }
    if (b.status !== 'built') throw new DomainError('CLAIM_BATCH_NOT_BUILT', 'Tạo bộ hồ sơ trước, rồi gửi trên DMS, rồi mới bấm Đã gửi.');
    const total = D(b.total);
    if (total.lte(0)) throw new DomainError('CLAIM_BATCH_EMPTY', 'Đợt không có xe nào được tick.');
    const lines = await tx.select().from(claimBatchLines).where(and(eq(claimBatchLines.batchId, b.id), eq(claimBatchLines.included, true))).orderBy(asc(claimBatchLines.position));
    // Kiểm tra 13/12 (vòng 3, lỗi 4): xe trong đợt phải còn ở trạng thái đã giao (đơn bị nhận lại xe / hủy sau khi mở đợt thì không claim).
    const gone = await tx
      .select({ vin: claimBatchLines.vin })
      .from(claimBatchLines)
      .innerJoin(vehicleSales, eq(vehicleSales.id, claimBatchLines.vehicleSaleId))
      .where(and(eq(claimBatchLines.batchId, b.id), eq(claimBatchLines.included, true), ne(vehicleSales.status, 'delivered')));
    if (gone.length) throw new DomainError('CLAIM_SALE_NOT_DELIVERED', `Xe ${gone.map((g) => g.vin).join(', ')} không còn ở trạng thái đã giao: bỏ tick các xe này, tạo lại hồ sơ rồi gửi.`);
    const doc = await engine.post(
      {
        id: p.key,
        docType: 'CL',
        branchId: p.branchId,
        createdBy: p.userId,
        stock: [],
        money: [
          { account: 'ar_vf_dc', amount: total, dmsRef: p.dmsDcNo ?? null, memo: `Đợt claim ${b.batchNo} (${lines.length} xe)` },
          { account: 'revenue_vehicle', amount: total.neg(), memo: `Hỗ trợ bán xe VinFast, đợt ${b.batchNo}` },
        ],
        payload: { batchId: b.id, batchNo: b.batchNo, vins: lines.map((l) => l.vin) },
      },
      tx,
    );
    await tx
      .update(claimBatches)
      .set({ status: 'sent', sentAt: p.now, sentBy: p.userId, sentDocId: doc.doc.id, sendCount: b.sendCount + 1, dmsDcNo: p.dmsDcNo ?? b.dmsDcNo, updatedAt: p.now })
      .where(eq(claimBatches.id, b.id));
    await audit(tx, { actor: p.actor, action: 'sent', entity: 'claim_batches', entityId: b.id, after: { docNo: doc.doc.docNo, total: total.toFixed(0) } });
    const [fresh] = await tx.select().from(claimBatches).where(eq(claimBatches.id, b.id));
    return { batch: fresh!, duplicate: doc.duplicate, docNo: doc.doc.docNo };
  });
}

/** Bị HO trả về (hoặc gửi nhầm): hủy chứng từ CL, đợt về nháp để sửa theo Lý do rồi tạo lại hồ sơ, gửi lại. */
export async function reopenBatch(db: Db, engine: PostingEngine, p: { key: string; branchId: string; batchId: string; userId: string; actor: string; reason: string; now: Date }) {
  return db.transaction(async (tx) => {
    const b = await lockBatch(tx, p.branchId, p.batchId);
    // W51 vòng 8 (2.19): bấm lại cùng khóa sau khi đã mở lại (rớt mạng, bấm hai lần) → trả đợt như lần đầu, không báo lỗi.
    // Nhận ra lần bấm cũ: chứng từ đảo mang đúng khóa này, hoặc đợt đang nháp với đúng lý do mở lại này (đợt chưa ghi nợ thì không có chứng từ đảo).
    if (b.status === 'draft') {
      const [mine] = await tx.select({ id: documents.id }).from(documents).where(eq(documents.id, p.key));
      if (mine || b.reopenReason === p.reason) return batchView(tx, p.branchId, b.id);
    }
    if (!['built', 'sent', 'rejected'].includes(b.status)) throw new DomainError('CLAIM_BATCH_STATE', 'Chỉ mở lại đợt đã tạo hồ sơ, đã gửi hoặc bị từ chối.');
    if (b.sentDocId) await assertBatchUnpaid(tx, b);
    if (b.sentDocId) await engine.cancel({ id: p.key, docId: b.sentDocId, reason: `Mở lại đợt claim ${b.batchNo}: ${p.reason}`, by: p.userId }, tx);
    // W21: Mã đề nghị cũ (bị từ chối) không còn là của đợt; gửi lại DMS cấp mã mới, file DMS về sẽ gắn mã mới.
    const prevDcNos = b.dmsDcNo && !b.prevDcNos.includes(b.dmsDcNo) ? [...b.prevDcNos, b.dmsDcNo] : b.prevDcNos;
    await tx
      .update(claimBatches)
      .set({ status: 'draft', sentDocId: null, dossier: null, dmsDcNo: null, dmsStatus: null, dmsReason: null, prevDcNos, reopenReason: p.reason, updatedAt: p.now })
      .where(eq(claimBatches.id, b.id));
    await refreshBatch(tx, b.id);
    await audit(tx, { actor: p.actor, action: 'reopen', entity: 'claim_batches', entityId: b.id, before: snapshot(b), after: { reason: p.reason } });
    return batchView(tx, p.branchId, b.id);
  });
}

/** W21: VinFast đã trả (một phần) tiền đợt này → không hủy chứng từ ghi nợ (sổ VinFast nợ sẽ âm). */
async function assertBatchUnpaid(tx: Tx, b: typeof claimBatches.$inferSelect) {
  const [cl] = await tx.execute(sql`select doc_no "docNo" from documents where id = ${b.sentDocId}`).then((r) => r.rows as { docNo: string }[]);
  const refs = [b.dmsDcNo, cl?.docNo].filter((x): x is string => !!x);
  if (!refs.length) return;
  const [r] = (
    await tx.execute(sql`
      select coalesce(sum(ml.amount), 0)::text paid from money_ledger ml join documents d on d.id = ml.doc_id
      left join documents o on o.id = d.reverses_id
      where ml.branch_id = ${b.branchId} and ml.account = 'ar_vf_dc' and coalesce(o.doc_type, d.doc_type) = 'TV'
        and ml.dms_ref in (${sql.join(refs.map((x) => sql`${x}`), sql`, `)})`)
  ).rows as { paid: string }[];
  if (!D(r?.paid ?? '0').isZero())
    throw new DomainError('CLAIM_BATCH_PAID', `VinFast đã trả ${D(r!.paid).neg().toFixed(0)}đ cho đợt ${b.batchNo}. Hủy phiếu thu tiền VinFast trước (nếu thu nhầm), hoặc lập đợt mới cho xe còn thiếu.`, 409);
}

export async function cancelBatch(db: Db, engine: PostingEngine, p: { key: string; branchId: string; batchId: string; userId: string; actor: string; reason: string; now: Date }) {
  return db.transaction(async (tx) => {
    const b = await lockBatch(tx, p.branchId, p.batchId);
    if (b.status === 'approved') throw new DomainError('CLAIM_BATCH_STATE', 'Đợt VinFast đã duyệt, không hủy được.');
    if (b.status === 'cancelled') {
      // QA 14/12 vòng 7 (lỗi 9): đợt đã ghi "Đã gửi" rồi bị người khác hủy: chỉ trả "đã hủy" cho chính lần bấm đó (cùng khóa).
      const [rev] = b.sentDocId ? await tx.select({ id: documents.id, docNo: documents.docNo }).from(documents).where(eq(documents.reversesId, b.sentDocId)) : [];
      if (rev && rev.id !== p.key) throw new DomainError('ALREADY_CANCELLED', `Đợt ${b.batchNo} đã hủy trước đó (chứng từ đảo ${rev.docNo}). Tải lại để xem.`, 409);
      return { batch: b, duplicate: true };
    }
    if (b.sentDocId) await assertBatchUnpaid(tx, b);
    if (b.sentDocId) await engine.cancel({ id: p.key, docId: b.sentDocId, reason: `Hủy đợt claim ${b.batchNo}: ${p.reason}`, by: p.userId }, tx);
    await tx.update(claimBatches).set({ status: 'cancelled', sentDocId: null, reopenReason: p.reason, updatedAt: p.now }).where(eq(claimBatches.id, b.id));
    await audit(tx, { actor: p.actor, action: 'cancel', entity: 'claim_batches', entityId: b.id, before: snapshot(b), after: { status: 'cancelled', reason: p.reason } });
    await syncClaimAlerts(tx, p.branchId, p.now);
    const [fresh] = await tx.select().from(claimBatches).where(eq(claimBatches.id, b.id));
    return { batch: fresh!, duplicate: false };
  });
}

// ---------------------------------------------------------------- file DMS về (bộ ghép)

/**
 * Đợt đã gửi: lấy Mã đề nghị từ Danh sách đơn hàng claim (đơn của đợt), trạng thái từ Đề nghị thanh toán XMĐ.
 * Từ chối → đợt "rejected" (cảnh báo DC_REJECTED do bảng tiền T12A mở); SAP duyệt → "approved".
 */
export async function syncBatchesFromDms(tx: Tx, branchId: string, now: Date) {
  const batches = await tx.select().from(claimBatches).where(and(eq(claimBatches.branchId, branchId), inArray(claimBatches.status, ['sent', 'rejected', 'approved'])));
  let linked = 0;
  for (const b of batches) {
    let dcNo = b.dmsDcNo;
    if (!dcNo) {
      const [r] = await tx
        .select({ dc: dmsClaimOrders.dmsDcNo, n: sql<number>`count(*)::int` })
        .from(claimBatchLines)
        .innerJoin(dmsClaimOrders, eq(dmsClaimOrders.dmsSoCode, claimBatchLines.dmsSoCode))
        .where(
          and(
            eq(claimBatchLines.batchId, b.id),
            eq(claimBatchLines.included, true),
            isNotNull(dmsClaimOrders.dmsDcNo),
            b.prevDcNos.length ? sql`${dmsClaimOrders.dmsDcNo} <> all(${sql`array[${sql.join(b.prevDcNos.map((x) => sql`${x}`), sql`, `)}]::text[]`})` : sql`true`,
          ),
        )
        .groupBy(dmsClaimOrders.dmsDcNo)
        .orderBy(desc(sql`count(*)`));
      dcNo = r?.dc ?? null;
    }
    if (!dcNo) continue;
    const [dc] = await tx.select().from(dmsDcClaims).where(eq(dmsDcClaims.dmsDcNo, dcNo));
    const stage = dc ? dcStage(dc.dmsStatus) : 'pending';
    const status = stage === 'rejected' ? 'rejected' : stage === 'approved' ? 'approved' : b.status === 'approved' ? 'approved' : 'sent';
    if (dcNo !== b.dmsDcNo || status !== b.status || (dc && dc.dmsStatus !== b.dmsStatus)) {
      await tx.update(claimBatches).set({ dmsDcNo: dcNo, status, dmsStatus: dc?.dmsStatus ?? b.dmsStatus, dmsReason: dc?.reason ?? b.dmsReason, updatedAt: now }).where(eq(claimBatches.id, b.id));
      linked++;
    }
  }
  return linked;
}

export async function syncClaimAlerts(tx: Tx, branchId: string, now: Date) {
  const [br] = await tx.select({ from: branches.dmsAlertsFrom }).from(branches).where(eq(branches.id, branchId));
  const orders = await tx
    .select({ co: dmsClaimOrders, pmAmount: claimBatchLines.amount })
    .from(dmsClaimOrders)
    .leftJoin(vehicleSales, eq(vehicleSales.dmsSoCode, dmsClaimOrders.dmsSoCode))
    .leftJoin(
      claimBatchLines,
      and(
        eq(claimBatchLines.vehicleSaleId, vehicleSales.id),
        eq(claimBatchLines.included, true),
        sql`exists (select 1 from ${claimBatches} b where b.id = ${claimBatchLines.batchId} and b.status <> 'cancelled')`,
      ),
    )
    .where(eq(dmsClaimOrders.branchId, branchId));
  const rows = orders
    .filter((o) => !br?.from || !o.co.invoicedAt || o.co.invoicedAt >= br.from)
    .map((o) => ({ dmsSoCode: o.co.dmsSoCode, vin: o.co.vin, claimStatus: o.co.claimStatus, dmsDcNo: o.co.dmsDcNo, invoicedAt: o.co.invoicedAt, dmsAmount: o.co.claimAmount, pmAmount: o.pmAmount ?? null }));
  const current = br?.from ? claimAlerts(rows, now) : [];
  await syncAlerts(tx, { branchId, codes: CLAIM_ALERTS, current, now, resolvedBy: 'tự động (file DMS)' });
  return current;
}

// ---------------------------------------------------------------- GSM

/** Hồ sơ GSM: cần làm gì (chờ duyệt / xuất hóa đơn cho VF / ghi sổ / xong). */
export async function listGsm(q: Q, branchId: string) {
  const rows = await q
    .select({ g: dmsGsmClaims, docId: gsmBookings.docId })
    .from(dmsGsmClaims)
    .leftJoin(gsmBookings, eq(gsmBookings.dmsGsmNo, dmsGsmClaims.dmsGsmNo))
    .where(eq(dmsGsmClaims.branchId, branchId))
    .orderBy(desc(dmsGsmClaims.dmsCreatedAt));
  return rows.map(({ g, docId }) => {
    const approved = gsmApproved(g.dmsStatus);
    const step = !approved ? 'Chờ VinFast duyệt' : !g.invoiceNoToVf ? 'Kế toán xuất hóa đơn cho VinFast, ghi Số HĐ trên DMS' : !docId ? 'Ghi sổ VinFast nợ' : 'Xong, chờ tiền về';
    return { ...g, approved, booked: !!docId, step };
  });
}

/**
 * GSM VinFast đã duyệt → chứng từ GS: Nợ ar_vf_gsm / Có chi phí đại lý (hỗ trợ chi phí giảm chi phí).
 * TẠM: chưa tách thuế (số sau VAT); kế toán chốt ở T13.
 */
export async function bookGsm(db: Db, engine: PostingEngine, p: { key: string; branchId: string; dmsGsmNo: string; userId: string; actor: string }) {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'gsm:' + p.dmsGsmNo}))`);
    const [done] = await tx.select().from(gsmBookings).where(eq(gsmBookings.dmsGsmNo, p.dmsGsmNo));
    // QA 14/12 vòng 5 (lỗi 10): hồ sơ GSM của chi nhánh khác: không trả số tiền của chi nhánh đó.
    if (done && done.branchId !== p.branchId) throw new DomainError('GSM_NOT_FOUND', `Không có hồ sơ GSM ${p.dmsGsmNo} trong file DMS của chi nhánh.`, 404);
    if (done) return { booking: done, duplicate: true };
    const [g] = await tx.select().from(dmsGsmClaims).where(eq(dmsGsmClaims.dmsGsmNo, p.dmsGsmNo));
    if (!g || g.branchId !== p.branchId) throw new DomainError('GSM_NOT_FOUND', `Không có hồ sơ GSM ${p.dmsGsmNo} trong file DMS của chi nhánh.`, 404);
    if (!gsmApproved(g.dmsStatus)) throw new DomainError('GSM_NOT_APPROVED', `Hồ sơ ${g.dmsGsmNo} chưa được VinFast duyệt (${g.dmsStatus}).`);
    const amount = D(g.amount);
    const doc = await engine.post(
      {
        id: p.key,
        docType: 'GS',
        branchId: p.branchId,
        createdBy: p.userId,
        stock: [],
        money: [
          { account: 'ar_vf_gsm', amount, dmsRef: g.dmsGsmNo, memo: `GSM ${g.dmsGsmNo}${g.paymentPeriod ? ` kỳ ${g.paymentPeriod}` : ''}` },
          { account: 'dealer_expense', amount: amount.neg(), dmsRef: g.dmsGsmNo, memo: `Hỗ trợ GSM ${g.dmsGsmNo}` },
        ],
        payload: { dmsGsmNo: g.dmsGsmNo },
      },
      tx,
    );
    const [r] = await tx.insert(gsmBookings).values({ dmsGsmNo: g.dmsGsmNo, branchId: p.branchId, amount: amount.toFixed(0), docId: doc.doc.id, bookedBy: p.userId }).returning();
    await audit(tx, { actor: p.actor, action: 'book', entity: 'gsm_bookings', entityId: g.dmsGsmNo, after: { docNo: doc.doc.docNo, amount: amount.toFixed(0) } });
    return { booking: r!, duplicate: false, docNo: doc.doc.docNo };
  });
}

