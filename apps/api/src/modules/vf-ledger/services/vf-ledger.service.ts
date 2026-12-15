/**
 * T13 — Sổ công nợ VinFast: MỘT sổ chung (`money_ledger`), tài khoản `ap_vf` (đại lý nợ VinFast) và `ar_vf_*` (VinFast nợ đại lý),
 * mỗi dòng mang mã DMS (hoặc số chứng từ PM khi chưa có mã). Ở đây:
 * - xem sổ theo kỳ, các khoản còn mở, việc chờ ghi sổ; xuất Excel (Q7 chưa có trả lời: Excel chung);
 * - ghi nhận bảo hành VinFast đã duyệt (chứng từ BV);
 * - tiền VinFast trả / trả VinFast / bù trừ (chứng từ TV), gắn vào từng khoản;
 * - đối soát hằng tháng (QT-12): dán bảng DMS → so từng dòng → soạn câu trả lời; người làm tự bấm trên DMS.
 */
import { randomUUID } from 'node:crypto';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import ExcelJS from 'exceljs';
import { dmsGsmClaims, dmsWarrantyClaims, gsmBookings, moneyLedger, payments, repairOrderLines, repairOrders, vfReconLines, vfRecons, wtyBookings, wtyDecisions, type Db, type Tx } from '@vin/db';
import { Decimal, formatDate, MONEY_ACCOUNTS, money, vnDay, vnToUtc, VF_AR_ACCOUNTS } from '@vin/shared';
import { DomainError } from '../../../common/domain-error.js';
import { syncAlerts } from '../../alerts/index.js';
import type { MoneyLine, PostingEngine } from '../../ledger/index.js';
import { audit } from '../../platform/index.js';
import { recordPayments, recordVfBankPayment } from '../../cash/index.js';
import { assertApproveLevel, hasBranchPermission, releaseSelfApproval, requireApproval, selfApprovedToday } from '../../approvals/index.js';
import { draftAnswer, parseReconPaste, RECON_ALERTS, RECON_THRESHOLDS, ReconPasteError, reconcile, type PmItem } from './recon-rules.js';

type Q = Db | Tx;
const D = (v: string | null | undefined) => new Decimal(v ?? '0');
export const VF_ACCOUNTS = ['ap_vf', ...VF_AR_ACCOUNTS] as const;
type VfAccount = (typeof VF_ACCOUNTS)[number];
const VF = 'VinFast';
const isWcRejected = (s: string, locked: string | null) => /từ chối|tu choi|khóa|khoá/i.test(s) || /^(có|co|x|true|1)$/i.test((locked ?? '').trim());

/** Kỳ "11/2026" → [đầu kỳ, đầu kỳ sau) theo giờ Việt Nam. */
export function periodRange(period: string): [Date, Date] {
  const [m, y] = period.split('/').map(Number) as [number, number];
  return [vnToUtc(y, m, 1), m === 12 ? vnToUtc(y + 1, 1, 1) : vnToUtc(y, m + 1, 1)];
}

interface Row {
  account: string;
  amount: string;
  dmsRef: string | null;
  memo: string | null;
  docId: string;
  docNo: string;
  docType: string;
  origNo: string | null;
  origType: string | null;
  txnTime: Date;
  payload: unknown;
  vehicleStock: boolean;
  /** Mã đề nghị DC của đợt claim (DMS cấp sau khi gửi), cho chứng từ CL ghi lúc chưa có mã. */
  dcNo: string | null;
}

/**
 * W21: phiếu tiền với VinFast có "Ngày giao dịch" (tiền về 30/11, nhập 02/12) tính vào kỳ theo ngày đó, không theo lúc nhập.
 * Phiếu đảo (hủy) không mang ngày này: tính theo lúc hủy.
 */
const EFFECTIVE_TIME = sql`coalesce(((d.payload->>'txnDate')::date)::timestamp at time zone 'Asia/Ho_Chi_Minh', ml.txn_time)`;

async function ledgerRows(q: Q, branchId: string, to?: Date): Promise<Row[]> {
  const r = await q.execute(sql`
    select ml.account, ml.amount::text amount, ml.dms_ref "dmsRef", ml.memo, d.id "docId", d.doc_no "docNo", d.doc_type "docType",
           o.doc_no "origNo", o.doc_type "origType", ${EFFECTIVE_TIME} "txnTime", coalesce(o.payload, d.payload) payload,
           exists (select 1 from stock_ledger s where s.doc_id = coalesce(o.id, d.id) and s.item_kind in ('vehicle','battery')) "vehicleStock",
           (select cb.dms_dc_no from claim_batches cb where ml.account = 'ar_vf_dc' and cb.id::text = coalesce(o.payload, d.payload)->>'batchId') "dcNo"
    from money_ledger ml
    join documents d on d.id = ml.doc_id
    left join documents o on o.id = d.reverses_id
    where ml.branch_id = ${branchId} and ml.account in (${sql.join(VF_ACCOUNTS.map((a) => sql`${a}`), sql`, `)})
      ${to ? sql`and ${EFFECTIVE_TIME} < ${to}` : sql``}
    order by ${EFFECTIVE_TIME}, d.doc_no, ml.line_no`);
  return (r.rows as (Omit<Row, 'txnTime'> & { txnTime: string | Date })[]).map((x) => ({ ...x, txnTime: new Date(x.txnTime) }));
}

/**
 * Khóa khoản: mã DMS, không có thì số chứng từ gốc (chứng từ đảo về cùng khoản với chứng từ gốc).
 * Đợt claim DC gửi lúc chưa có Mã đề nghị: khi file DMS về có mã thì dùng mã đó (VinFast ghi theo Mã đề nghị, W10).
 */
const itemKey = (r: Row) => r.dmsRef ?? r.dcNo ?? r.origNo ?? r.docNo;
const groupOf = (r: Row): PmItem['group'] => (r.account === 'ar_vf_dc' ? 'vehicle' : r.account === 'ar_vf_warranty' ? 'parts' : r.account === 'ap_vf' ? (r.vehicleStock ? 'vehicle' : 'parts') : 'other');

// ---------------------------------------------------------------- xem sổ

export async function vfLedger(q: Q, branchId: string, from: Date, to: Date) {
  const rows = await ledgerRows(q, branchId, to);
  const acc = new Map<string, { opening: Decimal; debit: Decimal; credit: Decimal }>();
  for (const a of VF_ACCOUNTS) acc.set(a, { opening: new Decimal(0), debit: new Decimal(0), credit: new Decimal(0) });
  const lines = [];
  for (const r of rows) {
    const a = acc.get(r.account)!;
    const amt = D(r.amount);
    if (r.txnTime < from) a.opening = a.opening.plus(amt);
    else {
      if (amt.gt(0)) a.debit = a.debit.plus(amt);
      else a.credit = a.credit.minus(amt);
      lines.push({ txnTime: r.txnTime, docId: r.docId, docNo: r.docNo, docType: r.docType, account: r.account, ref: itemKey(r), memo: r.memo, amount: amt.toFixed(0) });
    }
  }
  return {
    accounts: VF_ACCOUNTS.map((a) => {
      const x = acc.get(a)!;
      return { account: a, name: MONEY_ACCOUNTS[a], opening: x.opening.toFixed(0), debit: x.debit.toFixed(0), credit: x.credit.toFixed(0), closing: x.opening.plus(x.debit).minus(x.credit).toFixed(0) };
    }),
    lines,
  };
}

/** Khoản còn mở: theo tài khoản + khoản. `open` luôn dương: VinFast còn nợ (ar) hoặc đại lý còn nợ (ap). */
export async function openItems(q: Q, branchId: string, now: Date) {
  const rows = await ledgerRows(q, branchId);
  const m = new Map<string, { account: string; ref: string; bal: Decimal; first: Date; docNos: Set<string> }>();
  for (const r of rows) {
    const k = `${r.account}|${itemKey(r)}`;
    const it = m.get(k) ?? { account: r.account, ref: itemKey(r), bal: new Decimal(0), first: r.txnTime, docNos: new Set<string>() };
    it.bal = it.bal.plus(r.amount);
    it.docNos.add(r.origNo ?? r.docNo);
    m.set(k, it);
  }
  return [...m.values()]
    .filter((it) => !it.bal.isZero())
    .map((it) => ({
      account: it.account,
      name: MONEY_ACCOUNTS[it.account as VfAccount],
      ref: it.ref,
      open: (it.account === 'ap_vf' ? it.bal.neg() : it.bal).toFixed(0),
      wrongSide: it.account === 'ap_vf' ? it.bal.gt(0) : it.bal.lt(0),
      since: it.first,
      days: Math.round((Date.parse(vnDay(now)) - Date.parse(vnDay(it.first))) / 86_400_000),
      docNos: [...it.docNos],
    }))
    .sort((a, b) => a.account.localeCompare(b.account) || b.days - a.days);
}

/** Việc chờ ghi sổ: ĐXBH VinFast đã duyệt chưa ghi nhận (BV), GSM đã duyệt chưa ghi (T12B). */
export async function pendingBookings(q: Q, branchId: string) {
  const wcs = await q
    .select({ wc: dmsWarrantyClaims, roId: repairOrders.id, roNo: repairOrders.roNo })
    .from(dmsWarrantyClaims)
    .innerJoin(repairOrders, eq(repairOrders.dmsRoNo, dmsWarrantyClaims.dmsRoNo))
    .where(and(eq(repairOrders.branchId, branchId), sql`${dmsWarrantyClaims.approvedAmount} > 0`, sql`not exists (select 1 from ${wtyBookings} b where b.dms_wc_no = ${dmsWarrantyClaims.dmsWcNo})`));
  const gsm = await q
    .select()
    .from(dmsGsmClaims)
    .where(and(eq(dmsGsmClaims.branchId, branchId), sql`not exists (select 1 from ${gsmBookings} b where b.dms_gsm_no = ${dmsGsmClaims.dmsGsmNo})`));
  // W21: đã ghi sổ mà sau đó VinFast khóa / từ chối / đổi số duyệt → ghi lại theo DMS.
  const booked = await q.select({ b: wtyBookings, wc: dmsWarrantyClaims }).from(wtyBookings).leftJoin(dmsWarrantyClaims, eq(dmsWarrantyClaims.dmsWcNo, wtyBookings.dmsWcNo)).where(eq(wtyBookings.branchId, branchId));
  // W43 (Gemini H5): số ghi sổ đã chặn trần (đề nghị − phần khách / đại lý đã chịu) → so với trần đó, không thì "Ghi lại theo DMS"
  // ra đúng số cũ, mục đổi số không bao giờ hết.
  const wdone = new Map(
    (await q.select({ w: wtyDecisions.dmsWcNo, s: sql<string>`coalesce(sum(${wtyDecisions.amount}), 0)` }).from(wtyDecisions).where(eq(wtyDecisions.branchId, branchId)).groupBy(wtyDecisions.dmsWcNo)).map((x) => [x.w, x.s]),
  );
  const cap = (wc: typeof dmsWarrantyClaims.$inferSelect) => Decimal.min(D(wc.approvedAmount), D(wc.totalRequested).minus(wdone.get(wc.dmsWcNo) ?? '0'));
  const changed = booked
    .filter(({ b, wc }) => wc && (isWcRejected(wc.dmsStatus, wc.locked) || !cap(wc).eq(D(b.approved))))
    .map(({ b, wc }) => ({ dmsWcNo: b.dmsWcNo, booked: b.approved, approved: isWcRejected(wc!.dmsStatus, wc!.locked) ? '0' : (wc!.approvedAmount ?? '0'), dmsStatus: wc!.dmsStatus }));
  return {
    changed,
    warranty: wcs.filter((x) => !isWcRejected(x.wc.dmsStatus, x.wc.locked)).map((x) => ({ dmsWcNo: x.wc.dmsWcNo, roNo: x.roNo, dmsRoNo: x.wc.dmsRoNo, approved: x.wc.approvedAmount, requested: x.wc.totalRequested })),
    gsm: gsm.filter((g) => /duyệt|hoàn thành|đã thanh toán/i.test(g.dmsStatus) && !/chờ|từ chối|hủy|huỷ/i.test(g.dmsStatus)).map((g) => ({ dmsGsmNo: g.dmsGsmNo, amount: g.amount, dmsStatus: g.dmsStatus })),
  };
}

export async function exportLedger(q: Q, branchId: string, from: Date, to: Date): Promise<Buffer> {
  const v = await vfLedger(q, branchId, from, to);
  const wb = new ExcelJS.Workbook();
  const s = wb.addWorksheet('Tổng hợp');
  s.addRow(['Tài khoản', 'Tên', 'Đầu kỳ', 'Phát sinh Nợ', 'Phát sinh Có', 'Cuối kỳ']).font = { bold: true };
  for (const a of v.accounts) s.addRow([a.account, a.name, Number(a.opening), Number(a.debit), Number(a.credit), Number(a.closing)]);
  const d = wb.addWorksheet('Chi tiết');
  d.addRow(['Ngày', 'Số chứng từ', 'Loại', 'Tài khoản', 'Mã khoản (DMS / PM)', 'Diễn giải', 'Nợ', 'Có']).font = { bold: true };
  for (const l of v.lines) {
    const a = new Decimal(l.amount);
    d.addRow([formatDate(l.txnTime), l.docNo, l.docType, l.account, l.ref, l.memo ?? '', a.gt(0) ? Number(a.toFixed(0)) : null, a.lt(0) ? Number(a.neg().toFixed(0)) : null]);
  }
  for (const ws of [s, d]) ws.columns.forEach((c) => (c.width = 18));
  return Buffer.from(await wb.xlsx.writeBuffer());
}

// ---------------------------------------------------------------- ghi nhận bảo hành VinFast duyệt

/**
 * ĐXBH VinFast đã duyệt → chứng từ BV: Nợ ar_vf_warranty / Có doanh thu xưởng (số duyệt);
 * giá vốn phần được duyệt chuyển từ "chờ VinFast" sang giá vốn (tỉ lệ duyệt / yêu cầu, cùng cách với QB ở T11).
 * TẠM: số duyệt coi là trước thuế (WCS ghi "trước VAT"); kế toán chốt khi có file T13.
 */
export async function bookWarranty(db: Db, engine: PostingEngine, p: { key: string; branchId: string; dmsWcNo: string; userId: string; actor: string }) {
  return db.transaction((tx) => bookWarrantyIn(tx, engine, p));
}

async function bookWarrantyIn(tx: Tx, engine: PostingEngine, p: { key: string; branchId: string; dmsWcNo: string; userId: string; actor: string }) {
  {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'wty-book:' + p.dmsWcNo}))`);
    const [done] = await tx.select().from(wtyBookings).where(eq(wtyBookings.dmsWcNo, p.dmsWcNo));
    // QA 14/12 vòng 5 (lỗi 4): ĐXBH của chi nhánh khác: không trả số duyệt, giá vốn của chi nhánh đó.
    if (done && done.branchId !== p.branchId) throw new DomainError('WTY_CLAIM_NO_RO', `ĐXBH ${p.dmsWcNo} không thuộc chi nhánh này.`, 404);
    if (done) return { booking: done, duplicate: true };
    const [wc] = await tx.select().from(dmsWarrantyClaims).where(eq(dmsWarrantyClaims.dmsWcNo, p.dmsWcNo));
    if (!wc) throw new DomainError('WTY_CLAIM_NOT_FOUND', `Không có ĐXBH ${p.dmsWcNo} trong file DMS.`, 404);
    const [ro] = wc.dmsRoNo ? await tx.select().from(repairOrders).where(eq(repairOrders.dmsRoNo, wc.dmsRoNo)) : [];
    if (!ro || ro.branchId !== p.branchId) throw new DomainError('WTY_CLAIM_NO_RO', `ĐXBH ${p.dmsWcNo} chưa gắn được với lệnh sửa chữa nào của chi nhánh.`);
    // W43 (Gemini G3): như chốt bảo hành ở xưởng: lệnh phải đóng (giá vốn bảo hành đã vào "chờ VinFast", dòng không đổi nữa).
    if (ro.status !== 'closed') throw new DomainError('RO_NOT_CLOSED', `Lệnh ${ro.roNo} chưa đóng: đóng lệnh rồi mới ghi sổ ĐXBH ${p.dmsWcNo}.`);
    if (isWcRejected(wc.dmsStatus, wc.locked) || wc.approvedAmount === null || D(wc.approvedAmount).lte(0)) throw new DomainError('WTY_NOT_APPROVED', `ĐXBH ${p.dmsWcNo} chưa được VinFast duyệt (${wc.dmsStatus}).`);
    // W40 (Gemini vòng 6): khóa theo LỆNH (hai ĐXBH của cùng lệnh ghi sổ cùng lúc không cùng đọc "đã chuyển 0đ").
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'wty-book-ro:' + ro.id}))`);
    // W40 (Gemini vòng 8): phần ĐXBH đã "quyết" (khách trả / đại lý chịu) trước khi VinFast duyệt thêm thì không ghi VinFast nợ lần nữa.
    const [wdone] = await tx.select({ s: sql<string>`coalesce(sum(${wtyDecisions.amount}), 0)` }).from(wtyDecisions).where(eq(wtyDecisions.dmsWcNo, wc.dmsWcNo));
    const approved = Decimal.min(D(wc.approvedAmount), D(wc.totalRequested).minus(wdone!.s));
    if (approved.lte(0)) throw new DomainError('WTY_ALREADY_DECIDED', `ĐXBH ${p.dmsWcNo}: toàn bộ số đề nghị đã quyết cho khách trả / đại lý chịu, không ghi VinFast nợ thêm.`);
    const wl = await tx.select().from(repairOrderLines).where(and(eq(repairOrderLines.roId, ro.id), eq(repairOrderLines.payType, 'warranty')));
    const wCost = wl.reduce((s, l) => s.plus(l.cost), new Decimal(0));
    // W40 (Gemini vòng 6–7): chia giá vốn lệnh theo phần đề nghị của ĐXBH này trên tổng đề nghị MỌI ĐXBH của lệnh (cả ĐXBH bị từ chối:
    // phần đó do "quyết phần bảo hành bị từ chối" chuyển), cùng cách chia với decideWarranty để tổng không vượt giá vốn lệnh.
    const sibs = await tx.select({ req: dmsWarrantyClaims.totalRequested }).from(dmsWarrantyClaims).where(eq(dmsWarrantyClaims.dmsRoNo, wc.dmsRoNo!));
    const req = sibs.reduce((a, x) => a.plus(D(x.req)), new Decimal(0));
    // W40 (Gemini vòng 4): một lệnh có nhiều ĐXBH → mỗi ĐXBH chỉ chuyển phần giá vốn còn lại (không chuyển trùng toàn bộ giá vốn lệnh).
    const [booked] = await tx.select({ s: sql<string>`coalesce(sum(${wtyBookings.cost}), 0)` }).from(wtyBookings).where(eq(wtyBookings.roId, ro.id));
    const [decided] = await tx.select({ s: sql<string>`coalesce(sum(${wtyDecisions.cost}), 0)` }).from(wtyDecisions).where(eq(wtyDecisions.roId, ro.id));
    const left = Decimal.max(0, wCost.minus(booked!.s).minus(decided!.s));
    const cost = req.isZero() ? new Decimal(0) : Decimal.min(left, wCost.mul(approved).div(req)).toDecimalPlaces(0, Decimal.ROUND_HALF_UP);
    const m: MoneyLine[] = [
      { account: 'ar_vf_warranty', partner: VF, amount: approved, dmsRef: wc.dmsWcNo, memo: `Bảo hành ${wc.dmsWcNo} (${ro.roNo}) VinFast duyệt` },
      { account: 'revenue_service', amount: approved.neg(), dmsRef: wc.dmsWcNo, memo: `Bảo hành ${wc.dmsWcNo}` },
    ];
    if (cost.gt(0)) m.push({ account: 'cogs', amount: cost, memo: `Bảo hành ${wc.dmsWcNo}` }, { account: 'wty_pending', amount: cost.neg(), memo: `Bảo hành ${wc.dmsWcNo}` });
    const doc = await engine.post({ id: p.key, docType: 'BV', branchId: p.branchId, createdBy: p.userId, stock: [], money: m, payload: { dmsWcNo: wc.dmsWcNo, roId: ro.id } }, tx);
    const [r] = await tx.insert(wtyBookings).values({ dmsWcNo: wc.dmsWcNo, branchId: p.branchId, roId: ro.id, approved: approved.toFixed(0), cost: cost.toFixed(0), docId: doc.doc.id, bookedBy: p.userId }).returning();
    await audit(tx, { actor: p.actor, action: 'book', entity: 'wty_bookings', entityId: wc.dmsWcNo, after: { docNo: doc.doc.docNo, approved: approved.toFixed(0), cost: cost.toFixed(0) } });
    return { booking: r!, duplicate: false, docNo: doc.doc.docNo };
  }
}

/**
 * W21: ĐXBH đã ghi sổ mà VinFast khóa / từ chối / đổi số duyệt: hủy chứng từ BV cũ (có lý do) rồi ghi lại theo số DMS hiện tại
 * (không còn duyệt thì chỉ hủy). VinFast đã trả tiền khoản này thì không hủy được.
 */
export async function rebookWarranty(db: Db, engine: PostingEngine, p: { key: string; branchId: string; dmsWcNo: string; userId: string; actor: string; reason: string }) {
  // W40 (Gemini vòng 5): hủy chứng từ cũ và ghi lại trong CÙNG một giao dịch — rớt mạng giữa chừng không mất khoản VinFast nợ.
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'wty-book:' + p.dmsWcNo}))`);
    const [again] = (await tx.execute(sql`select 1 from documents where id = ${p.key}`)).rows;
    // QA 14/12 vòng 7 (lỗi 8): khóa trùng chỉ coi là "đã ghi lại" khi đúng là chứng từ đảo của lần ghi ĐXBH này, cùng chi nhánh.
    // Trước: khóa của BẤT KỲ chứng từ nào (khóa dùng lại từ màn khác) cũng trả "đã ghi lại" mà sổ vẫn giữ số duyệt cũ.
    if (again) {
      const [mine] = (await tx.execute(sql`select 1 from documents d join money_ledger ml on ml.doc_id = d.reverses_id
        where d.id = ${p.key} and d.branch_id = ${p.branchId} and ml.dms_ref = ${p.dmsWcNo} limit 1`)).rows;
      if (!mine) throw new DomainError('IDEMPOTENCY_CONFLICT', 'Khóa gửi trùng đã dùng cho chứng từ khác', 409);
    }
    if (again) {
      const [b] = await tx.select().from(wtyBookings).where(eq(wtyBookings.dmsWcNo, p.dmsWcNo));
      if (b && b.branchId !== p.branchId) throw new DomainError('WTY_NOT_BOOKED', `ĐXBH ${p.dmsWcNo} không thuộc chi nhánh này.`, 404);
      return { duplicate: true, booking: b ?? null };
    }
    const [done] = await tx.select().from(wtyBookings).where(eq(wtyBookings.dmsWcNo, p.dmsWcNo));
    if (!done || done.branchId !== p.branchId) throw new DomainError('WTY_NOT_BOOKED', `ĐXBH ${p.dmsWcNo} chưa ghi sổ.`, 404);
    const [wc] = await tx.select().from(dmsWarrantyClaims).where(eq(dmsWarrantyClaims.dmsWcNo, p.dmsWcNo));
    const nowOk = wc && !isWcRejected(wc.dmsStatus, wc.locked) && D(wc.approvedAmount).gt(0);
    if (nowOk && D(wc.approvedAmount).eq(D(done.approved))) throw new DomainError('WTY_UNCHANGED', `ĐXBH ${p.dmsWcNo}: số VinFast duyệt trên DMS vẫn là ${done.approved}đ, không cần ghi lại.`);
    const [paid] = (
      await tx.execute(sql`
        select coalesce(sum(ml.amount), 0)::text paid from money_ledger ml join documents d on d.id = ml.doc_id left join documents o on o.id = d.reverses_id
        where ml.branch_id = ${p.branchId} and ml.account = 'ar_vf_warranty' and ml.dms_ref = ${p.dmsWcNo} and coalesce(o.doc_type, d.doc_type) = 'TV'`)
    ).rows as { paid: string }[];
    if (!D(paid?.paid).isZero()) throw new DomainError('WTY_PAID', `VinFast đã trả tiền ĐXBH ${p.dmsWcNo}: chênh lệch ghi bằng phiếu bù trừ / thu tiền, không ghi lại.`, 409);
    await engine.cancel({ id: p.key, docId: done.docId, reason: `Ghi lại ĐXBH ${p.dmsWcNo} theo DMS: ${p.reason}`, by: p.userId }, tx);
    await tx.delete(wtyBookings).where(eq(wtyBookings.dmsWcNo, p.dmsWcNo));
    await audit(tx, { actor: p.actor, action: 'rebook', entity: 'wty_bookings', entityId: p.dmsWcNo, before: done, after: { reason: p.reason, approvedNow: nowOk ? wc!.approvedAmount : '0' } });
    if (!nowOk) return { duplicate: false, booking: null };
    const b = await bookWarrantyIn(tx, engine, { key: randomUUID(), branchId: p.branchId, dmsWcNo: p.dmsWcNo, userId: p.userId, actor: p.actor });
    return { duplicate: false, booking: b.booking, docNo: b.docNo };
  });
}

// ---------------------------------------------------------------- tiền với VinFast

export async function recordVfPayment(
  db: Db,
  engine: PostingEngine,
  p: { key: string; branchId: string; userId: string; actor: string; now: Date; dto: { kind: 'in' | 'out' | 'offset'; method: 'bank' | 'cash'; txnDate?: string; bankRef?: string; note?: string; approvalId?: string; lines: { account: VfAccount; ref: string; amount: string }[] } },
) {
  // eslint-disable-next-line complexity -- nợ kỹ thuật W51 (docs/no-ky-thuat.md)
  return db.transaction(async (tx) => {
    const [old] = (await tx.execute(sql`select id, doc_no "docNo", doc_type "docType", branch_id "branchId" from documents where id = ${p.key}`)).rows as { id: string; docNo: string; docType: string; branchId: string }[];
    if (old) {
      // Kiểm tra 13/12 (vòng 7, lỗi 9): thêm kiểm chi nhánh.
      if (old.docType !== 'TV' || old.branchId !== p.branchId) throw new DomainError('IDEMPOTENCY_CONFLICT', 'Khóa gửi trùng đã dùng cho chứng từ khác', 409);
      // QA 14/12 vòng 3 (lỗi 3): bấm lại sau rớt mạng mà đã sửa khoản / số tiền / cách trả → báo, không hiện "đã ghi" cho số mới.
      const got = await tx.select({ account: moneyLedger.account, amount: moneyLedger.amount, dmsRef: moneyLedger.dmsRef }).from(moneyLedger).where(eq(moneyLedger.docId, old.id));
      const sig = (xs: { account: string; ref: string | null; amount: Decimal }[]) => {
        const m = new Map<string, Decimal>();
        for (const x of xs) m.set(`${x.account}|${x.ref ?? ''}`, (m.get(`${x.account}|${x.ref ?? ''}`) ?? new Decimal(0)).plus(x.amount));
        return [...m].filter(([, a]) => !a.isZero()).map(([k, a]) => `${k}:${a.toFixed(0)}`).sort().join(';');
      };
      const kind = p.dto.kind;
      const want: { account: string; ref: string | null; amount: Decimal }[] = p.dto.lines.map((l) => ({ account: l.account as string, ref: l.ref, amount: l.account === 'ap_vf' ? money(l.amount) : money(l.amount).neg() }));
      const ap = want.filter((l) => l.account === 'ap_vf').reduce((a, l) => a.plus(l.amount), new Decimal(0));
      const ar = want.filter((l) => l.account !== 'ap_vf').reduce((a, l) => a.minus(l.amount), new Decimal(0));
      if (kind === 'in') want.push({ account: p.dto.method, ref: null, amount: ar });
      if (kind === 'out') want.push({ account: p.dto.method, ref: null, amount: ap.neg() });
      if (sig(got.map((g) => ({ account: g.account, ref: g.dmsRef, amount: new Decimal(g.amount) }))) !== sig(want))
        throw new DomainError('IDEMPOTENCY_CONFLICT', `Lần bấm trước đã ghi phiếu ${old.docNo} với khoản / số tiền / cách trả khác. Tải lại để xem phiếu đã ghi.`, 409);
      return { docNo: old.docNo, duplicate: true };
    }
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'vf-pay:' + p.branchId}))`);
    const { kind, lines } = p.dto;
    if (p.dto.txnDate) {
      const today = vnDay(p.now);
      const oldest = vnDay(new Date(p.now.getTime() - 92 * 86_400_000));
      if (p.dto.txnDate > today || p.dto.txnDate < oldest) throw new DomainError('VF_TXN_DATE', 'Ngày giao dịch không được sau hôm nay hay cũ hơn 3 tháng.');
      // W43 (Gemini G5): sổ công nợ VinFast tính theo ngày giao dịch: ngày nằm trong kỳ đã khóa sổ thì không ghi (bộ ghi sổ chỉ kiểm ngày ghi).
      const lk = await tx.execute<{ until: string | null }>(sql`select to_char(c.books_locked_until, 'YYYY-MM-DD') until from branches b join companies c on c.id = b.company_id where b.id = ${p.branchId}`);
      const until = lk.rows[0]?.until;
      if (until && p.dto.txnDate <= until)
        throw new DomainError('BOOKS_LOCKED', `Đã khóa sổ đến hết ngày ${until.split('-').reverse().join('/')}: không ghi được giao dịch VinFast ngày ${p.dto.txnDate.split('-').reverse().join('/')}.`, 409);
    }
    for (const l of lines) {
      if (kind === 'in' && l.account === 'ap_vf') throw new DomainError('VF_PAYMENT_ACCOUNT', 'Tiền VinFast trả chỉ gắn vào khoản VinFast nợ (DC, bảo hành, GSM, khác).');
      if (kind === 'out' && l.account !== 'ap_vf') throw new DomainError('VF_PAYMENT_ACCOUNT', 'Trả tiền VinFast chỉ gắn vào khoản phải trả VinFast.');
    }
    const open = await openItems(tx, p.branchId, p.now);
    const used = new Map<string, Decimal>();
    for (const l of lines) {
      const k = `${l.account}|${l.ref}`;
      const it = open.find((o) => o.account === l.account && o.ref === l.ref && !o.wrongSide);
      if (!it) throw new DomainError('VF_ITEM_NOT_OPEN', `Không có khoản còn mở ${l.ref} ở "${MONEY_ACCOUNTS[l.account]}". Xem danh sách khoản còn mở.`);
      const total = (used.get(k) ?? new Decimal(0)).plus(money(l.amount));
      if (total.lte(0) || total.gt(it.open)) throw new DomainError('VF_PAYMENT_OVER_OPEN', `Khoản ${l.ref} chỉ còn ${it.open}đ.`);
      used.set(k, total);
    }
    const ap = lines.filter((l) => l.account === 'ap_vf').reduce((s, l) => s.plus(l.amount), new Decimal(0));
    const ar = lines.filter((l) => l.account !== 'ap_vf').reduce((s, l) => s.plus(l.amount), new Decimal(0));
    if (kind === 'offset' && (!ap.eq(ar) || ap.isZero())) throw new DomainError('VF_OFFSET_UNBALANCED', `Bù trừ phải bằng nhau: phải trả VinFast ${ap.toFixed(0)}đ, VinFast nợ ${ar.toFixed(0)}đ.`);
    // W20: tiền chuyển khoản với VinFast phải có số tham chiếu ngân hàng (để khớp sao kê).
    if (kind !== 'offset' && p.dto.method === 'bank' && (p.dto.bankRef ?? '').trim().length < 3) throw new DomainError('BANK_REF_REQUIRED', 'Chuyển khoản phải ghi số tham chiếu ngân hàng.');
    // Kiểm tra 13/12 (vòng 3, lỗi 1): trả tiền VinFast là tiền rời đại lý, như phiếu chi trả NCC (W40): người không có quyền duyệt
    // phải xin quản lý; quá ngưỡng thì chủ đại lý. Trước: ai có quyền công nợ VinFast cũng tự ghi chi tiền mặt khỏi két.
    if (kind === 'out')
      await requireApproval(tx, {
        branchId: p.branchId,
        userId: p.userId,
        canApprove: await hasBranchPermission(tx, p.userId, p.branchId, 'approve.manager'),
        approvalId: p.dto.approvalId,
        kind: 'vf_pay',
        amount: ap,
        // Kiểm tra 13/12 (vòng 7, lỗi 2): cấp duyệt xét theo tổng tiền trả VinFast người này tự duyệt trong ngày cộng phiếu này.
        levelAmount: (await selfApprovedToday(tx, { branchId: p.branchId, userId: p.userId, kind: 'vf_pay', now: p.now })).plus(ap),
        summary: `Trả VinFast ${ap.toFixed(0)}đ bằng ${p.dto.method === 'cash' ? 'tiền mặt' : `chuyển khoản ${(p.dto.bankRef ?? '').trim()}`}: ${lines.map((l) => l.ref).join(', ')}`,
        code: 'VF_PAY_NEEDS_APPROVAL',
        message: 'Trả tiền VinFast cần quản lý duyệt.',
        now: p.now,
      });
    const memo = (l: { ref: string }) => `${kind === 'in' ? 'VinFast trả' : kind === 'out' ? 'Trả VinFast' : 'Bù trừ'} ${l.ref}${p.dto.bankRef ? ` (${p.dto.bankRef})` : ''}`;
    const m: MoneyLine[] = lines.map((l) => ({ account: l.account, partner: VF, amount: l.account === 'ap_vf' ? money(l.amount) : money(l.amount).neg(), dmsRef: l.ref, memo: memo(l) }));
    if (kind === 'in') m.push({ account: p.dto.method, amount: ar, memo: `VinFast trả tiền${p.dto.bankRef ? ` (${p.dto.bankRef})` : ''}` });
    if (kind === 'out') m.push({ account: p.dto.method, amount: ap.neg(), memo: `Trả tiền VinFast${p.dto.bankRef ? ` (${p.dto.bankRef})` : ''}` });
    const doc = await engine.post({ id: p.key, docType: 'TV', branchId: p.branchId, createdBy: p.userId, stock: [], money: m, payload: { kind, bankRef: p.dto.bankRef ?? null, txnDate: p.dto.txnDate ?? null, note: p.dto.note ?? null } }, tx);
    if (kind !== 'offset' && p.dto.method === 'bank')
      await recordVfBankPayment(tx, { branchId: p.branchId, userId: p.userId, docId: doc.doc.id, direction: kind === 'in' ? 'in' : 'out', amount: kind === 'in' ? ar : ap, bankRef: p.dto.bankRef!, note: kind === 'in' ? 'VinFast trả tiền' : 'Trả tiền VinFast' });
    // W43 (Gemini G5): tiền mặt với VinFast qua ca thu ngân như phiếu thu / chi: phải mở ca, chi thì két phải đủ (trước: trừ sổ quỹ
    // thẳng, két ca không đổi → sổ quỹ và kết ca lệch, chi được khi két 0đ).
    if (kind !== 'offset' && p.dto.method === 'cash')
      await recordPayments(tx, { branchId: p.branchId, userId: p.userId, docId: doc.doc.id, rows: [{ direction: kind === 'in' ? 'in' : 'out', method: 'cash', amount: kind === 'in' ? ar : ap, source: 'vf_payment', note: kind === 'in' ? 'VinFast trả tiền' : 'Trả tiền VinFast' }] });
    await audit(tx, { actor: p.actor, action: 'vf_payment', entity: 'documents', entityId: doc.doc.id, after: { kind, lines } });
    return { docNo: doc.doc.docNo, duplicate: doc.duplicate };
  });
}

/**
 * Kiểm tra 13/12 (vòng 3, lỗi 5): hủy phiếu tiền với VinFast ghi nhầm (sai khoản, sai số tiền) bằng chứng từ đảo. Trước đây không
 * có đường hủy nào (Sổ quỹ chỉ hủy phiếu thu / chi tay), ghi nhầm là kẹt. Quản lý làm; dòng chuyển khoản đã khớp sao kê thì không hủy.
 */
export async function cancelVfPayment(db: Db, engine: PostingEngine, p: { key: string; docId: string; branchId: string; userId: string; actor: string; reason: string }) {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'vf-pay:' + p.branchId}))`);
    const [d] = (await tx.execute(sql`select id, doc_no "docNo", doc_type "docType", branch_id "branchId", created_by "createdBy" from documents where id = ${p.docId}`)).rows as { id: string; docNo: string; docType: string; branchId: string; createdBy: string | null }[];
    if (!d || d.branchId !== p.branchId || d.docType !== 'TV') throw new DomainError('NOT_FOUND', 'Không tìm thấy phiếu tiền với VinFast.', 404);
    if (!(await hasBranchPermission(tx, p.userId, p.branchId, 'approve.manager'))) throw new DomainError('FORBIDDEN', 'Hủy phiếu tiền với VinFast cần quản lý làm.', 403);
    const rev = await engine.cancel({ id: p.key, docId: d.id, reason: p.reason, by: p.userId }, tx);
    if (rev.duplicate) return { docNo: rev.doc.docNo, duplicate: true };
    const rows = await tx.select().from(payments).where(eq(payments.docId, d.id));
    // Kiểm tra 13/12 (vòng 6, lỗi 6): hủy phiếu VinFast TRẢ cho đại lý là tiền ra khỏi đại lý → xét ngưỡng như "Trả tiền VinFast".
    const leaving = rows.filter((r) => r.direction === 'in').reduce((a, r) => a.plus(r.amount), new Decimal(0));
    if (leaving.gt(0)) await assertApproveLevel(tx, { userId: p.userId, branchId: p.branchId, kind: 'vf_pay', amount: leaving });
    if (rows.some((r) => r.reconciledAt)) throw new DomainError('PAYMENT_RECONCILED', 'Phiếu đã khớp sao kê ngân hàng, không hủy được. Ghi phiếu mới để điều chỉnh.');
    const cash = rows.filter((r) => r.method === 'cash');
    if (cash.length)
      await recordPayments(tx, { branchId: p.branchId, userId: p.userId, docId: rev.doc.id, rows: cash.map((r) => ({ direction: r.direction === 'in' ? ('out' as const) : ('in' as const), method: 'cash' as const, amount: new Decimal(r.amount), source: 'cancel', refId: d.id, note: p.reason })) });
    // Chuyển khoản: dòng đảo không qua ca (như lúc ghi), giữ mã giao dịch và tài khoản cũ; mã giao dịch dùng lại được cho phiếu ghi đúng.
    for (const r of rows.filter((x) => x.method === 'bank'))
      await tx.insert(payments).values({ branchId: p.branchId, shiftId: null, direction: r.direction === 'in' ? 'out' : 'in', method: 'bank', amount: r.amount, source: 'cancel', refId: d.id, docId: rev.doc.id, note: p.reason, bankRef: r.bankRef, bankAccountId: r.bankAccountId, createdBy: p.userId });
    // Kiểm tra 13/12 (vòng 8, lỗi 4): phiếu trả VinFast tự duyệt bị hủy thì trả lại hạn mức tự duyệt trong ngày của người lập.
    const paidOut = rows.filter((r) => r.direction === 'out').reduce((a, r) => a.plus(r.amount), new Decimal(0));
    if (d.createdBy && paidOut.gt(0)) await releaseSelfApproval(tx, { branchId: p.branchId, userId: d.createdBy, kind: 'vf_pay', amount: paidOut, by: p.userId, note: `${d.docNo} (${p.reason})` });
    await audit(tx, { actor: p.actor, action: 'cancel', entity: 'documents', entityId: d.id, after: { status: 'cancelled', docNo: d.docNo, reversal: rev.doc.docNo, reason: p.reason } });
    return { docNo: rev.doc.docNo, duplicate: false };
  });
}

// ---------------------------------------------------------------- đối soát hằng tháng

/** Các khoản PM theo cùng chiều VinFast. Tiền TV: một khoản mỗi chứng từ, theo số tham chiếu ngân hàng (VinFast ghi theo lần trả). */
export async function pmItems(q: Q, branchId: string, period: string): Promise<PmItem[]> {
  const [from, to] = periodRange(period);
  const rows = await ledgerRows(q, branchId, to);
  const items = new Map<string, PmItem>();
  const groupByRef = new Map<string, PmItem['group']>();
  // Nhóm của khoản được trả: xét cả chứng từ sau kỳ (phiếu ghi ngày giao dịch sớm hơn ngày nhập DO).
  for (const r of await ledgerRows(q, branchId)) if ((r.origType ?? r.docType) !== 'TV') groupByRef.set(itemKey(r), groupOf(r));
  for (const r of rows) {
    const isPay = (r.origType ?? r.docType) === 'TV';
    const payload = (r.payload ?? {}) as { bankRef?: string | null; kind?: string };
    const key = isPay ? (payload.bankRef ?? r.origNo ?? r.docNo) : itemKey(r);
    // W21: một lần chuyển khoản trả cả xe lẫn phụ tùng → tách theo nhóm của từng khoản được trả (đối chiếu từng nhóm riêng).
    const group = isPay ? (groupByRef.get(itemKey(r)) ?? groupOf(r)) : groupOf(r);
    // Bù trừ (không có tiền đi qua ngân hàng) giữ một khoản: hai bên bằng nhau, tổng 0.
    const id = isPay && payload.kind === 'offset' ? key : `${key}|${group}`;
    const it = items.get(id) ?? { key, refs: key.split(',').map((s) => s.trim()).filter(Boolean), net: new Decimal(0), inPeriod: false, group, docNos: [] };
    it.net = it.net.minus(r.amount);
    if (r.txnTime >= from) it.inPeriod = true;
    const no = r.origNo ?? r.docNo;
    if (!it.docNos.includes(no)) it.docNos.push(no);
    items.set(id, it);
  }
  return [...items.values()];
}

export async function pasteRecon(db: Db, p: { branchId: string; userId: string; actor: string; now: Date; dto: { period: string; group: PmItem['group']; text: string } }) {
  let parsed;
  try {
    parsed = parseReconPaste(p.dto.text);
  } catch (e) {
    if (e instanceof ReconPasteError) throw new DomainError(e.code, e.message);
    throw e;
  }
  const period = p.dto.period.padStart(7, '0');
  return db.transaction(async (tx) => {
    // W40 (Gemini vòng 9): hai người dán cùng kỳ cùng lúc: người sau chờ, không ra 2 lần đối soát cùng "đang mở".
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'vf-recon:' + p.branchId + ':' + period + ':' + p.dto.group}))`);
    const r = reconcile(parsed.lines, await pmItems(tx, p.branchId, period), p.dto.group);
    await tx.update(vfRecons).set({ status: 'superseded' }).where(and(eq(vfRecons.branchId, p.branchId), eq(vfRecons.period, period), eq(vfRecons.group, p.dto.group), inArray(vfRecons.status, ['open', 'answered'])));
    const [rec] = await tx
      .insert(vfRecons)
      .values({ branchId: p.branchId, period, group: p.dto.group, agreeAll: r.agreeAll, vfTotal: r.vfTotal.toFixed(0), pmTotal: r.pmTotal.toFixed(0), answer: draftAnswer(r), pastedBy: p.userId })
      .returning();
    if (r.lines.length) {
      await tx.insert(vfReconLines).values(
        r.lines.map((l) => ({ reconId: rec!.id, rowNo: l.rowNo, ref: l.ref, vfDate: l.vfDate, description: l.description, vfNet: l.vfNet?.toFixed(0) ?? null, pmNet: l.pmNet?.toFixed(0) ?? null, result: l.result, reason: l.reason })),
      );
    }
    await audit(tx, { actor: p.actor, action: 'paste', entity: 'vf_recons', entityId: rec!.id, after: { period, group: p.dto.group, lines: r.lines.length, agreeAll: r.agreeAll } });
    await syncReconAlerts(tx, p.branchId, p.now);
    return { ...(await reconView(tx, p.branchId, rec!.id)), parseErrors: parsed.errors };
  });
}

export async function reconView(q: Q, branchId: string, id: string) {
  const [rec] = await q.select().from(vfRecons).where(eq(vfRecons.id, id));
  if (!rec || rec.branchId !== branchId) throw new DomainError('RECON_NOT_FOUND', 'Không tìm thấy lần đối soát.', 404);
  const lines = await q.select().from(vfReconLines).where(eq(vfReconLines.reconId, id)).orderBy(sql`${vfReconLines.rowNo} = 0`, asc(vfReconLines.rowNo), asc(vfReconLines.ref));
  return { recon: rec, lines };
}

export async function listRecons(q: Q, branchId: string) {
  return q.select().from(vfRecons).where(eq(vfRecons.branchId, branchId)).orderBy(desc(vfRecons.createdAt)).limit(100);
}

/** Người làm đã bấm Đồng ý / Không đồng ý trên DMS (PM không bấm thay). */
export async function markReconAnswered(db: Db, p: { branchId: string; id: string; agree: boolean; userId: string; actor: string; now: Date }) {
  return db.transaction(async (tx) => {
    const [rec] = await tx.select().from(vfRecons).where(eq(vfRecons.id, p.id)).for('update');
    if (!rec || rec.branchId !== p.branchId) throw new DomainError('RECON_NOT_FOUND', 'Không tìm thấy lần đối soát.', 404);
    if (rec.status !== 'open') throw new DomainError('RECON_NOT_OPEN', rec.status === 'superseded' ? 'Đã có lần dán mới hơn cho kỳ này.' : 'Lần đối soát này đã trả lời.');
    // W40 (Gemini vòng 9): sổ đại lý thấy lệch mà vẫn bấm Đồng ý với VinFast = chấp nhận mất tiền: chỉ quản lý được ghi.
    if (p.agree && !rec.agreeAll && !(await hasBranchPermission(tx, p.userId, p.branchId, 'approve.manager')))
      throw new DomainError('RECON_AGREE_NEEDS_MANAGER', 'Sổ đại lý đang lệch với VinFast: bấm Đồng ý cần quản lý làm (hoặc trả lời Không đồng ý).', 403);
    await tx.update(vfRecons).set({ status: 'answered', answeredAt: p.now, answeredBy: p.userId, answeredAgree: p.agree }).where(eq(vfRecons.id, rec.id));
    await audit(tx, { actor: p.actor, action: 'answered', entity: 'vf_recons', entityId: rec.id, after: { agree: p.agree, agreeAll: rec.agreeAll } });
    await syncReconAlerts(tx, p.branchId, p.now);
    return reconView(tx, p.branchId, rec.id);
  });
}

/**
 * RECON_DUE: đã dán quá N ngày mà chưa trả lời trên DMS. RECON_RECHECK: đã trả lời Không đồng ý (hoặc bấm Đồng ý khi PM thấy lệch)
 * → chờ VinFast gửi lại, dán lại để kiểm. RECON_VF_ONLY: dòng VinFast có mà sổ đại lý không có (lần dán mới nhất).
 */
export async function syncReconAlerts(tx: Tx, branchId: string, now: Date) {
  const recs = await tx.select().from(vfRecons).where(and(eq(vfRecons.branchId, branchId), inArray(vfRecons.status, ['open', 'answered'])));
  const current: { code: string; refId?: string; dmsRef?: string; message: string }[] = [];
  const label = { vehicle: 'Xe máy điện', parts: 'Phụ tùng', other: 'Khác' } as const;
  for (const r of recs) {
    const name = `kỳ ${r.period} (${label[r.group]})`;
    const days = Math.round((Date.parse(vnDay(now)) - Date.parse(vnDay(r.createdAt))) / 86_400_000);
    if (r.status === 'open' && days > RECON_THRESHOLDS.answerDays) current.push({ code: 'RECON_DUE', refId: r.id, message: `Đối soát công nợ VinFast ${name} đã dán ${days} ngày, chưa trả lời trên DMS.` });
    if (r.status === 'answered' && (!r.answeredAgree || !r.agreeAll)) current.push({ code: 'RECON_RECHECK', refId: r.id, message: `Đối soát ${name}: ${r.answeredAgree ? 'đã bấm Đồng ý nhưng sổ đại lý thấy lệch' : 'đã trả lời Không đồng ý'}. Khi VinFast gửi lại, dán lại để kiểm.` });
    const vfOnly = await tx.select().from(vfReconLines).where(and(eq(vfReconLines.reconId, r.id), eq(vfReconLines.result, 'vf_only')));
    for (const l of vfOnly) current.push({ code: 'RECON_VF_ONLY', dmsRef: l.ref, message: `Đối soát ${name}: VinFast ghi ${l.ref} (${l.vfNet}đ) mà sổ đại lý không có. Kiểm đã nhận hàng / ghi nhận chưa.` });
  }
  await syncAlerts(tx, { branchId, codes: RECON_ALERTS, current, now, resolvedBy: 'tự động (đối soát)' });
  return current;
}
