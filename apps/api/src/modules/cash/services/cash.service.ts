/**
 * T09 / QT-11 — ca thu ngân, phiếu thu/chi, sổ quỹ, công nợ khách, kết ca cả cửa hàng.
 * Mọi khoản thu trên PM (bán quầy, xưởng T10, bán xe T08, thu nợ) vào ca đang mở của người thu (`recordPayments`).
 */
import { and, asc, desc, eq, gte, inArray, lt, sql } from 'drizzle-orm';
import { branches, cashShifts, customers, documents, moneyLedger, payments, users, type Db, type Tx } from '@vin/db';
import { phone as phoneDigits } from '@vin/dms';
import { CccdQrError, Decimal, money, moneyToDb, parseCccdQr, toTwoLevelAddress, vnDay, vnToUtc, type CccdInfo } from '@vin/shared';
import { DomainError } from '../../../common/domain-error.js';
import { syncAlerts } from '../../alerts/index.js';
import type { MoneyLine, PostingEngine } from '../../ledger/index.js';
import { audit } from '../../platform/index.js';
import { CASH_THRESHOLDS, expectedCash } from './cash-rules.js';

type Q = Db | Tx;
const SHIFT_ALERTS = ['SHIFT_CASH_DIFF'] as const;

/** SĐT di động VN chuẩn 0xxxxxxxxx; sai thì lỗi. */
function normalizePhone(v: string): string {
  const d = phoneDigits(v);
  if (!d || !/^0\d{9}$/.test(d)) throw new Error('phone');
  return d;
}

// ---------------------------------------------------------------- khách hàng

export async function companyOfBranch(q: Q, branchId: string) {
  const [b] = await q.select({ c: branches.companyId }).from(branches).where(eq(branches.id, branchId));
  if (!b) throw new DomainError('BRANCH_UNKNOWN', 'Không tìm thấy chi nhánh.', 404);
  return b.c;
}

export async function createCustomer(db: Db, branchId: string, dto: { name: string; phone?: string; taxCode?: string; address?: string; idNo?: string; birthDate?: string; gender?: string }, actor: string) {
  const companyId = await companyOfBranch(db, branchId);
  let phone: string | null = null;
  if (dto.phone) {
    try {
      phone = normalizePhone(dto.phone);
    } catch {
      throw new DomainError('PHONE_INVALID', 'Số điện thoại không đúng.');
    }
  }
  return db.transaction(async (tx) => {
    if (phone) {
      const [dup] = await tx.select({ id: customers.id, name: customers.name }).from(customers).where(and(eq(customers.companyId, companyId), eq(customers.phone, phone)));
      if (dup) throw new DomainError('CUSTOMER_PHONE_TAKEN', `SĐT đã có khách ${dup.name}.`, 409);
    }
    if (dto.idNo) {
      const [dup] = await tx.select({ id: customers.id, name: customers.name }).from(customers).where(and(eq(customers.companyId, companyId), eq(customers.idNo, dto.idNo)));
      if (dup) throw new DomainError('CUSTOMER_ID_TAKEN', `Số CCCD đã có khách ${dup.name}.`, 409);
    }
    const [c] = await tx
      .insert(customers)
      .values({ companyId, name: dto.name, phone, taxCode: dto.taxCode ?? null, address: dto.address ?? null, idNo: dto.idNo ?? null, birthDate: dto.birthDate ?? null, gender: dto.gender ?? null })
      .returning();
    await audit(tx, { actor, action: 'create', entity: 'customers', entityId: c!.id });
    return c!;
  });
}

export async function findCustomers(q: Q, branchId: string, text: string) {
  const companyId = await companyOfBranch(q, branchId);
  const t = text.trim();
  let phone: string | null = null;
  try {
    phone = normalizePhone(t);
  } catch {
    /* không phải SĐT */
  }
  return q
    .select()
    .from(customers)
    .where(and(eq(customers.companyId, companyId), phone ? eq(customers.phone, phone) : /^\d{12}$/.test(t) ? eq(customers.idNo, t) : sql`${customers.name} ilike ${'%' + t + '%'}`))
    .limit(20);
}

async function getCustomer(q: Q, branchId: string, id: string) {
  const [c] = await q.select().from(customers).where(eq(customers.id, id));
  if (!c || c.companyId !== (await companyOfBranch(q, branchId))) throw new DomainError('CUSTOMER_NOT_FOUND', 'Không tìm thấy khách hàng.', 404);
  return c;
}

/** Khách còn nợ (tài khoản Khách hàng nợ, theo mã khách). */
export async function customerDebt(q: Q, customerId: string): Promise<Decimal> {
  const [r] = await q.select({ s: sql<string>`coalesce(sum(${moneyLedger.amount}), 0)` }).from(moneyLedger).where(and(eq(moneyLedger.account, 'ar_customer'), eq(moneyLedger.partner, customerId)));
  return new Decimal(r!.s);
}

/** Tiền cọc khách đang gửi (tài khoản Tiền cọc của khách, số dương = đại lý đang giữ). */
export async function customerDeposit(q: Q, customerId: string): Promise<Decimal> {
  const [r] = await q.select({ s: sql<string>`coalesce(sum(${moneyLedger.amount}), 0)` }).from(moneyLedger).where(and(eq(moneyLedger.account, 'customer_deposit'), eq(moneyLedger.partner, customerId)));
  return new Decimal(r!.s).neg();
}

export async function customerCard(q: Q, branchId: string, id: string) {
  const c = await getCustomer(q, branchId, id);
  return { ...c, debt: (await customerDebt(q, id)).toFixed(0), deposit: (await customerDeposit(q, id)).toFixed(0) };
}

/** Quét QR CCCD: thông tin trên thẻ, địa chỉ 2 cấp, khách cũ nếu đã có (theo số CCCD). */
export async function scanCccd(q: Q, branchId: string, qr: string) {
  let info: CccdInfo;
  try {
    info = parseCccdQr(qr);
  } catch (e) {
    if (e instanceof CccdQrError) throw new DomainError('CCCD_QR_INVALID', e.message);
    throw e;
  }
  const companyId = await companyOfBranch(q, branchId);
  const [existing] = await q.select().from(customers).where(and(eq(customers.companyId, companyId), eq(customers.idNo, info.idNo)));
  return { info, address: toTwoLevelAddress(info.rawAddress), existing: existing ?? null };
}

// ---------------------------------------------------------------- ca

export async function openShiftOf(q: Q, branchId: string, userId: string) {
  const [s] = await q.select().from(cashShifts).where(and(eq(cashShifts.branchId, branchId), eq(cashShifts.userId, userId), eq(cashShifts.status, 'open')));
  return s ?? null;
}

export async function openShift(db: Db, p: { id: string; branchId: string; userId: string; openingCash: string; now: Date }) {
  return db.transaction(async (tx) => {
    const old = await tx.query.cashShifts.findFirst({ where: eq(cashShifts.id, p.id) });
    if (old) return old;
    if (await openShiftOf(tx, p.branchId, p.userId)) throw new DomainError('SHIFT_ALREADY_OPEN', 'Bạn đang có ca mở ở chi nhánh này. Kết ca cũ trước.');
    const [s] = await tx.insert(cashShifts).values({ id: p.id, branchId: p.branchId, userId: p.userId, openingCash: moneyToDb(money(p.openingCash))!, openedAt: p.now }).returning();
    return s!;
  });
}

export interface PaymentIn {
  direction: 'in' | 'out';
  method: 'cash' | 'bank';
  amount: Decimal;
  source: string;
  refId?: string | null;
  customerId?: string | null;
  note?: string | null;
}

/** Ghi các dòng thu/chi vào ca đang mở của người làm (bắt buộc có ca). Gọi trong cùng giao dịch với chứng từ. */
export async function recordPayments(tx: Tx, p: { branchId: string; userId: string; docId: string; rows: PaymentIn[] }) {
  const rows = p.rows.filter((r) => !r.amount.isZero());
  if (!rows.length) return null;
  const shift = await openShiftOf(tx, p.branchId, p.userId);
  if (!shift) throw new DomainError('SHIFT_NOT_OPEN', 'Chưa mở ca thu ngân. Mở ca rồi thu tiền.');
  await tx.insert(payments).values(
    rows.map((r) => ({
      branchId: p.branchId,
      shiftId: shift.id,
      direction: r.direction,
      method: r.method,
      amount: r.amount.toFixed(0),
      source: r.source,
      refId: r.refId ?? null,
      customerId: r.customerId ?? null,
      docId: p.docId,
      note: r.note ?? null,
      createdBy: p.userId,
    })),
  );
  return shift.id;
}

async function shiftRows(q: Q, shiftId: string) {
  const rows = await q.select().from(payments).where(eq(payments.shiftId, shiftId));
  return rows.map((r) => ({ ...r, amount: new Decimal(r.amount) }));
}

async function syncShiftAlerts(tx: Tx, branchId: string, now: Date) {
  const pending = await tx
    .select({ id: cashShifts.id, diff: cashShifts.diff, name: users.fullName })
    .from(cashShifts)
    .innerJoin(users, eq(users.id, cashShifts.userId))
    .where(and(eq(cashShifts.branchId, branchId), eq(cashShifts.status, 'pending_approval')));
  await syncAlerts(tx, {
    branchId,
    codes: SHIFT_ALERTS,
    current: pending.map((s) => ({ code: 'SHIFT_CASH_DIFF', refId: s.id, message: `Ca của ${s.name} lệch tiền mặt ${new Decimal(s.diff!).toFixed(0)}đ, chờ quản lý duyệt.` })),
    now,
    resolvedBy: 'tự động (đã duyệt kết ca)',
  });
}

/** Lệch tiền kết ca vào sổ: thiếu = chi phí đại lý chịu (tới khi quy trách nhiệm), thừa = giảm chi phí. */
async function postShiftDiff(tx: Tx, engine: PostingEngine, s: typeof cashShifts.$inferSelect, diff: Decimal, userId: string) {
  if (diff.isZero()) return null;
  const money: MoneyLine[] = [
    { account: 'cash', amount: diff, memo: 'Lệch tiền kết ca' },
    { account: 'dealer_expense', amount: diff.neg(), memo: 'Lệch tiền kết ca' },
  ];
  const r = await engine.post({ id: s.id, docType: 'KC', branchId: s.branchId, createdBy: userId, stock: [], money, payload: { shiftId: s.id } }, tx);
  return r.doc.id;
}

/** Kết ca: nhập tiền đếm; PM so với số phải có. Lệch quá ngưỡng → chờ quản lý duyệt (`SHIFT_CASH_DIFF`). */
export async function closeShift(db: Db, engine: PostingEngine, p: { branchId: string; userId: string; counted: string; note?: string; actor: string; now: Date }) {
  return db.transaction(async (tx) => {
    const s = await openShiftOf(tx, p.branchId, p.userId);
    if (!s) throw new DomainError('SHIFT_NOT_OPEN', 'Không có ca đang mở.');
    const expected = expectedCash(new Decimal(s.openingCash), await shiftRows(tx, s.id));
    const counted = money(p.counted);
    const diff = counted.minus(expected);
    const needApproval = diff.abs().gt(CASH_THRESHOLDS.shiftDiff);
    const diffDocId = needApproval ? null : await postShiftDiff(tx, engine, s, diff, p.userId);
    const [r] = await tx
      .update(cashShifts)
      .set({ status: needApproval ? 'pending_approval' : 'closed', closedAt: p.now, expectedCash: expected.toFixed(0), countedCash: counted.toFixed(0), diff: diff.toFixed(0), diffDocId, note: p.note ?? null })
      .where(eq(cashShifts.id, s.id))
      .returning();
    await audit(tx, { actor: p.actor, action: 'close', entity: 'cash_shifts', entityId: s.id, after: { expected: expected.toFixed(0), counted: counted.toFixed(0), diff: diff.toFixed(0) } });
    await syncShiftAlerts(tx, p.branchId, p.now);
    return r!;
  });
}

export async function approveShift(db: Db, engine: PostingEngine, p: { branchId: string; shiftId: string; userId: string; note?: string; actor: string; now: Date }) {
  return db.transaction(async (tx) => {
    const [s] = await tx.select().from(cashShifts).where(eq(cashShifts.id, p.shiftId)).for('update');
    if (!s || s.branchId !== p.branchId) throw new DomainError('SHIFT_NOT_FOUND', 'Không tìm thấy ca.', 404);
    if (s.status !== 'pending_approval') throw new DomainError('SHIFT_NOT_PENDING', 'Ca không chờ duyệt.');
    if (s.userId === p.userId) throw new DomainError('SHIFT_SELF_APPROVE', 'Không tự duyệt ca của mình.', 403);
    const diffDocId = await postShiftDiff(tx, engine, s, new Decimal(s.diff!), p.userId);
    const [r] = await tx.update(cashShifts).set({ status: 'closed', approvedBy: p.userId, diffDocId, note: [s.note, p.note].filter(Boolean).join(' · ') || null }).where(eq(cashShifts.id, s.id)).returning();
    await audit(tx, { actor: p.actor, action: 'approve', entity: 'cash_shifts', entityId: s.id, after: { diff: s.diff } });
    await syncShiftAlerts(tx, p.branchId, p.now);
    return r!;
  });
}

/** Kết ca cả cửa hàng (một màn hình): mọi ca mở trong ngày của chi nhánh, tiền theo hình thức và nguồn. */
export async function shiftsOfDay(q: Q, branchId: string, day: string) {
  const [y, m, d] = day.split('-').map(Number);
  const from = vnToUtc(y!, m!, d!);
  const to = new Date(from.getTime() + 86_400_000);
  const shifts = await q
    .select({ s: cashShifts, name: users.fullName })
    .from(cashShifts)
    .innerJoin(users, eq(users.id, cashShifts.userId))
    .where(and(eq(cashShifts.branchId, branchId), gte(cashShifts.openedAt, from), lt(cashShifts.openedAt, to)))
    .orderBy(asc(cashShifts.openedAt));
  const rows = shifts.length ? await q.select().from(payments).where(inArray(payments.shiftId, shifts.map((x) => x.s.id))) : [];
  return shifts.map(({ s, name }) => {
    const mine = rows.filter((r) => r.shiftId === s.id).map((r) => ({ ...r, amount: new Decimal(r.amount) }));
    const sum = (f: (r: (typeof mine)[number]) => boolean) => mine.filter(f).reduce((a, r) => (r.direction === 'in' ? a.plus(r.amount) : a.minus(r.amount)), new Decimal(0)).toFixed(0);
    const bySource: Record<string, string> = {};
    for (const src of new Set(mine.map((r) => r.source))) bySource[src] = sum((r) => r.source === src);
    return {
      id: s.id,
      cashier: name,
      status: s.status,
      openedAt: s.openedAt,
      closedAt: s.closedAt,
      openingCash: s.openingCash,
      cash: sum((r) => r.method === 'cash'),
      bank: sum((r) => r.method === 'bank'),
      bySource,
      expectedCash: s.status === 'open' ? expectedCash(new Decimal(s.openingCash), mine).toFixed(0) : s.expectedCash,
      countedCash: s.countedCash,
      diff: s.diff,
    };
  });
}

// ---------------------------------------------------------------- phiếu thu / chi

/**
 * Thu nợ khách (PT), chi phí (PC), nộp tiền mặt vào ngân hàng (PC). Tiền vào/ra ca người làm.
 */
export async function postVoucher(
  db: Db,
  engine: PostingEngine,
  p: { id: string; branchId: string; userId: string; actor: string; canApprove?: boolean; now?: Date; kind: 'debt' | 'expense' | 'deposit_bank'; method: 'cash' | 'bank'; amount: string; customerId?: string; note?: string },
) {
  return db.transaction(async (tx) => {
    const old = await tx.query.documents.findFirst({ where: eq(documents.id, p.id) });
    if (old) return { docNo: old.docNo, duplicate: true };
    const amt = money(p.amount);
    if (amt.lte(0)) throw new DomainError('VALIDATION_FAILED', 'Số tiền phải lớn hơn 0.');
    let lines: MoneyLine[];
    let docType: 'PT' | 'PC';
    let pay: PaymentIn[];
    if (p.kind === 'debt') {
      if (!p.customerId) throw new DomainError('VALIDATION_FAILED', 'Chọn khách trả nợ.');
      await getCustomer(tx, p.branchId, p.customerId);
      const owed = await customerDebt(tx, p.customerId);
      if (amt.gt(owed)) throw new DomainError('DEBT_OVERPAID', `Khách chỉ còn nợ ${owed.toFixed(0)}đ.`);
      docType = 'PT';
      lines = [
        { account: p.method, amount: amt, memo: 'Thu nợ khách' },
        { account: 'ar_customer', partner: p.customerId, amount: amt.neg(), memo: 'Thu nợ khách' },
      ];
      pay = [{ direction: 'in', method: p.method, amount: amt, source: 'debt', customerId: p.customerId, note: p.note }];
    } else if (p.kind === 'expense') {
      // Phiếu chi: phải ghi lý do; một người tự chi trong ngày quá ngưỡng thì cần quản lý (chống chi khống cho khớp két).
      if (!p.note || p.note.trim().length < 3) throw new DomainError('EXPENSE_NEEDS_NOTE', 'Ghi lý do chi (chi cho việc gì, ai nhận).');
      if (!p.canApprove) {
        const now = p.now ?? new Date();
        const [y, m, d] = vnDay(now).split('-').map(Number) as [number, number, number];
        const [r] = await tx
          .select({ s: sql<string>`coalesce(sum(${payments.amount}), 0)` })
          .from(payments)
          .where(and(eq(payments.branchId, p.branchId), eq(payments.createdBy, p.userId), eq(payments.source, 'expense'), eq(payments.direction, 'out'), gte(payments.createdAt, vnToUtc(y, m, d))));
        const today = new Decimal(r!.s).plus(amt);
        if (today.gt(CASH_THRESHOLDS.expensePerDay))
          throw new DomainError('EXPENSE_NEEDS_APPROVAL', `Phiếu chi trong ngày của bạn sẽ thành ${today.toFixed(0)}đ, quá ${CASH_THRESHOLDS.expensePerDay.toFixed(0)}đ: nhờ quản lý lập phiếu chi này.`, 403);
      }
      docType = 'PC';
      lines = [
        { account: 'dealer_expense', amount: amt, memo: p.note ?? 'Chi phí' },
        { account: p.method, amount: amt.neg(), memo: p.note ?? 'Chi phí' },
      ];
      pay = [{ direction: 'out', method: p.method, amount: amt, source: 'expense', note: p.note }];
    } else {
      docType = 'PC';
      lines = [
        { account: 'bank', amount: amt, memo: 'Nộp tiền mặt vào ngân hàng' },
        { account: 'cash', amount: amt.neg(), memo: 'Nộp tiền mặt vào ngân hàng' },
      ];
      pay = [{ direction: 'out', method: 'cash', amount: amt, source: 'deposit_bank', note: p.note }];
    }
    const r = await engine.post({ id: p.id, docType, branchId: p.branchId, createdBy: p.userId, stock: [], money: lines, payload: { kind: p.kind, note: p.note ?? null } }, tx);
    await recordPayments(tx, { branchId: p.branchId, userId: p.userId, docId: r.doc.id, rows: pay });
    if (p.kind === 'expense') await audit(tx, { actor: p.actor, action: 'expense', entity: 'documents', entityId: r.doc.id, after: { amount: amt.toFixed(0), method: p.method, note: p.note } });
    return { docNo: r.doc.docNo, duplicate: false };
  });
}

/** Khách còn nợ chi nhánh (số dư phải thu khách khác 0), nợ lâu nhất trước. */
export async function customerDebts(q: Q, branchId: string) {
  const rows = await q
    .select({
      customerId: moneyLedger.partner,
      balance: sql<string>`sum(${moneyLedger.amount})`,
      since: sql<string>`min(${moneyLedger.txnTime})`,
      last: sql<string>`max(${moneyLedger.txnTime})`,
      name: customers.name,
      phone: customers.phone,
    })
    .from(moneyLedger)
    .innerJoin(customers, sql`${customers.id}::text = ${moneyLedger.partner}`)
    .where(and(eq(moneyLedger.branchId, branchId), eq(moneyLedger.account, 'ar_customer')))
    .groupBy(moneyLedger.partner, customers.name, customers.phone)
    .having(sql`sum(${moneyLedger.amount}) <> 0`)
    .orderBy(sql`min(${moneyLedger.txnTime})`);
  return rows.map((r) => ({ ...r, balance: new Decimal(r.balance).toFixed(0) }));
}

/** Sổ quỹ (tiền mặt) / sổ ngân hàng của chi nhánh: số đầu, từng dòng, số cuối. */
export async function cashBook(q: Q, branchId: string, account: 'cash' | 'bank', fromDay: string, toDay: string) {
  const [fy, fm, fd] = fromDay.split('-').map(Number);
  const [ty, tm, td] = toDay.split('-').map(Number);
  const from = vnToUtc(fy!, fm!, fd!);
  const to = new Date(vnToUtc(ty!, tm!, td!).getTime() + 86_400_000);
  const [o] = await q
    .select({ s: sql<string>`coalesce(sum(${moneyLedger.amount}), 0)` })
    .from(moneyLedger)
    .where(and(eq(moneyLedger.branchId, branchId), eq(moneyLedger.account, account), lt(moneyLedger.txnTime, from)));
  const rows = await q
    .select({ at: moneyLedger.txnTime, docNo: documents.docNo, docType: documents.docType, amount: moneyLedger.amount, memo: moneyLedger.memo })
    .from(moneyLedger)
    .innerJoin(documents, eq(documents.id, moneyLedger.docId))
    .where(and(eq(moneyLedger.branchId, branchId), eq(moneyLedger.account, account), gte(moneyLedger.txnTime, from), lt(moneyLedger.txnTime, to)))
    .orderBy(asc(moneyLedger.txnTime), asc(documents.docNo));
  let bal = new Decimal(o!.s);
  const opening = bal.toFixed(0);
  const lines = rows.map((r) => {
    bal = bal.plus(r.amount);
    return { ...r, amount: new Decimal(r.amount).toFixed(0), balance: bal.toFixed(0) };
  });
  return { opening, lines, closing: bal.toFixed(0) };
}

export async function recentShifts(q: Q, branchId: string) {
  return q.select().from(cashShifts).where(eq(cashShifts.branchId, branchId)).orderBy(desc(cashShifts.openedAt)).limit(50);
}
