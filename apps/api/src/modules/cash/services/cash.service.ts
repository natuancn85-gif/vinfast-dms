/**
 * T09 / QT-11 — ca thu ngân, phiếu thu/chi, sổ quỹ, công nợ khách, kết ca cả cửa hàng.
 * Mọi khoản thu trên PM (bán quầy, xưởng T10, bán xe T08, thu nợ) vào ca đang mở của người thu (`recordPayments`).
 */
import { and, asc, desc, eq, gte, inArray, isNull, lt, sql } from 'drizzle-orm';
import { alerts, bankAccounts, branches, cashCategories, cashShifts, customers, decryptPii, documents, encryptPii, moneyLedger, payments, users, vehicleSales, type Db, type Tx } from '@vin/db';
import { phone as phoneDigits } from '@vin/dms';
import { CccdQrError, Decimal, formatDate, money, moneyToDb, parseCccdQr, toTwoLevelAddress, vnDay, vnToUtc, type CccdInfo, type CustomerIn } from '@vin/shared';
import { DomainError } from '../../../common/domain-error.js';
import { syncAlerts } from '../../alerts/index.js';
import type { MoneyLine, PostingEngine } from '../../ledger/index.js';
import { assertApproveDomain, assertApproveLevel, hasBranchPermission, releaseSelfApproval, requireApproval, selfApprovedToday } from '../../approvals/index.js';
import { audit, snapshot } from '../../platform/index.js';
import { companyOf } from '../../catalog/index.js';
import { getSupplier, supplierDebt, supplierPartner } from '../../purchasing/index.js';
import { CASH_THRESHOLDS, expectedCash, SHIFT_START_ZERO, TILL_MODE } from './cash-rules.js';

type Q = Db | Tx;
const SHIFT_ALERTS = ['SHIFT_CASH_DIFF', 'SHIFT_CASH_NOT_HANDED'] as const;

/** SĐT VN chuẩn: di động 0xxxxxxxxx (10 số); W16: máy bàn 02xxxxxxxxx (11 số). Sai thì lỗi. */
function normalizePhone(v: string): string {
  const d = phoneDigits(v);
  if (!d || !/^(0\d{9}|02\d{9})$/.test(d)) throw new Error('phone');
  return d;
}

// ---------------------------------------------------------------- khách hàng

export async function companyOfBranch(q: Q, branchId: string) {
  const [b] = await q.select({ c: branches.companyId }).from(branches).where(eq(branches.id, branchId));
  if (!b) throw new DomainError('BRANCH_UNKNOWN', 'Không tìm thấy chi nhánh.', 404);
  return b.c;
}

const OPTIONAL_FIELDS = ['taxCode', 'address', 'idNo', 'birthDate', 'gender', 'subPhone', 'email', 'customerType', 'companyName', 'province', 'ward', 'source', 'note', 'groupName', 'area', 'ownerUserId', 'facebook'] as const;
const blank = (v: string | undefined) => (v === undefined ? undefined : v.trim() === '' ? null : v.trim());

function phoneOf(v: string | undefined, label = 'Số điện thoại') {
  const t = blank(v);
  if (t === undefined || t === null) return t;
  try {
    return normalizePhone(t);
  } catch {
    throw new DomainError('PHONE_INVALID', `${label} không đúng.`);
  }
}

/** Ai đang tạo / sửa: không được xem khách của nhân viên khác (`mineOnly`) hoặc không được xem SĐT (`phoneOk` = false). */
export interface CustomerViewer {
  mineOnly?: string | undefined;
  phoneOk?: boolean;
}

async function assertUnique(tx: Q, companyId: string, p: { phone?: string | null; idNo?: string | null; selfId?: string; viewer?: CustomerViewer }) {
  // Kiểm tra 14/12 (QA lỗi 9): câu báo trùng chỉ nêu tên khách khi người gõ được xem khách đó (trước: gõ một số bất kỳ là biết tên
  // khách của nhân viên khác / chủ số máy, dù vai trò không được xem SĐT hay khách người khác).
  const who = (d: { name: string; owner: string | null }) =>
    p.viewer?.phoneOk === false || (p.viewer?.mineOnly && d.owner && d.owner !== p.viewer.mineOnly) ? 'khác (do nhân viên khác phụ trách hoặc bạn không được xem)' : d.name;
  if (p.phone) {
    const [dup] = await tx.select({ id: customers.id, name: customers.name, owner: customers.ownerUserId }).from(customers).where(and(eq(customers.companyId, companyId), eq(customers.phone, p.phone)));
    if (dup && dup.id !== p.selfId) throw new DomainError('CUSTOMER_PHONE_TAKEN', `SĐT đã có khách ${who(dup)}.`, 409);
  }
  if (p.idNo) {
    const [dup] = await tx.select({ id: customers.id, name: customers.name, owner: customers.ownerUserId }).from(customers).where(and(eq(customers.companyId, companyId), eq(customers.idNo, p.idNo)));
    if (dup && dup.id !== p.selfId) throw new DomainError('CUSTOMER_ID_TAKEN', `Số CCCD đã có khách ${who(dup)}.`, 409);
  }
}

/** Tạo khách: chỉ cần tên (bán xe cần thêm SĐT); các ô khác tùy chọn, để trống vẫn lưu (W25). */
export async function createCustomer(db: Db, branchId: string, dto: CustomerIn, actor: string, userId: string | null = null, viewer?: CustomerViewer, key?: string) {
  const companyId = await companyOfBranch(db, branchId);
  const phone = phoneOf(dto.phone) ?? null;
  const subPhone = phoneOf(dto.subPhone, 'SĐT phụ') ?? null;
  const opt = Object.fromEntries(OPTIONAL_FIELDS.map((k) => [k, blank(dto[k]) ?? null]));
  return db.transaction(async (tx) => {
    if (key) {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'customer:' + key}))`);
      const [old] = await tx.select().from(customers).where(eq(customers.id, key));
      if (old && (old.companyId !== companyId || old.createdBy !== userId || old.name !== dto.name.trim() || (old.phone ?? null) !== phone))
        throw new DomainError('IDEMPOTENCY_CONFLICT', 'Lần bấm trước đã thêm một khách khác. Tải lại trang, tìm khách vừa thêm.', 409);
      if (old) return old;
    }
    await assertUnique(tx, companyId, { phone, idNo: opt.idNo, ...(viewer ? { viewer } : {}) });
    // W29: mã khách KH… tự tăng; bỏ qua mã đã có (khách chuyển từ KiotViet giữ mã cũ).
    let code = '';
    for (let i = 0; i < 50; i++) {
      code = (await tx.execute<{ c: string }>(sql`select 'KH' || lpad(nextval('customer_code_seq')::text, 6, '0') c`)).rows[0]!.c;
      if (!(await tx.select({ id: customers.id }).from(customers).where(and(eq(customers.companyId, companyId), eq(customers.code, code))))[0]) break;
    }
    const [c] = await tx
      .insert(customers)
      .values({ ...(key ? { id: key } : {}), companyId, name: dto.name.trim(), ...opt, phone, subPhone, createdBy: userId, code })
      .returning();
    await audit(tx, { actor, action: 'create', entity: 'customers', entityId: c!.id });
    return c!;
  });
}

/** W25: bổ sung / sửa thông tin khách sau. Chỉ đổi ô được gửi; chuỗi rỗng = xóa ô (trừ tên). */
export async function updateCustomer(db: Db, branchId: string, id: string, dto: Partial<CustomerIn>, actor: string, viewer?: CustomerViewer) {
  return db.transaction(async (tx) => {
    const old = await getCustomer(tx, branchId, id);
    const set: Record<string, string | null> = {};
    if (dto.name !== undefined) set.name = dto.name.trim();
    const phone = phoneOf(dto.phone);
    if (phone !== undefined) set.phone = phone;
    const subPhone = phoneOf(dto.subPhone, 'SĐT phụ');
    if (subPhone !== undefined) set.subPhone = subPhone;
    for (const k of OPTIONAL_FIELDS) {
      const v = blank(dto[k]);
      if (v !== undefined) set[k] = v;
    }
    await assertUnique(tx, old.companyId, { phone: set.phone, idNo: set.idNo, selfId: id, ...(viewer ? { viewer } : {}) });
    if (!Object.keys(set).length) return old;
    const [c] = await tx.update(customers).set(set).where(eq(customers.id, id)).returning();
    await audit(tx, { actor, action: 'update', entity: 'customers', entityId: id, before: Object.fromEntries(Object.keys(set).map((k) => [k, (old as Record<string, unknown>)[k]])), after: set });
    return c!;
  });
}

/** W41: người dùng tắt cờ "xem khách nhân viên khác" chỉ thấy khách mình phụ trách hoặc chưa ai phụ trách. */
export async function assertCustomerVisible(q: Q, id: string, mineOnly?: string) {
  if (!mineOnly) return;
  const [c] = await q.select({ owner: customers.ownerUserId }).from(customers).where(eq(customers.id, id));
  if (c?.owner && c.owner !== mineOnly) throw new DomainError('CUSTOMER_NOT_FOUND', 'Khách hàng này do nhân viên khác phụ trách.', 404);
}

/** Chữ người gõ dùng trong ILIKE: thoát \ % _ để không thành ký tự đặc biệt (và không lỗi khi kết thúc bằng \). */
const likeEsc = (s: string) => s.replace(/[\\%_]/g, (x) => '\\' + x);
const likeAny = (s: string) => `%${likeEsc(s)}%`;

/** `phoneOk` = có quyền xem SĐT. W43 (Gemini H1): không có quyền thì chỉ tìm được theo SĐT / CCCD đủ số — gõ một đoạn số
 * rồi thử dần sẽ dò ra số đang bị che. */
export async function findCustomers(q: Q, branchId: string, text: string, mineOnly?: string, phoneOk = true) {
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
    .where(
      and(
        eq(customers.companyId, companyId),
        mineOnly ? sql`(${customers.ownerUserId} is null or ${customers.ownerUserId} = ${mineOnly})` : undefined,
        phone
          ? eq(customers.phone, phone)
          : /^\d{12}$/.test(t)
            ? eq(customers.idNo, t)
            : // W16/W27: gõ một đoạn số (đầu, giữa hay đuôi SĐT, CCCD) cũng tìm được, như KiotViet.
              /^\d{4,11}$/.test(t) && phoneOk
              ? sql`(${customers.phone} like ${'%' + t + '%'} or ${customers.subPhone} like ${'%' + t + '%'})` // W51: CCCD mã hóa, chỉ tìm đủ 12 số
              : // W43 (người thử 09/12): thoát \ % _ — gõ một dấu \ làm máy chủ báo lỗi hệ thống.
                sql`(${customers.name} ilike ${likeAny(t)} or ${customers.companyName} ilike ${likeAny(t)} or ${customers.code} ilike ${likeEsc(t)})`,
      ),
    )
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

/** Tiền cọc khách còn dùng được (W10): số đang giữ trừ phần đã gắn vào đơn xe chưa giao. */
export async function freeDeposit(q: Q, customerId: string): Promise<Decimal> {
  const held = await customerDeposit(q, customerId);
  const [r] = await q
    .select({ s: sql<string>`coalesce(sum(${vehicleSales.paid}), 0)` })
    .from(vehicleSales)
    .where(and(eq(vehicleSales.customerId, customerId), inArray(vehicleSales.status, ['ordered', 'vin_matched'])));
  return held.minus(r!.s);
}

/** Khóa tiền cọc của một khách trong giao dịch: hai lệnh cùng dùng cọc chạy lần lượt. */
export async function lockDeposit(tx: Tx, customerId: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'deposit:' + customerId}))`);
}

/**
 * Dòng thu "Trừ tiền cọc" (W10): khách dùng tiền cọc còn lại trả cho đơn mới. Ghi Nợ Tiền cọc của khách, không vào ca
 * (không có tiền đi qua két). Trả về dòng sổ tiền cho phần trừ cọc; dòng tiền mặt / chuyển khoản do nơi gọi ghi như cũ.
 */
export async function depositLines(tx: Tx, p: { customerId: string | null | undefined; rows: readonly { method: string; amount: string }[]; memo: string }): Promise<MoneyLine[]> {
  const use = p.rows.filter((r) => r.method === 'deposit').reduce((a, r) => a.plus(money(r.amount)), new Decimal(0));
  if (use.lte(0)) return [];
  if (!p.customerId) throw new DomainError('DEPOSIT_NO_CUSTOMER', 'Trừ tiền cọc phải chọn khách.');
  await lockDeposit(tx, p.customerId);
  const free = await freeDeposit(tx, p.customerId);
  if (use.gt(free)) throw new DomainError('DEPOSIT_NOT_ENOUGH', `Khách chỉ còn ${free.toFixed(0)}đ tiền cọc dùng được (không tính tiền đã gắn vào đơn xe chưa giao).`);
  return [{ account: 'customer_deposit', partner: p.customerId, amount: use, memo: p.memo }];
}

/** Bỏ dòng "Trừ tiền cọc" khỏi danh sách tiền vào ca. */
export const tillRows = <T extends { method: string }>(rows: readonly T[]) => rows.filter((r): r is T & { method: 'cash' | 'bank' } => r.method === 'cash' || r.method === 'bank');

/**
 * QA 14/12 vòng 3: bấm lại cùng khóa (sau rớt mạng) mà số tiền / cách trả khác lần đã ghi → báo 409, không coi như đã thu theo số mới.
 * So tổng tiền mặt và tổng chuyển khoản thu vào của chứng từ cũ với các dòng gửi lần này.
 */
export async function assertSamePaySums(q: Q, p: { docId: string; docNo: string; rows: readonly { method: string; amount: string | Decimal; ref?: string | null }[]; direction?: 'in' | 'out' }) {
  const got = await q.select({ method: payments.method, amount: payments.amount, source: payments.source, bankRef: payments.bankRef }).from(payments).where(and(eq(payments.docId, p.docId), eq(payments.direction, p.direction ?? 'in')));
  const kept = got.filter((x) => x.source !== 'cancel' && x.source !== 'method_fix');
  const sum = (xs: readonly { method: string; amount: string | Decimal }[], m: string) => xs.filter((x) => x.method === m).reduce((a, x) => a.plus(money(x.amount)), new Decimal(0));
  const want = tillRows(p.rows);
  if (!sum(kept, 'cash').eq(sum(want, 'cash')) || !sum(kept, 'bank').eq(sum(want, 'bank')))
    throw new DomainError('IDEMPOTENCY_CONFLICT', `Lần bấm trước đã ghi phiếu ${p.docNo} với số tiền / cách trả khác. Tải lại để xem số đã ghi.`, 409);
  if (!sameBankRefs(kept, p.rows))
    throw new DomainError('IDEMPOTENCY_CONFLICT', `Lần bấm trước đã ghi phiếu ${p.docNo} với mã giao dịch chuyển khoản khác. Tải lại để xem mã đã ghi: sai thì sửa hình thức thu hoặc hủy phiếu.`, 409);
}

/**
 * QA 14/12 vòng 6 (lỗi 4): bấm lại cùng khóa mà đã sửa MÃ GIAO DỊCH chuyển khoản (gõ nhầm, sửa rồi gửi lại) → các nơi chỉ so tổng tiền
 * trả "đã ghi" trong khi sổ giữ mã sai: đối chiếu sao kê không khớp, mã đúng lại bị coi là chưa dùng (dùng lại được cho phiếu khác).
 * So bộ mã (không phân biệt hoa thường, dấu cách) của dòng chuyển khoản đã ghi với lần gửi này; lần gửi không ghi mã thì bỏ qua.
 */
export function sameBankRefs(got: readonly { method: string; bankRef: string | null }[], want: readonly { method: string; ref?: string | null }[]) {
  const w = want.filter((x) => x.method === 'bank');
  if (!w.length || w.some((x) => !x.ref?.trim())) return true;
  const sig = (xs: (string | null | undefined)[]) => xs.map((x) => refKey(x ?? '')).sort().join('|');
  return sig(got.filter((x) => x.method === 'bank').map((x) => x.bankRef)) === sig(w.map((x) => x.ref));
}

export async function customerCard(q: Q, branchId: string, id: string) {
  const c = await getCustomer(q, branchId, id);
  return { ...c, debt: (await customerDebt(q, id)).toFixed(0), deposit: (await customerDeposit(q, id)).toFixed(0), freeDeposit: (await freeDeposit(q, id)).toFixed(0) };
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

/** Ca đang mở. `lock`: khóa dòng ca (thu tiền và kết ca cùng lúc thì lần sau chờ, thấy ca đã đóng). */
export async function openShiftOf(q: Q, branchId: string, userId: string, lock = false) {
  const base = q.select().from(cashShifts).where(and(eq(cashShifts.branchId, branchId), eq(cashShifts.userId, userId), eq(cashShifts.status, 'open')));
  const [s] = lock ? await base.for('update') : await base;
  return s ?? null;
}

/**
 * Mở ca. W13: tiền đầu ca so với tiền đếm cuối ca trước của chính người đó ở chi nhánh (mỗi thu ngân một két).
 * Khác nhau (rút ra / bỏ thêm giữa hai ca) → phải ghi lý do, mở cảnh báo đỏ `SHIFT_OPENING_GAP` cho quản lý.
 * W14: tiền đầu ca ÍT hơn (tiền rời két) → quản lý duyệt trước (xin duyệt `shift_open_gap`; quản lý tự mở ca thì ghi dòng tự duyệt).
 */
export async function openShift(db: Db, p: { id: string; branchId: string; userId: string; openingCash: string; note?: string; canApprove?: boolean; approvalId?: string; now: Date }) {
  return db.transaction(async (tx) => {
    const old = await tx.query.cashShifts.findFirst({ where: eq(cashShifts.id, p.id) });
    // QA 14/12 vòng 7 (lỗi 4): khóa trùng chỉ trả ca cũ khi đúng ca của chính người này ở chi nhánh này, cùng tiền đầu ca.
    // Trước: khóa của ca người khác / chi nhánh khác cũng trả ca đó (lộ tiền ca người khác, người bấm tưởng mình đã mở ca);
    // sửa tiền đầu ca rồi bấm lại thì im lặng giữ số cũ (két lệch ngay từ đầu ca).
    if (old && (old.userId !== p.userId || old.branchId !== p.branchId)) throw new DomainError('IDEMPOTENCY_CONFLICT', 'Khóa gửi trùng đã dùng cho ca khác', 409);
    if (old && !new Decimal(old.openingCash).eq(money(p.openingCash)))
      throw new DomainError('IDEMPOTENCY_CONFLICT', `Ca đã mở với tiền đầu ca ${new Decimal(old.openingCash).toFixed(0)}đ. Tải lại trang để xem ca đang mở.`, 409);
    if (old) return old;
    // W14: hai tab mở ca cùng lúc → lần sau chờ lần trước, thấy ca đã mở (thay vì lỗi trùng khóa).
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'shift-open:' + p.branchId + ':' + p.userId}))`);
    if (await openShiftOf(tx, p.branchId, p.userId)) throw new DomainError('SHIFT_ALREADY_OPEN', 'Bạn đang có ca mở ở chi nhánh này. Kết ca cũ trước.');
    const opening = money(p.openingCash);
    const prev = await lastCounted(tx, p.branchId, p.userId);
    const gap = prev ? opening.minus(prev.counted) : new Decimal(0);
    if (!gap.isZero() && !p.note?.trim())
      throw new DomainError('SHIFT_OPENING_GAP', SHIFT_START_ZERO ? `Tiền cuối ca đã nộp kế toán nên ca mới mở với 0đ. Mở với ${opening.toFixed(0)}đ thì ghi lý do (ai đưa tiền lẻ) để quản lý duyệt.` : `Ca trước kết với ${prev!.counted.toFixed(0)}đ tiền mặt, ca này mở với ${opening.toFixed(0)}đ (${gap.gt(0) ? 'thêm' : 'bớt'} ${gap.abs().toFixed(0)}đ). Ghi lý do (đưa ai, nộp đâu) rồi mở ca.`, 400, {
        lastCounted: prev!.counted.toFixed(0),
      });
    // W16: cả THÊM tiền (bỏ thêm vào két) cũng phải quản lý xác nhận — không tự khai tiền đầu ca cao để che phiếu chi khống.
    if (!gap.isZero())
      await requireApproval(tx, {
        branchId: p.branchId,
        userId: p.userId,
        canApprove: !!p.canApprove,
        approvalId: p.approvalId,
        kind: 'shift_open_gap',
        amount: gap.abs(),
        summary: `Mở ca với ${opening.toFixed(0)}đ, ${SHIFT_START_ZERO ? 'phải mở 0đ' : `ca trước kết ${prev!.counted.toFixed(0)}đ`} (${gap.isNeg() ? 'bớt' : 'thêm'} ${gap.abs().toFixed(0)}đ): ${p.note!.trim()}`,
        code: 'SHIFT_OPEN_GAP_NEEDS_APPROVAL',
        message: gap.isNeg()
          ? `Tiền đầu ca ít hơn cuối ca trước ${gap.abs().toFixed(0)}đ: cần quản lý duyệt (xác nhận đã nhận số tiền này).`
          : `Tiền đầu ca nhiều hơn cuối ca trước ${gap.abs().toFixed(0)}đ: cần quản lý duyệt (xác nhận đã đưa thêm số tiền này).`,
        now: p.now,
      });
    const [s] = await tx.insert(cashShifts).values({ id: p.id, branchId: p.branchId, userId: p.userId, openingCash: moneyToDb(opening)!, openedAt: p.now }).returning();
    await syncShiftAlerts(tx, p.branchId, p.now);
    if (!gap.isZero()) {
      const [u] = await tx.select({ name: users.fullName }).from(users).where(eq(users.id, p.userId));
      await tx
        .insert(alerts)
        .values({ branchId: p.branchId, code: 'SHIFT_OPENING_GAP', refId: s!.id, message: `${u?.name ?? 'Thu ngân'} mở ca với ${opening.toFixed(0)}đ, ca trước kết ${prev!.counted.toFixed(0)}đ (${gap.gt(0) ? '+' : '−'}${gap.abs().toFixed(0)}đ): ${p.note!.trim()}` })
        .onConflictDoNothing();
      await audit(tx, { actor: u?.name ?? p.userId, action: 'open_gap', entity: 'cash_shifts', entityId: s!.id, after: { opening: opening.toFixed(0), lastCounted: prev!.counted.toFixed(0), note: p.note!.trim() } });
    } else if (!prev && opening.gt(0)) {
      // W43 (Gemini G4): ca đầu tiên (chưa ca nào kết) đặt tiền lẻ ban đầu không cần duyệt (cố ý, một lần khi bắt đầu dùng),
      // nhưng báo chủ đại lý số tiền tự khai này — tránh khai đầu ca cao để che phiếu chi.
      const [u] = await tx.select({ name: users.fullName }).from(users).where(eq(users.id, p.userId));
      await tx
        .insert(alerts)
        .values({ branchId: p.branchId, code: 'SHIFT_OPENING_GAP', refId: s!.id, message: `${u?.name ?? 'Thu ngân'} mở ca đầu tiên với ${opening.toFixed(0)}đ tiền lẻ ban đầu (chưa có ca trước để so): kiểm tiền thật trong két.` })
        .onConflictDoNothing();
      await audit(tx, { actor: u?.name ?? p.userId, action: 'open_first', entity: 'cash_shifts', entityId: s!.id, after: { opening: opening.toFixed(0) } });
    }
    return s!;
  });
}

async function lastCounted(tx: Tx, branchId: string, userId: string) {
  // W15: két chung (TILL_MODE 'shared'): so với lần kết ca gần nhất của bất kỳ ai ở chi nhánh — người sau không rút được tiền người trước để lại.
  // Két riêng: so với ca trước của CHÍNH người đó.
  const [r] = await tx
    .select({ counted: cashShifts.countedCash })
    .from(cashShifts)
    .where(and(eq(cashShifts.branchId, branchId), TILL_MODE === 'shared' ? undefined : eq(cashShifts.userId, userId), sql`${cashShifts.countedCash} is not null`))
    .orderBy(desc(cashShifts.closedAt))
    .limit(1);
  // W40: tiền cuối ca nộp kế toán, không để lại két → ca sau mở với 0đ là đúng; mở khác 0 phải ghi lý do, quản lý duyệt.
  // Ca đầu tiên của một người ở chi nhánh (chưa có ca nào kết): đặt tiền lẻ ban đầu, không so (một lần khi bắt đầu dùng).
  if (SHIFT_START_ZERO) return r?.counted != null ? { counted: new Decimal(0) } : null;
  return r?.counted != null ? { counted: new Decimal(r.counted) } : null;
}

/** Ca đang mở của mình kèm số tiền mặt phải có trong két lúc này (W15: thu ngân biết két còn bao nhiêu trước khi chi / nộp). */
/**
 * W20: ĐẾM MÙ — thu ngân không thấy số tiền "phải có" trước khi kết ca (thấy thì gõ đúng số đó để giấu lệch).
 * Chỉ người xem được sổ quỹ (money.view) thấy số này. Thu ngân thấy số theo sổ SAU khi kết ca.
 */
export async function myOpenShift(q: Q, branchId: string, userId: string, canSeeExpected = false) {
  const s = await openShiftOf(q, branchId, userId);
  if (!s) return null;
  return { ...s, expectedCash: canSeeExpected ? expectedCash(new Decimal(s.openingCash), await shiftRows(q, s.id)).toFixed(0) : null };
}

/** Tiền mặt còn trong két ca đang mở của người lập phiếu (W13): chi / trả tiền mặt không quá số này. */
async function assertTillHas(tx: Tx, branchId: string, userId: string, amt: Decimal, what: string) {
  const shift = await openShiftOf(tx, branchId, userId, true);
  if (!shift) throw new DomainError('SHIFT_NOT_OPEN', 'Chưa mở ca thu ngân.');
  const inTill = expectedCash(new Decimal(shift.openingCash), await shiftRows(tx, shift.id));
  // W22: không nói số tiền đang có trong két (đếm mù: thu ngân không được biết số theo sổ trước khi kết ca).
  if (amt.gt(inTill)) throw new DomainError('CASH_NOT_ENOUGH', `Két của ca không đủ tiền mặt để ${what} ${amt.toFixed(0)}đ. Kiểm lại số tiền, hoặc nhờ quản lý.`);
}

export interface PaymentIn {
  direction: 'in' | 'out';
  method: 'cash' | 'bank';
  amount: Decimal;
  source: string;
  refId?: string | null;
  customerId?: string | null;
  /** W32: tên người nộp / nhận ghi tay. */
  partyName?: string | null;
  note?: string | null;
  /** Mã giao dịch ngân hàng. */
  bankRef?: string | null;
  /** W26: tài khoản ngân hàng nhận / chi. Trống = tài khoản mặc định (nếu có). */
  bankAccountId?: string | null;
}

/** Mã giao dịch đã chuẩn hóa trong SQL (W15): bỏ dấu cách / gạch / chấm như `refKey` — "FT26-123456" trùng "FT26123456". */
const refKeySql = sql`regexp_replace(upper(coalesce(${payments.bankRef}, '')), '[^0-9A-Z]', '', 'g')`;

/** Ghi các dòng thu/chi vào ca đang mở của người làm (bắt buộc có ca). Gọi trong cùng giao dịch với chứng từ. */
/**
 * Một mã giao dịch ngân hàng chỉ dùng cho một khoản thu (W10b): chặn lấy mã chuyển khoản của khách này ghi cho phiếu khác
 * (thu tiền mặt rồi bỏ túi). Phiếu đã hủy / đã sửa hình thức (có dòng chi đảo cùng mã) thì mã dùng lại được.
 */
export async function assertBankRefFree(tx: Tx, branchId: string, ref: string, split?: { customerId: string | null | undefined; now: Date }) {
  const key = refKey(ref);
  // W12: một tài khoản ngân hàng dùng chung cả công ty → mã giao dịch kiểm trên mọi chi nhánh.
  const [b] = await tx.select({ companyId: branches.companyId }).from(branches).where(eq(branches.id, branchId));
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'bankref:' + (b?.companyId ?? branchId) + ':' + key}))`);
  // W15: so mã đã chuẩn hóa (thêm gạch / dấu cách không lách được) và chặn mã trùng số phiếu nộp tiền ngân hàng còn hiệu lực.
  await assertNotDepositRef(tx, b?.companyId ?? null, key, ref);
  const sameRef = and(
    sql`${payments.branchId} in (select id from branches where company_id = ${b?.companyId ?? null})`,
    eq(payments.method, 'bank'),
    sql`${refKeySql} = ${key}`,
    sql`${payments.source} <> 'deposit_bank'`,
  );
  // W11b: mỗi dòng thu / chi chuyển khoản tính +1; chỉ dòng ĐẢO của chính phiếu đó (hủy phiếu, sửa hình thức) tính −1.
  // Phiếu trả hàng, trả cọc, chi phí là giao dịch mới: gõ lại mã cũ không "mở khóa" mã đó.
  const [r] = await tx
    .select({
      s: sql<string>`coalesce(sum(case when ${payments.source} = 'cancel' or (${payments.source} = 'method_fix' and ${payments.direction} <> (select o.direction from payments o where o.id = ${payments.refId})) then -1 else 1 end), 0)`,
      reconciled: sql<number>`count(*) filter (where ${payments.reconciledAt} is not null)::int`,
    })
    .from(payments)
    .where(sameRef);
  if (Number(r!.s) <= 0 && r!.reconciled === 0) return;
  // W11b: khách chuyển MỘT lần trả cho nhiều phiếu thu của CHÍNH khách đó trong 24 giờ → cho ghi cùng mã.
  // W12: chỉ khi mã đó chưa khớp sao kê (đã khớp = lần chuyển đã dùng hết, ghi thêm là thu tiền mặt rồi gõ mã cũ).
  if (split?.customerId && r!.reconciled === 0) {
    const [o] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(payments)
      .where(
        and(
          sameRef,
          sql`${payments.source} not in ('cancel', 'method_fix')`,
          // W16: dòng của phiếu đã hủy / đã sửa hình thức không còn giữ mã (trước đây chặn nhầm khách khác dùng lại mã).
          sql`not exists (select 1 from documents d where d.id = ${payments.docId} and d.status = 'cancelled')`,
          sql`not exists (select 1 from payments f where f.source = 'method_fix' and f.ref_id = ${payments.id})`,
          sql`(${payments.direction} <> 'in' or ${payments.branchId} <> ${branchId} or ${payments.customerId} is distinct from ${split.customerId} or ${payments.createdAt} < now() - interval '24 hours')`,
          // W18: so theo đồng hồ CSDL — cùng đồng hồ ghi created_at của dòng thu (không lệch giờ máy chủ ứng dụng).
        ),
      );
    if (o!.n === 0) {
      // W16: một mã cho nhiều phiếu của cùng khách là chỗ dễ lách (thu tiền mặt, gõ lại mã cũ) → báo kế toán đối chiếu sao kê ngay.
      await tx
        .insert(alerts)
        .values({ branchId, code: 'BANK_REF_SPLIT', refId: key, message: `Mã chuyển khoản ${ref.trim()} được ghi cho nhiều phiếu của cùng một khách. Đối chiếu sao kê: tổng các phiếu phải đúng số tiền khách chuyển.` })
        .onConflictDoNothing();
      return;
    }
  }
  throw new DomainError(
    'BANK_REF_USED',
    r!.reconciled > 0
      ? `Mã giao dịch ${ref.trim()} đã khớp sao kê cho một khoản khác, không ghi thêm được. Kiểm lại mã trên điện thoại khách hoặc tin nhắn ngân hàng.`
      : `Mã giao dịch ${ref.trim()} đã ghi cho một khoản thu / chi khác. Mỗi lần chuyển khoản có một mã riêng; kiểm lại mã trên điện thoại khách hoặc tin nhắn ngân hàng.`,
  );
}

/** Số phiếu nộp tiền ngân hàng còn hiệu lực (phiếu chưa hủy) có mã này. */
async function assertNotDepositRef(tx: Tx, companyId: string | null, key: string, ref: string) {
  const [r] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(payments)
    .innerJoin(documents, eq(documents.id, payments.docId))
    .where(and(sql`${payments.branchId} in (select id from branches where company_id = ${companyId})`, eq(payments.source, 'deposit_bank'), sql`${refKeySql} = ${key}`, eq(documents.status, 'posted')));
  if (r!.n > 0) throw new DomainError('BANK_REF_USED', `Mã ${ref.trim()} đã ghi cho một lần nộp tiền mặt vào ngân hàng. Mỗi giao dịch ngân hàng có một mã riêng.`);
}

/** Số phiếu nộp tiền mặt vào ngân hàng chỉ dùng một lần (W12), trừ phiếu đã hủy; W15: không trùng mã chuyển khoản đang dùng. */
async function assertDepositRefFree(tx: Tx, branchId: string, ref: string) {
  const key = refKey(ref);
  const [b] = await tx.select({ companyId: branches.companyId }).from(branches).where(eq(branches.id, branchId));
  // Cùng khóa với mã chuyển khoản: nộp tiền và thu chuyển khoản cùng mã gửi cùng lúc không lọt cả hai.
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'bankref:' + (b?.companyId ?? branchId) + ':' + key}))`);
  await assertNotDepositRef(tx, b?.companyId ?? null, key, ref);
  const [t] = await tx
    .select({ s: sql<string>`coalesce(sum(case when ${payments.source} = 'cancel' or (${payments.source} = 'method_fix' and ${payments.direction} <> (select o.direction from payments o where o.id = ${payments.refId})) then -1 else 1 end), 0)` })
    .from(payments)
    .where(and(sql`${payments.branchId} in (select id from branches where company_id = ${b?.companyId ?? null})`, eq(payments.method, 'bank'), sql`${refKeySql} = ${key}`));
  if (Number(t!.s) > 0) throw new DomainError('BANK_REF_USED', `Mã ${ref.trim()} đã ghi cho một khoản chuyển khoản. Ghi đúng số trên phiếu nộp tiền của ngân hàng.`);
}

/** Mã giao dịch đủ dài để đối chiếu sao kê không khớp nhầm (W12): ít nhất 6 chữ / số, có ít nhất một chữ số. */
export const refKey = (s: string) => s.toUpperCase().replace(/[^0-9A-Z]/g, '');
export const refUsable = (s: string | null | undefined) => !!s && refKey(s).length >= 6 && /\d/.test(s);

const bankRefOf = (s: string | undefined) => s?.trim() || null;

/** Dòng tiền là phần đảo của một phiếu cũ (hủy, sửa hình thức): mang lại mã giao dịch cũ, không kiểm trùng. */
const isReversal = (r: PaymentIn) => r.source === 'cancel' || r.source === 'method_fix';

export async function recordPayments(tx: Tx, p: { branchId: string; userId: string; docId: string; rows: PaymentIn[] }) {
  const rows = p.rows.filter((r) => !r.amount.isZero());
  if (!rows.length) return null;
  for (const r of rows) if (r.direction === 'in' && r.method === 'bank' && !r.bankRef?.trim()) throw new DomainError('BANK_REF_REQUIRED', 'Chuyển khoản phải ghi mã giao dịch ngân hàng (để đối chiếu sao kê).');
  for (const r of rows)
    if (r.method === 'bank' && r.bankRef?.trim() && !isReversal(r) && !refUsable(r.bankRef))
      throw new DomainError('BANK_REF_TOO_SHORT', `Mã giao dịch "${r.bankRef.trim()}" quá ngắn: ghi đủ mã trên tin nhắn ngân hàng (ít nhất 6 chữ / số, có chữ số).`);
  for (const r of rows) if (r.method === 'bank' && r.bankRef?.trim() && !isReversal(r) && r.source !== 'deposit_bank') await assertBankRefFree(tx, p.branchId, r.bankRef, r.direction === 'in' ? { customerId: r.customerId, now: new Date() } : undefined);
  const shift = await openShiftOf(tx, p.branchId, p.userId, true);
  if (!shift) throw new DomainError('SHIFT_NOT_OPEN', 'Chưa mở ca thu ngân. Mở ca rồi thu tiền.');
  // W22: trả tiền mặt cho khách (hủy đơn, trả hàng, hoàn cọc xe) không quá tiền mặt đang có trong két của ca.
  const cashOut = rows.filter((r) => r.direction === 'out' && r.method === 'cash' && r.source !== 'method_fix').reduce((s, r) => s.plus(r.amount), new Decimal(0));
  if (cashOut.gt(0)) {
    const cashIn = rows.filter((r) => r.direction === 'in' && r.method === 'cash').reduce((s, r) => s.plus(r.amount), new Decimal(0));
    const inTill = expectedCash(new Decimal(shift.openingCash), await shiftRows(tx, shift.id)).plus(cashIn);
    if (cashOut.gt(inTill)) throw new DomainError('CASH_NOT_ENOUGH', `Két của ca không đủ tiền mặt để trả khách ${cashOut.toFixed(0)}đ. Trả bằng chuyển khoản, hoặc nhờ người có ca đủ tiền làm.`);
  }
  // W26: chuyển khoản ghi vào tài khoản ngân hàng được chọn (phải của công ty, đang dùng, đúng chi nhánh); không chọn thì tài khoản mặc định.
  const usable = rows.some((r) => r.method === 'bank' || r.source === 'deposit_bank') ? await usableBankAccounts(tx, p.branchId) : [];
  const accounts = new Map(usable.map((a) => [a.id, a.id]));
  const defaultAccount = usable.find((a) => a.isDefault)?.id ?? (usable.length === 1 ? usable[0]!.id : null);
  // QA 14/12 vòng 2 (lỗi 10): tiền trả lại / dòng đảo (hủy phiếu, trả hàng, hủy đơn xe) đi ra đúng tài khoản đã nhận, kể cả tài khoản
  // nay đã ngừng dùng (máy chủ tự lấy, không phải người dùng chọn). Trước: báo "tài khoản không dùng được" → không hủy / trả hàng được.
  const REVERSAL = new Set(['cancel', 'refund', 'vehicle_refund']);
  const own = rows.some((r) => r.bankAccountId && REVERSAL.has(r.source) && !accounts.has(r.bankAccountId))
    ? new Set((await tx.select({ id: bankAccounts.id }).from(bankAccounts).where(eq(bankAccounts.companyId, await companyOfBranch(tx, p.branchId)))).map((a) => a.id))
    : new Set<string>();
  for (const r of rows) if (r.bankAccountId && REVERSAL.has(r.source) && own.has(r.bankAccountId)) accounts.set(r.bankAccountId, r.bankAccountId);
  for (const r of rows)
    if ((r.method === 'bank' || r.source === 'deposit_bank') && r.bankAccountId && !accounts.has(r.bankAccountId)) throw new DomainError('BANK_ACCOUNT_INVALID', 'Tài khoản ngân hàng không dùng được ở chi nhánh này.');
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
      partyName: r.partyName?.trim() || null,
      docId: p.docId,
      note: r.note ?? null,
      bankRef: r.bankRef?.trim() || null,
      // W40 (Gemini vòng 6): phiếu nộp tiền mặt vào ngân hàng cũng gắn tài khoản nhận (số dư từng tài khoản đủ).
      bankAccountId: r.method === 'bank' || r.source === 'deposit_bank' ? (accounts.get(r.bankAccountId ?? '') ?? defaultAccount) : null,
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
  // W40: ca kết từ hôm trước (giờ VN) còn tiền mặt mà kế toán chưa duyệt nộp → cảnh báo, mỗi ca một dòng, tự đóng khi nộp.
  const [y, m, d] = vnDay(now).split('-').map(Number) as [number, number, number];
  const late = (await unhandedShifts(tx, branchId)).filter((s) => s.closedAt! < vnToUtc(y, m, d));
  await syncAlerts(tx, {
    branchId,
    codes: SHIFT_ALERTS,
    current: [
      ...pending.map((s) => ({ code: 'SHIFT_CASH_DIFF', refId: s.id, message: `Ca của ${s.name} lệch tiền mặt ${new Decimal(s.diff!).toFixed(0)}đ, chờ quản lý duyệt.` })),
      ...late.map((s) => ({ code: 'SHIFT_CASH_NOT_HANDED', refId: s.id, message: `Ca ngày ${formatDate(s.closedAt!)} của ${s.cashier} còn ${new Decimal(s.countedCash!).toFixed(0)}đ tiền mặt chưa nộp kế toán.` })),
    ],
    now,
    resolvedBy: 'tự động (đã duyệt kết ca / đã nộp kế toán)',
  });
}

/** W40: ca đã kết còn tiền mặt chưa nộp kế toán (cả ca đang chờ duyệt lệch — duyệt xong mới nộp được). */
async function unhandedShifts(q: Q, branchId: string) {
  const rows = await q
    .select({ id: cashShifts.id, status: cashShifts.status, closedAt: cashShifts.closedAt, countedCash: cashShifts.countedCash, userId: cashShifts.userId, cashier: users.fullName })
    .from(cashShifts)
    .innerJoin(users, eq(users.id, cashShifts.userId))
    .where(and(eq(cashShifts.branchId, branchId), sql`${cashShifts.status} <> 'open'`, isNull(cashShifts.handedAt), sql`${cashShifts.countedCash} > 0`))
    .orderBy(asc(cashShifts.closedAt));
  return rows;
}

/** W40: danh sách ca chờ nộp kế toán + cách nộp của chi nhánh (màn Thu ngân, kế toán). */
export async function listHandovers(q: Q, branchId: string) {
  const [b] = await q.select({ method: branches.cashHandoverMethod }).from(branches).where(eq(branches.id, branchId));
  const rows = await unhandedShifts(q, branchId);
  return {
    method: (b?.method ?? 'cash') as 'cash' | 'bank',
    shifts: rows.map((r) => ({ id: r.id, cashier: r.cashier, closedAt: r.closedAt, amount: new Decimal(r.countedCash!).toFixed(0), waitingDiff: r.status === 'pending_approval' })),
  };
}

/** W40: chủ / quản lý đặt cách nộp tiền ca của chi nhánh. */
export async function setHandoverMethod(db: Db, p: { branchId: string; method: 'cash' | 'bank'; actor: string }) {
  return db.transaction(async (tx) => {
    const [b] = await tx.update(branches).set({ cashHandoverMethod: p.method }).where(eq(branches.id, p.branchId)).returning({ method: branches.cashHandoverMethod });
    await audit(tx, { actor: p.actor, action: 'handover_method', entity: 'branches', entityId: p.branchId, after: { method: p.method } });
    return { method: b!.method };
  });
}

/**
 * W40: kế toán duyệt NỘP tiền mặt của một ca đã kết. Nộp quỹ tiền mặt: tiền vẫn là tiền mặt của chi nhánh, chỉ ghi ai nhận lúc nào.
 * Nộp ngân hàng: chứng từ PC (tiền mặt → ngân hàng) + mã phiếu nộp để đối chiếu sao kê. Không tự duyệt nộp tiền ca của mình.
 */
export async function handoverShift(db: Db, engine: PostingEngine, p: { key: string; branchId: string; shiftId: string; userId: string; actor: string; bankRef?: string; note?: string; now: Date }) {
  const r = await handoverShifts(db, engine, { ...p, shiftIds: [p.shiftId] });
  return { ...r.shifts[0]!, duplicate: r.duplicate };
}

/**
 * W40 (Gemini vòng 6): kế toán gom tiền nhiều ca nộp MỘT lần (một giấy nộp ngân hàng, một mã) → một chứng từ PC tổng tiền.
 * Dòng nộp ngân hàng gắn tài khoản mặc định của chi nhánh để số dư từng tài khoản đủ tiền nộp.
 */
export async function handoverShifts(db: Db, engine: PostingEngine, p: { key: string; branchId: string; shiftIds: string[]; userId: string; actor: string; bankRef?: string; note?: string; now: Date }) {
  return db.transaction(async (tx) => {
    const ids = [...new Set(p.shiftIds)].sort();
    if (!ids.length) throw new DomainError('VALIDATION_FAILED', 'Chọn ít nhất một ca.');
    const ss = await tx.select().from(cashShifts).where(inArray(cashShifts.id, ids)).orderBy(asc(cashShifts.id)).for('update');
    if (ss.length !== ids.length || ss.some((s) => s.branchId !== p.branchId)) throw new DomainError('SHIFT_NOT_FOUND', 'Không tìm thấy ca.', 404);
    const handed = ss.filter((s) => s.handedAt);
    if (handed.length) {
      if (handed.length === ss.length && handed.every((s) => s.handedBy === p.userId)) {
        // QA 14/12 vòng 5 (lỗi 3): bấm lại mà đã sửa mã phiếu nộp ngân hàng → báo, không giữ im mã cũ (sao kê không khớp được).
        const ref = p.bankRef?.trim() || null;
        if (ref && handed.some((s) => s.handoverBankRef && s.handoverBankRef !== ref))
          throw new DomainError('IDEMPOTENCY_CONFLICT', `Tiền ca này đã nộp với mã ${handed[0]!.handoverBankRef}. Mã sai thì hủy phiếu nộp rồi nộp lại.`, 409);
        return { shifts: ss, duplicate: true, docId: ss[0]!.handoverDocId };
      }
      throw new DomainError('SHIFT_ALREADY_HANDED', 'Tiền ca này đã nộp kế toán rồi.', 409);
    }
    for (const s of ss) {
      if (s.status === 'open') throw new DomainError('SHIFT_NOT_CLOSED', 'Ca chưa kết: thu ngân kết ca (đếm tiền) trước.');
      if (s.status === 'pending_approval') throw new DomainError('SHIFT_NOT_PENDING', 'Ca đang lệch tiền chờ quản lý duyệt: duyệt kết ca trước rồi mới nộp.');
      if (s.userId === p.userId) throw new DomainError('HANDOVER_SELF', 'Không tự duyệt nộp tiền ca của mình. Nhờ kế toán hoặc người khác nhận.', 403);
      if (new Decimal(s.countedCash ?? 0).lte(0)) throw new DomainError('HANDOVER_NOTHING', 'Ca này không có tiền mặt để nộp.');
    }
    const amt = ss.reduce((a, s) => a.plus(s.countedCash!), new Decimal(0));
    const [b] = await tx.select({ method: branches.cashHandoverMethod }).from(branches).where(eq(branches.id, p.branchId));
    const method = (b?.method ?? 'cash') as 'cash' | 'bank';
    let docId: string | null = null;
    let bankRef: string | null = null;
    if (method === 'bank') {
      bankRef = p.bankRef?.trim() || null;
      if (!refUsable(bankRef)) throw new DomainError('BANK_REF_REQUIRED', 'Chi nhánh nộp tiền ca vào ngân hàng: ghi mã giao dịch / số phiếu nộp tiền (ít nhất 6 chữ / số).');
      await assertDepositRefFree(tx, p.branchId, bankRef!);
      const days = [...new Set(ss.map((s) => formatDate(s.closedAt!)))].join(', ');
      const memo = `Nộp tiền ${ss.length} ca (${days}) vào ngân hàng (${bankRef})`;
      const r = await engine.post(
        { id: p.key, docType: 'PC', branchId: p.branchId, createdBy: p.userId, stock: [], money: [{ account: 'bank', amount: amt, memo }, { account: 'cash', amount: amt.neg(), memo }], payload: { shiftIds: ids, handover: true } },
        tx,
      );
      docId = r.doc.id;
      const usable = await usableBankAccounts(tx, p.branchId);
      const account = usable.find((a) => a.isDefault)?.id ?? (usable.length === 1 ? usable[0]!.id : null);
      // Dòng tiền không thuộc ca nào (ca đã kết): để đối chiếu sao kê và sổ quỹ như phiếu nộp tiền ngân hàng.
      await tx.insert(payments).values({ branchId: p.branchId, shiftId: null, direction: 'out', method: 'cash', amount: amt.toFixed(0), source: 'deposit_bank', docId, note: p.note ?? memo, bankRef, bankAccountId: account, createdBy: p.userId });
    }
    const rows = await tx
      .update(cashShifts)
      .set({ handedAt: p.now, handedBy: p.userId, handoverMethod: method, handoverDocId: docId, handoverBankRef: bankRef })
      .where(inArray(cashShifts.id, ids))
      .returning();
    for (const s of ss) await audit(tx, { actor: p.actor, action: 'handover', entity: 'cash_shifts', entityId: s.id, after: { amount: new Decimal(s.countedCash!).toFixed(0), total: amt.toFixed(0), shifts: ids.length, method, bankRef, note: p.note ?? null } });
    await syncShiftAlerts(tx, p.branchId, p.now);
    return { shifts: rows, duplicate: false, docId };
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
    const s = await openShiftOf(tx, p.branchId, p.userId, true);
    if (!s) {
      // W14: mất mạng sau khi kết ca, bấm lại → trả lại ca vừa kết (cùng số đếm) thay vì báo lỗi.
      // W17: không giới hạn 10 phút: ca gần nhất của người này (chưa mở ca mới), kết trong 12 giờ, cùng số đếm = bấm lại. Không ghi gì thêm.
      const [last] = await tx
        .select()
        .from(cashShifts)
        .where(and(eq(cashShifts.branchId, p.branchId), eq(cashShifts.userId, p.userId)))
        .orderBy(desc(cashShifts.openedAt))
        .limit(1);
      if (last && last.closedAt && last.closedAt.getTime() >= p.now.getTime() - 12 * 3_600_000 && last.countedCash != null && new Decimal(last.countedCash).eq(money(p.counted))) return { ...last, duplicate: true };
      if (last?.closedAt && last.closedAt.getTime() >= p.now.getTime() - 12 * 3_600_000)
        throw new DomainError('SHIFT_NOT_OPEN', `Ca của bạn đã kết lúc ${last.closedAt.toLocaleTimeString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit' })} với số đếm ${new Decimal(last.countedCash ?? 0).toFixed(0)}đ. Không có ca đang mở.`);
      throw new DomainError('SHIFT_NOT_OPEN', 'Không có ca đang mở.');
    }
    const expected = expectedCash(new Decimal(s.openingCash), await shiftRows(tx, s.id));
    const counted = money(p.counted);
    const diff = counted.minus(expected);
    // Thiếu nhỏ mỗi ca cộng dồn theo người trong tháng: quá ngưỡng tháng thì ca này cũng phải duyệt.
    const monthShort = diff.isNeg() ? (await shortageThisMonth(tx, p.branchId, p.userId, p.now)).plus(diff.neg()) : new Decimal(0);
    const needApproval = diff.abs().gt(CASH_THRESHOLDS.shiftDiff) || monthShort.gt(CASH_THRESHOLDS.shiftShortMonth);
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

/** Tổng tiền thiếu kết ca (đã ghi) của một người trong tháng (giờ VN). */
async function shortageThisMonth(q: Q, branchId: string, userId: string, now: Date) {
  const [y, m] = vnDay(now).split('-').map(Number) as [number, number];
  const [r] = await q
    .select({ s: sql<string>`coalesce(sum(-${cashShifts.diff}) filter (where ${cashShifts.diff} < 0), 0)` })
    .from(cashShifts)
    // W13: tính theo lúc KẾT ca (ca mở cuối tháng, kết đầu tháng sau vẫn cộng vào tháng kết).
    .where(and(eq(cashShifts.branchId, branchId), eq(cashShifts.userId, userId), gte(cashShifts.closedAt, vnToUtc(y, m, 1)), sql`${cashShifts.status} <> 'open'`));
  return new Decimal(r!.s);
}

export async function approveShift(db: Db, engine: PostingEngine, p: { branchId: string; shiftId: string; userId: string; note?: string; actor: string; now: Date }) {
  return db.transaction(async (tx) => {
    const [s] = await tx.select().from(cashShifts).where(eq(cashShifts.id, p.shiftId)).for('update');
    if (!s || s.branchId !== p.branchId) throw new DomainError('SHIFT_NOT_FOUND', 'Không tìm thấy ca.', 404);
    // W17: chính người này đã duyệt (bấm lại sau mất mạng) → trả lại kết quả, không báo lỗi, không ghi thêm.
    if (s.status === 'closed' && s.approvedBy === p.userId) return { ...s, duplicate: true };
    if (s.status !== 'pending_approval') throw new DomainError('SHIFT_NOT_PENDING', 'Ca không chờ duyệt.');
    if (s.userId === p.userId) throw new DomainError('SHIFT_SELF_APPROVE', 'Không tự duyệt ca của mình.', 403);
    await assertApproveDomain(tx, { userId: p.userId, branchId: p.branchId, kind: 'shift_cash_diff' });
    await assertApproveLevel(tx, { userId: p.userId, branchId: p.branchId, kind: 'shift_cash_diff', amount: new Decimal(s.diff ?? 0) });
    const diffDocId = await postShiftDiff(tx, engine, s, new Decimal(s.diff!), p.userId);
    const [r] = await tx.update(cashShifts).set({ status: 'closed', approvedBy: p.userId, diffDocId, note: [s.note, p.note].filter(Boolean).join(' · ') || null }).where(eq(cashShifts.id, s.id)).returning();
    await audit(tx, { actor: p.actor, action: 'approve', entity: 'cash_shifts', entityId: s.id, after: { diff: s.diff } });
    await syncShiftAlerts(tx, p.branchId, p.now);
    return r!;
  });
}

/**
 * W14: ca kết lệch chờ duyệt mà thu ngân đếm / gõ nhầm → quản lý "Cho đếm lại": ca mở lại, thu ngân đếm và kết lại.
 * Không ghi gì vào sổ (lệch chỉ ghi khi duyệt). Thu ngân đã mở ca mới thì không mở lại được.
 */
export async function reopenShift(db: Db, p: { branchId: string; shiftId: string; userId: string; reason: string; actor: string; now: Date }) {
  return db.transaction(async (tx) => {
    const [s] = await tx.select().from(cashShifts).where(eq(cashShifts.id, p.shiftId)).for('update');
    if (!s || s.branchId !== p.branchId) throw new DomainError('SHIFT_NOT_FOUND', 'Không tìm thấy ca.', 404);
    if (s.status !== 'pending_approval') throw new DomainError('SHIFT_NOT_PENDING', 'Ca không chờ duyệt.');
    if (s.userId === p.userId) throw new DomainError('SHIFT_SELF_APPROVE', 'Không tự cho đếm lại ca của mình.', 403);
    await assertApproveDomain(tx, { userId: p.userId, branchId: p.branchId, kind: 'shift_cash_diff' });
    // W15: cho đếm lại cũng theo mức duyệt như duyệt lệch (lệch quá 2 triệu: chủ đại lý).
    await assertApproveLevel(tx, { userId: p.userId, branchId: p.branchId, kind: 'shift_cash_diff', amount: new Decimal(s.diff ?? 0) });
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'shift-open:' + s.branchId + ':' + s.userId}))`);
    if (await openShiftOf(tx, s.branchId, s.userId)) throw new DomainError('SHIFT_ALREADY_OPEN', 'Thu ngân đã mở ca mới: duyệt ca này hoặc để thu ngân kết ca mới rồi tính.');
    const [r] = await tx
      .update(cashShifts)
      .set({ status: 'open', closedAt: null, expectedCash: null, countedCash: null, diff: null, note: null })
      .where(eq(cashShifts.id, s.id))
      .returning();
    await audit(tx, { actor: p.actor, action: 'reopen', entity: 'cash_shifts', entityId: s.id, before: { counted: s.countedCash, diff: s.diff }, after: { reason: p.reason } });
    await syncShiftAlerts(tx, p.branchId, p.now);
    // W15: lần kết lệch đầu không mất dấu: cảnh báo đỏ riêng, chỉ người đóng tay (ghi lý do) mới hết, lên báo sáng.
    const [u] = await tx.select({ name: users.fullName }).from(users).where(eq(users.id, s.userId));
    await tx
      .insert(alerts)
      .values({ branchId: p.branchId, code: 'SHIFT_REOPENED', refId: s.id, message: `Ca của ${u?.name ?? 'thu ngân'} kết lệch ${new Decimal(s.diff ?? 0).toFixed(0)}đ (đếm ${new Decimal(s.countedCash ?? 0).toFixed(0)}đ), ${p.actor} cho đếm lại: ${p.reason}` })
      .onConflictDoNothing();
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
    // W12: ca chạm vào ngày (mở trước, kết trong ngày hoặc vẫn mở), không chỉ ca mở trong ngày.
    .where(and(eq(cashShifts.branchId, branchId), lt(cashShifts.openedAt, to), sql`(${cashShifts.closedAt} is null or ${cashShifts.closedAt} >= ${from})`))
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
 * Thu nợ khách (PT), chi phí (PC), nộp tiền mặt vào ngân hàng (PC), trả lại tiền cọc/trả trước cho khách (HX). Tiền vào/ra ca người làm.
 * Chống rút két (kiểm toán W9): chi phí quá hạn mức ngày, nộp ngân hàng, trả cọc đều cần quản lý duyệt (Xin duyệt);
 * chuyển khoản và nộp ngân hàng phải có mã giao dịch để đối chiếu sao kê; nộp ngân hàng không quá tiền mặt đang có trong két.
 */
export async function postVoucher(
  db: Db,
  engine: PostingEngine,
  p: {
    id: string;
    branchId: string;
    userId: string;
    actor: string;
    canApprove?: boolean;
    approvalId?: string;
    now?: Date;
    kind: 'debt' | 'expense' | 'deposit_bank' | 'deposit_refund' | 'supplier_pay' | 'other_in';
    method: 'cash' | 'bank';
    amount: string;
    customerId?: string;
    /** W39: loại thu / chi trong danh mục; NCC khi chi trả NCC. */
    categoryId?: string;
    supplierId?: string;
    /** W32: người nộp / người nhận (ghi tay, hoặc người nộp thay khách). */
    partyName?: string;
    note?: string;
    bankRef?: string;
    /** W40 (Gemini vòng 14): tài khoản ngân hàng nhận / chi (trống = tài khoản mặc định của chi nhánh). */
    bankAccountId?: string;
  },
) {
  return db.transaction(async (tx) => {
    const old = await tx.query.documents.findFirst({ where: eq(documents.id, p.id) });
    // W43 (Gemini G5): khóa gửi trùng chỉ trả kết quả cũ khi đúng là phiếu thu / chi của chi nhánh này.
    if (old && (old.branchId !== p.branchId || !['PT', 'PC', 'HX'].includes(old.docType))) throw new DomainError('IDEMPOTENCY_CONFLICT', 'Khóa gửi trùng đã dùng cho chứng từ khác', 409);
    if (old) {
      // QA 14/12 vòng 2 (lỗi 5): rớt mạng sau khi máy chủ đã ghi, người lập sửa số tiền / hình thức / khách rồi bấm lại cùng khóa:
      // trước trả "Đã ghi phiếu" như thể ghi theo nội dung mới (két, nợ khách lệch với điều người lập thấy). Khác nội dung → báo.
      const rows = await tx.select({ method: payments.method, amount: payments.amount, customerId: payments.customerId, bankRef: payments.bankRef, bankAccountId: payments.bankAccountId }).from(payments).where(and(eq(payments.docId, old.id), sql`${payments.source} <> 'cancel'`));
      const total = rows.reduce((a, r) => a.plus(r.amount), new Decimal(0));
      const oldKind = (old.payload as { kind?: string } | null)?.kind;
      const wantMethod = p.kind === 'deposit_bank' ? 'cash' : p.method;
      const sameCustomer = p.kind === 'deposit_bank' || p.kind === 'supplier_pay' || rows.every((r) => (r.customerId ?? null) === (p.customerId ?? null));
      if ((oldKind && oldKind !== p.kind) || (rows.length > 0 && (!total.eq(money(p.amount)) || rows.some((r) => r.method !== wantMethod) || !sameCustomer)))
        throw new DomainError('IDEMPOTENCY_CONFLICT', `Lần bấm trước đã ghi phiếu ${old.docNo} với số tiền / hình thức / khách khác. Tải lại trang, xem phiếu ${old.docNo} ở Sổ quỹ: sai thì hủy phiếu rồi lập lại.`, 409);
      // QA 14/12 vòng 6 (lỗi 7): chi trả NCC đổi nhà cung cấp, hay đổi loại thu / chi → báo (trước trả "đã ghi": công nợ trừ nhầm NCC,
      // khoản chi nằm sai loại trên báo cáo lãi lỗ).
      const op = (old.payload ?? {}) as { supplierId?: string | null; categoryId?: string | null };
      if ((p.kind === 'supplier_pay' && (op.supplierId ?? null) !== (p.supplierId ?? null)) || (p.categoryId && op.categoryId && op.categoryId !== p.categoryId))
        throw new DomainError('IDEMPOTENCY_CONFLICT', `Lần bấm trước đã ghi phiếu ${old.docNo} cho nhà cung cấp / loại thu chi khác. Tải lại trang, xem phiếu ${old.docNo} ở Sổ quỹ: sai thì hủy phiếu rồi lập lại.`, 409);
      // QA 14/12 vòng 6 (lỗi 3): phiếu chuyển khoản mà đã sửa mã giao dịch / tài khoản nhận → báo (trước trả "đã ghi": sổ giữ mã, tài khoản cũ,
      // đối chiếu sao kê không khớp, mã đúng lại bị coi là "chưa dùng").
      const ref = p.bankRef?.trim() || null;
      if (rows.some((r) => (r.bankRef && ref && refKey(r.bankRef) !== refKey(ref)) || (r.bankAccountId && p.bankAccountId && r.bankAccountId !== p.bankAccountId)))
        throw new DomainError('IDEMPOTENCY_CONFLICT', `Lần bấm trước đã ghi phiếu ${old.docNo} với mã giao dịch / tài khoản ngân hàng khác. Tải lại trang, xem phiếu ${old.docNo} ở Sổ quỹ: sai thì hủy phiếu rồi lập lại.`, 409);
      return { docNo: old.docNo, duplicate: true };
    }
    const now = p.now ?? new Date();
    const amt = money(p.amount);
    if (amt.lte(0)) throw new DomainError('VALIDATION_FAILED', 'Số tiền phải lớn hơn 0.');
    // Một người lập phiếu lần lượt (hạn mức ngày, tiền trong két đọc rồi mới ghi: gửi cùng lúc không lách được).
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'voucher:' + p.branchId + ':' + p.userId}))`);
    const method = p.kind === 'deposit_bank' ? 'cash' : p.method;
    const bankRef = p.bankRef?.trim() || null;
    if ((method === 'bank' || p.kind === 'deposit_bank') && !bankRef)
      throw new DomainError('BANK_REF_REQUIRED', p.kind === 'deposit_bank' ? 'Ghi mã giao dịch / số phiếu nộp tiền của ngân hàng.' : 'Chuyển khoản phải ghi mã giao dịch ngân hàng.');
    if (p.kind === 'deposit_bank') {
      if (!refUsable(bankRef)) throw new DomainError('BANK_REF_TOO_SHORT', 'Số phiếu nộp quá ngắn: ghi đủ số trên phiếu nộp tiền của ngân hàng (ít nhất 6 chữ / số).');
      await assertDepositRefFree(tx, p.branchId, bankRef!);
    }
    // Kiểm tra 13/12 (vòng 7, lỗi 2): trả NCC, trả cọc cũng xét cấp duyệt theo tổng các phiếu cùng loại người này TỰ duyệt trong ngày
    // cộng phiếu này (như phiếu chi): chia 30 triệu thành hai phiếu 15 triệu không né được ngưỡng chủ đại lý.
    const approve = async (kind: 'expense' | 'deposit_bank' | 'deposit_refund' | 'supplier_pay', summary: string, code: string, message: string, levelAmount?: Decimal) =>
      requireApproval(tx, {
        branchId: p.branchId, userId: p.userId, canApprove: !!p.canApprove, approvalId: p.approvalId, kind, amount: amt,
        levelAmount: levelAmount ?? (kind === 'supplier_pay' || kind === 'deposit_refund' ? (await selfApprovedToday(tx, { branchId: p.branchId, userId: p.userId, kind, now })).plus(amt) : undefined),
        summary, code, message, now,
      });
    let lines: MoneyLine[];
    let docType: 'PT' | 'PC' | 'HX';
    let pay: PaymentIn[];
    // W39 (KiotViet): loại thu / chi trong danh mục quyết định cờ hạch toán KQKD; không chọn thì lấy loại mặc định của kiểu phiếu.
    const direction = p.kind === 'debt' || p.kind === 'other_in' ? 'in' : 'out';
    const category = await voucherCategory(tx, p.branchId, direction, p.kind, p.categoryId);
    let supplierName: string | null = null;
    if (p.kind === 'supplier_pay') {
      if (!p.supplierId) throw new DomainError('VALIDATION_FAILED', 'Chọn nhà cung cấp nhận tiền.');
      const sup = await getSupplier(tx, await companyOf(tx, p.branchId), p.supplierId);
      supplierName = sup.name;
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'supplier:' + sup.id}))`);
      const owe = await supplierDebt(tx, sup.id);
      if (amt.gt(owe)) throw new DomainError('SUPPLIER_OVERPAID', `Đại lý chỉ còn nợ NCC «${sup.name}» ${owe.toFixed(0)}đ.`);
      // W40 (kiểm toán Gemini vòng 2): trả NCC là tiền rời đại lý (thu ngân tự chi tiền mặt két trả NCC trước đây không ai duyệt).
      // Như phiếu chi: người không có quyền duyệt phải xin quản lý; quá ngưỡng thì chủ đại lý.
      await approve('supplier_pay', `Trả NCC ${sup.name} ${amt.toFixed(0)}đ${p.note?.trim() ? `: ${p.note.trim()}` : ''}`, 'SUPPLIER_PAY_NEEDS_APPROVAL', 'Chi trả nhà cung cấp cần quản lý duyệt.');
      if (method === 'cash') await assertTillHas(tx, p.branchId, p.userId, amt, 'chi');
      docType = 'PC';
      const memo = `Trả nợ NCC ${sup.name}`;
      lines = [
        { account: 'ap_supplier', partner: supplierPartner(sup.id), amount: amt, memo },
        { account: method, amount: amt.neg(), memo },
      ];
      pay = [{ direction: 'out', method, amount: amt, source: 'supplier_pay', note: p.note, bankRef }];
    } else if (p.kind === 'other_in') {
      if (!p.note || p.note.trim().length < 3) throw new DomainError('VALIDATION_FAILED', 'Ghi nội dung thu (thu tiền gì, của ai).');
      if (p.customerId) await getCustomer(tx, p.branchId, p.customerId);
      docType = 'PT';
      lines = [
        { account: method, amount: amt, memo: p.note },
        { account: 'other_income', amount: amt.neg(), memo: p.note },
      ];
      pay = [{ direction: 'in', method, amount: amt, source: 'other_in', customerId: p.customerId ?? null, note: p.note, bankRef }];
    } else if (p.kind === 'debt') {
      if (!p.customerId) throw new DomainError('VALIDATION_FAILED', 'Chọn khách trả nợ.');
      await getCustomer(tx, p.branchId, p.customerId);
      // W15: khóa theo khách (hai người cùng thu nợ một khách, kể cả khác chi nhánh): lần sau thấy nợ đã giảm.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'debt:' + p.customerId}))`);
      const owed = await customerDebt(tx, p.customerId);
      if (amt.gt(owed)) throw new DomainError('DEBT_OVERPAID', `Khách chỉ còn nợ ${owed.toFixed(0)}đ.`);
      docType = 'PT';
      lines = [
        { account: method, amount: amt, memo: 'Thu nợ khách' },
        { account: 'ar_customer', partner: p.customerId, amount: amt.neg(), memo: 'Thu nợ khách' },
      ];
      pay = [{ direction: 'in', method, amount: amt, source: 'debt', customerId: p.customerId, note: p.note, bankRef }];
    } else if (p.kind === 'expense') {
      // Phiếu chi: phải ghi lý do; một người tự chi trong ngày quá ngưỡng thì cần quản lý (chống chi khống cho khớp két).
      if (!p.note || p.note.trim().length < 3) throw new DomainError('EXPENSE_NEEDS_NOTE', 'Ghi lý do chi (chi cho việc gì, ai nhận).');
      const [y, m, d] = vnDay(now).split('-').map(Number) as [number, number, number];
      const [r] = await tx
        .select({ s: sql<string>`coalesce(sum(${payments.amount}), 0)` })
        .from(payments)
        .where(and(eq(payments.branchId, p.branchId), eq(payments.createdBy, p.userId), eq(payments.source, 'expense'), eq(payments.direction, 'out'), gte(payments.createdAt, vnToUtc(y, m, d)),
          // W43 (Gemini H7): phiếu chi đã hủy không tính vào hạn mức ngày (lập nhầm, hủy, lập lại bị chặn oan).
          sql`not exists (select 1 from documents d where d.id = ${payments.docId} and d.status = 'cancelled')`));
      const today = new Decimal(r!.s).plus(amt);
      const [sf] = (
        await tx.execute<{ s: string }>(sql`
          select coalesce(sum(amount), 0)::text s from approval_requests
          where branch_id = ${p.branchId} and requested_by = ${p.userId} and kind = 'expense' and self and status = 'used' and used_at >= ${vnToUtc(y, m, d).toISOString()}::timestamptz`)
      ).rows;
      const selfToday = Decimal.max(0, new Decimal(sf?.s ?? '0'));
      if (today.gt(CASH_THRESHOLDS.expensePerDay))
        await approve(
          'expense',
          // Nội dung phiếu duyệt không ghi tổng ngày (W13): chi nhỏ xen giữa lúc chờ duyệt không làm phiếu duyệt mất hiệu lực.
          `Chi ${amt.toFixed(0)}đ: ${p.note.trim()}`,
          'EXPENSE_NEEDS_APPROVAL',
          `Phiếu chi trong ngày của bạn sẽ thành ${today.toFixed(0)}đ, quá ${CASH_THRESHOLDS.expensePerDay.toFixed(0)}đ: cần quản lý duyệt.`,
          // Kiểm tra 13/12 (vòng 3, lỗi 2): ai duyệt xét theo tổng các phiếu chi người này TỰ duyệt trong ngày cộng phiếu này
          // (chia nhỏ phiếu không né được ngưỡng chủ đại lý). Phiếu đã được người khác duyệt thì không cộng dồn.
          selfToday.plus(amt),
        );
      if (method === 'cash') await assertTillHas(tx, p.branchId, p.userId, amt, 'chi');
      docType = 'PC';
      lines = [
        { account: 'dealer_expense', amount: amt, memo: p.note },
        { account: method, amount: amt.neg(), memo: p.note },
      ];
      // W32: phiếu chi ghi người nhận: chọn khách trong danh sách (liên kết Khách hàng) hoặc gõ tên.
      if (p.customerId) await getCustomer(tx, p.branchId, p.customerId);
      pay = [{ direction: 'out', method, amount: amt, source: 'expense', customerId: p.customerId ?? null, note: p.note, bankRef }];
    } else if (p.kind === 'deposit_bank') {
      const shift = await openShiftOf(tx, p.branchId, p.userId, true);
      if (!shift) throw new DomainError('SHIFT_NOT_OPEN', 'Chưa mở ca thu ngân.');
      const inTill = expectedCash(new Decimal(shift.openingCash), await shiftRows(tx, shift.id));
      if (amt.gt(inTill)) throw new DomainError('DEPOSIT_OVER_CASH', `Két của ca không đủ tiền mặt để nộp ${amt.toFixed(0)}đ. Kiểm lại số tiền.`);
      await approve('deposit_bank', `Nộp ${amt.toFixed(0)}đ tiền mặt vào ngân hàng, mã ${bankRef}`, 'DEPOSIT_NEEDS_APPROVAL', 'Nộp tiền mặt vào ngân hàng cần quản lý duyệt.');
      docType = 'PC';
      lines = [
        { account: 'bank', amount: amt, memo: `Nộp tiền mặt vào ngân hàng (${bankRef})` },
        { account: 'cash', amount: amt.neg(), memo: `Nộp tiền mặt vào ngân hàng (${bankRef})` },
      ];
      pay = [{ direction: 'out', method: 'cash', amount: amt, source: 'deposit_bank', note: p.note, bankRef }];
    } else {
      if (!p.customerId) throw new DomainError('VALIDATION_FAILED', 'Chọn khách nhận lại tiền cọc.');
      const c = await getCustomer(tx, p.branchId, p.customerId);
      await lockDeposit(tx, p.customerId);
      const held = await freeDeposit(tx, p.customerId);
      if (amt.gt(held)) throw new DomainError('DEPOSIT_REFUND_OVER', `Khách chỉ còn ${held.toFixed(0)}đ tiền cọc trả lại được (không tính tiền đã gắn vào đơn xe chưa giao).`);
      if (!p.note || p.note.trim().length < 3) throw new DomainError('VALIDATION_FAILED', 'Ghi lý do trả lại tiền cọc.');
      await approve('deposit_refund', `Trả lại ${amt.toFixed(0)}đ tiền cọc cho khách «${c.name}»: ${p.note.trim()}`, 'DEPOSIT_REFUND_NEEDS_APPROVAL', 'Trả lại tiền cọc cần quản lý duyệt.');
      if (method === 'cash') await assertTillHas(tx, p.branchId, p.userId, amt, 'trả');
      docType = 'HX';
      lines = [
        { account: 'customer_deposit', partner: p.customerId, amount: amt, memo: 'Trả lại tiền cọc' },
        { account: method, amount: amt.neg(), memo: 'Trả lại tiền cọc' },
      ];
      pay = [{ direction: 'out', method, amount: amt, source: 'deposit_refund', customerId: p.customerId, note: p.note, bankRef }];
    }
    const partyName = p.partyName?.trim() || supplierName;
    const payload = { kind: p.kind, note: p.note ?? null, bankRef, partyName, categoryId: category.id, categoryName: category.name, affectPnl: category.affectPnl, supplierId: p.supplierId ?? null };
    const r = await engine.post({ id: p.id, docType, branchId: p.branchId, createdBy: p.userId, stock: [], money: lines, payload }, tx);
    await recordPayments(tx, { branchId: p.branchId, userId: p.userId, docId: r.doc.id, rows: pay.map((x) => ({ ...x, partyName, bankAccountId: p.bankAccountId ?? null })) });
    if (p.kind !== 'debt') await audit(tx, { actor: p.actor, action: p.kind, entity: 'documents', entityId: r.doc.id, after: { amount: amt.toFixed(0), method, note: p.note ?? null, bankRef } });
    return { docNo: r.doc.docNo, duplicate: false };
  });
}

/** Khách còn nợ chi nhánh (số dư phải thu khách khác 0), nợ lâu nhất trước. */
/**
 * Khách đang nợ (W12): nợ tính chung cả công ty (khách nợ ở chi nhánh này trả ở chi nhánh kia vẫn hết nợ),
 * hiện ở chi nhánh khách từng phát sinh nợ / trả nợ. `here` = phần phát sinh ở chi nhánh đang xem.
 */
export async function customerDebts(q: Q, branchId: string) {
  // W13: chỉ khách có phát sinh nợ / trả nợ ở chi nhánh này còn khác 0 (`here`); "nợ từ" = sau lần cuối khách hết nợ (tuổi nợ đúng).
  const rows = (
    await q.execute(sql`
    with e as (
      select partner, branch_id, txn_time, amount,
             sum(amount) over (partition by partner order by txn_time, id) run
      from money_ledger
      where account = 'ar_customer' and branch_id in (select id from branches where company_id = (select company_id from branches where id = ${branchId}))
    ), z as (select partner, max(txn_time) filter (where run <= 0) last_zero from e group by partner)
    select e.partner "customerId", sum(e.amount)::text balance,
           coalesce(sum(e.amount) filter (where e.branch_id = ${branchId}), 0)::text here,
           min(e.txn_time) filter (where z.last_zero is null or e.txn_time > z.last_zero) since,
           max(e.txn_time) last, c.name, c.phone
    from e join z on z.partner = e.partner join customers c on c.id::text = e.partner
    group by e.partner, c.name, c.phone
    having sum(e.amount) <> 0 and coalesce(sum(e.amount) filter (where e.branch_id = ${branchId}), 0) <> 0
    order by 4`)
  ).rows as { customerId: string; balance: string; here: string; since: Date; last: Date; name: string; phone: string | null }[];
  return rows.map((r) => ({ ...r, balance: new Decimal(r.balance).toFixed(0), here: new Decimal(r.here).toFixed(0) }));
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
    .select({
      at: moneyLedger.txnTime,
      docNo: documents.docNo,
      docType: documents.docType,
      amount: moneyLedger.amount,
      memo: moneyLedger.memo,
      // W32: người nộp / người nhận của phiếu: tên ghi tay, không thì khách liên kết (bấm sang Khách hàng).
      partyName: sql<string | null>`(select coalesce(p.party_name, c.name) from payments p left join customers c on c.id = p.customer_id
        where p.doc_id = ${documents.id} and (p.party_name is not null or p.customer_id is not null) order by p.created_at limit 1)`,
      customerId: sql<string | null>`(select p.customer_id from payments p where p.doc_id = ${documents.id} and p.customer_id is not null order by p.created_at limit 1)`,
      customerCode: sql<string | null>`(select c.code from payments p join customers c on c.id = p.customer_id where p.doc_id = ${documents.id} order by p.created_at limit 1)`,
      // W38: để tìm phiếu chặt hơn: SĐT khách, mã giao dịch chuyển khoản, hình thức, người lập phiếu.
      customerPhone: sql<string | null>`(select c.phone from payments p join customers c on c.id = p.customer_id where p.doc_id = ${documents.id} order by p.created_at limit 1)`,
      bankRef: sql<string | null>`(select p.bank_ref from payments p where p.doc_id = ${documents.id} and p.bank_ref is not null order by p.created_at limit 1)`,
      createdByName: sql<string | null>`(select coalesce(u.full_name, u.username) from users u where u.id = ${documents.createdBy})`,
      // W39: loại thu chi, cờ hạch toán KQKD, kiểu phiếu, trạng thái (phiếu đã hủy / phiếu đảo).
      categoryName: sql<string | null>`${documents.payload}->>'categoryName'`,
      affectPnl: sql<boolean | null>`(${documents.payload}->>'affectPnl')::boolean`,
      kind: sql<string | null>`${documents.payload}->>'kind'`,
      status: documents.status,
      reversesId: documents.reversesId,
    })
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

// ---------------------------------------------------------------- hủy phiếu, sửa hình thức, đối chiếu ngân hàng (W9)

/**
 * W40 (kiểm toán Gemini vòng 1): dòng tiền đã "sửa hình thức" (phiếu SK: tiền mặt ↔ chuyển khoản) thì tiền thật đi theo hình thức MỚI.
 * Hủy phiếu / hủy đơn gốc sẽ hoàn theo hình thức CŨ (VD đã sửa thành chuyển khoản mà hủy lại chi tiền mặt khỏi két) → chặn.
 */
export async function assertNotMethodFixed(tx: Q, rows: { id: string }[], hint: string) {
  if (!rows.length) return;
  const [f] = await tx
    .select({ docNo: documents.docNo })
    .from(payments)
    .innerJoin(documents, eq(documents.id, payments.docId))
    .where(and(eq(payments.source, 'method_fix'), inArray(payments.refId, rows.map((r) => r.id))))
    .limit(1);
  if (f) throw new DomainError('PAYMENT_METHOD_FIXED', `Tiền của phiếu này đã sửa hình thức (${f.docNo}): không hủy được, hủy sẽ hoàn sai hình thức. ${hint}`);
}

/** Hủy phiếu thu/chi/nộp ngân hàng/trả cọc (chứng từ đảo). Tiền đảo ghi vào ca đang mở của người hủy. */
export async function cancelVoucher(db: Db, engine: PostingEngine, p: { key: string; docId: string; branchId: string; userId: string; actor: string; reason: string }) {
  return db.transaction(async (tx) => {
    // W43 (Gemini G2): hủy phiếu, sửa hình thức, đối chiếu sao kê cùng một khóa theo chi nhánh: chạy cùng lúc thì lần lượt,
    // lần sau thấy kết quả lần trước (trước: hủy + sửa hình thức cùng lúc → tiền mặt rời két 2 lần; khớp sao kê dòng vừa sửa / hủy).
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'bank-reconcile:' + p.branchId}))`);
    const [d] = await tx.select().from(documents).where(eq(documents.id, p.docId));
    if (!d || d.branchId !== p.branchId) throw new DomainError('NOT_FOUND', 'Không tìm thấy phiếu.', 404);
    const kind = (d.payload as { kind?: string } | null)?.kind;
    if (!['PT', 'PC', 'HX'].includes(d.docType) || !kind) throw new DomainError('VOUCHER_NOT_CANCELLABLE', 'Chỉ hủy ở đây phiếu thu/chi lập tay. Đơn bán, lệnh xưởng hủy ở màn hình của nó.');
    const rev = await engine.cancel({ id: p.key, docId: d.id, reason: p.reason, by: p.userId }, tx);
    if (rev.duplicate) return { docNo: rev.doc.docNo, duplicate: true };
    const rows = await tx.select().from(payments).where(eq(payments.docId, d.id));
    await assertNotMethodFixed(tx, rows, 'Tiền trả lại khách thì lập phiếu chi mới.');
    // W12: tiền đã khớp sao kê là tiền thật đã qua ngân hàng; hủy phiếu sẽ làm sổ ngân hàng lệch sao kê.
    if (rows.some((r) => r.reconciledAt)) throw new DomainError('PAYMENT_RECONCILED', 'Phiếu đã khớp sao kê ngân hàng, không hủy được. Tiền trả lại khách thì lập phiếu chi mới.');
    // W13: hủy phiếu THU tiền mặt = lấy tiền ra khỏi két người hủy: két phải đủ.
    const cashBack = rows.filter((r) => r.direction === 'in' && r.method === 'cash').reduce((a, r) => a.plus(r.amount), new Decimal(0));
    if (cashBack.gt(0)) {
      // Kiểm tra 13/12 (vòng 7, lỗi 1): hủy phiếu thu tiền mặt là tiền mặt rời két như một phiếu chi → quá ngưỡng quản lý thì chủ
      // đại lý hủy; người lập phiếu thu không tự hủy phiếu của mình (thu nợ khách xong tự hủy phiếu để lấy tiền, nợ khách hiện lại).
      await assertApproveLevel(tx, { userId: p.userId, branchId: p.branchId, kind: 'expense', amount: cashBack });
      if (d.createdBy === p.userId && !(await hasBranchPermission(tx, p.userId, p.branchId, 'approve.owner')))
        throw new DomainError('VOUCHER_CANCEL_SELF', 'Không tự hủy phiếu thu tiền mặt mình lập (tiền rời két). Nhờ quản lý khác hoặc chủ đại lý hủy.', 403);
      await assertTillHas(tx, p.branchId, p.userId, cashBack, 'hoàn');
    }
    await recordPayments(tx, {
      branchId: p.branchId,
      userId: p.userId,
      docId: rev.doc.id,
      rows: rows.map((r) => ({ direction: r.direction === 'in' ? 'out' : 'in', method: r.method, amount: new Decimal(r.amount), source: 'cancel', refId: d.id, customerId: r.customerId, note: p.reason, bankRef: r.bankRef ?? `HUY-${d.docNo}`, bankAccountId: r.bankAccountId })),
    });
    // Kiểm tra 13/12 (vòng 8, lỗi 4): phiếu chi / trả NCC / trả cọc tự duyệt bị hủy thì trả lại hạn mức tự duyệt trong ngày của người lập.
    if (d.createdBy && (kind === 'expense' || kind === 'supplier_pay' || kind === 'deposit_refund')) {
      const out = rows.filter((r) => r.direction === 'out').reduce((a, r) => a.plus(r.amount), new Decimal(0));
      if (out.gt(0)) await releaseSelfApproval(tx, { branchId: p.branchId, userId: d.createdBy, kind, amount: out, by: p.userId, note: `${d.docNo} (${p.reason})` });
    }
    await audit(tx, { actor: p.actor, action: 'cancel', entity: 'documents', entityId: d.id, before: snapshot(d), after: { status: 'cancelled', docNo: d.docNo, reversal: rev.doc.docNo, reason: p.reason } });
    return { docNo: rev.doc.docNo, duplicate: false };
  });
}

/**
 * Sửa hình thức một dòng thu/chi (nhầm tiền mặt ↔ chuyển khoản) khi ca còn mở: phiếu SK chuyển tiền giữa hai tài khoản,
 * ca ghi một dòng đảo và một dòng mới (két phải có thay đổi theo). Chỉ quản lý (thu ngân tự đổi là lách két).
 */
export async function fixPaymentMethod(db: Db, engine: PostingEngine, p: { key: string; paymentId: string; branchId: string; userId: string; actor: string; method: 'cash' | 'bank'; bankRef?: string; reason: string }) {
  return db.transaction(async (tx) => {
    // W43 (Gemini G2): hủy phiếu, sửa hình thức, đối chiếu sao kê cùng một khóa theo chi nhánh: chạy cùng lúc thì lần lượt,
    // lần sau thấy kết quả lần trước (trước: hủy + sửa hình thức cùng lúc → tiền mặt rời két 2 lần; khớp sao kê dòng vừa sửa / hủy).
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'bank-reconcile:' + p.branchId}))`);
    const old = await tx.query.documents.findFirst({ where: eq(documents.id, p.key) });
    // Kiểm tra 13/12 (vòng 7, lỗi 9): khóa trùng chỉ trả kết quả cũ khi đúng là phiếu sửa hình thức của chi nhánh này.
    if (old && (old.branchId !== p.branchId || old.docType !== 'SK')) throw new DomainError('IDEMPOTENCY_CONFLICT', 'Khóa gửi trùng đã dùng cho chứng từ khác', 409);
    // QA 14/12 vòng 6 (lỗi 6): phiếu sửa hình thức của DÒNG KHÁC (khóa dùng lại) không phải "đã sửa dòng này"; cùng dòng mà đổi hướng
    // sửa (về tiền mặt ↔ về chuyển khoản) cũng báo.
    const sameFix = async (docId: string) => {
      const [orig] = await tx.select({ direction: payments.direction }).from(payments).where(eq(payments.id, p.paymentId));
      const hit = orig ? await tx.select({ id: payments.id }).from(payments).where(and(eq(payments.docId, docId), eq(payments.source, 'method_fix'), eq(payments.direction, orig.direction), eq(payments.method, p.method))) : [];
      return hit.length > 0;
    };
    if (old && ((old.payload as { paymentId?: string } | null)?.paymentId !== p.paymentId || !(await sameFix(old.id))))
      throw new DomainError('IDEMPOTENCY_CONFLICT', `Lần bấm trước đã ghi phiếu ${old.docNo} cho dòng thu / chi khác hoặc hình thức khác. Tải lại Sổ quỹ để xem.`, 409);
    if (old) return { docNo: old.docNo, duplicate: true };
    const [pay] = await tx.select().from(payments).where(eq(payments.id, p.paymentId)).for('update');
    if (!pay || pay.branchId !== p.branchId) throw new DomainError('NOT_FOUND', 'Không tìm thấy dòng thu/chi.', 404);
    // W12: mỗi dòng chỉ sửa hình thức một lần (sửa lần 2 sẽ đảo lại số tiền gốc lần nữa). Sai tiếp thì hủy phiếu, lập lại.
    const [fixed] = await tx.select({ id: payments.id }).from(payments).where(and(eq(payments.source, 'method_fix'), eq(payments.refId, pay.id))).limit(1);
    if (fixed) throw new DomainError('PAYMENT_ALREADY_FIXED', 'Dòng này đã sửa hình thức một lần. Còn sai thì hủy phiếu rồi lập lại.');
    if (pay.method === p.method) throw new DomainError('VALIDATION_FAILED', 'Hình thức mới giống hình thức cũ.');
    if (pay.source === 'method_fix') throw new DomainError('VALIDATION_FAILED', 'Không sửa dòng sửa.');
    // W14: phiếu nộp tiền ngân hàng (luôn là tiền mặt ra két → vào ngân hàng) và dòng hủy không sửa hình thức: sai thì hủy phiếu.
    if (pay.source === 'deposit_bank' || pay.source === 'cancel') throw new DomainError('PAYMENT_NOT_FIXABLE', 'Dòng này không sửa hình thức được: hủy phiếu rồi lập lại.');
    if (pay.reconciledAt) throw new DomainError('PAYMENT_RECONCILED', 'Dòng này đã khớp sao kê ngân hàng, không sửa được.');
    // W43 (Gemini G2): khóa chứng từ gốc như lúc hủy (bộ ghi sổ khóa documents) → hủy đơn quầy / đơn xe cùng lúc thì chờ nhau.
    const [pdoc] = pay.docId ? await tx.select({ status: documents.status }).from(documents).where(eq(documents.id, pay.docId)).for('update') : [];
    if (pdoc?.status === 'cancelled') throw new DomainError('DOC_CANCELLED', 'Phiếu của dòng này đã hủy, không sửa hình thức được.');
    // W40 (Gemini vòng 11): đơn đã hoàn tiền cho khách (trả hàng) thì không sửa hình thức khoản thu gốc nữa —
    // tiền hoàn đã tính theo hình thức cũ; sửa sau đó làm tiền mặt rời két hai lần.
    if (pay.refId) {
      const [refunded] = await tx
        .select({ id: payments.id })
        .from(payments)
        .where(and(eq(payments.refId, pay.refId), eq(payments.direction, 'out'), inArray(payments.source, ['refund', 'cancel']), sql`${payments.id} <> ${pay.id}`))
        .limit(1);
      if (refunded) throw new DomainError('PAYMENT_HAS_REFUND', 'Đơn này đã hoàn tiền cho khách: không sửa hình thức khoản thu gốc. Sai thì quản lý lập phiếu điều chỉnh.');
    }
    if (p.method === 'bank' && bankRefOf(p.bankRef) && !refUsable(p.bankRef)) throw new DomainError('BANK_REF_TOO_SHORT', 'Mã giao dịch quá ngắn: ghi đủ mã trên tin nhắn ngân hàng (ít nhất 6 chữ / số, có chữ số).');
    const [shift] = pay.shiftId ? await tx.select().from(cashShifts).where(eq(cashShifts.id, pay.shiftId)).for('update') : [];
    if (!shift || shift.status !== 'open') throw new DomainError('SHIFT_NOT_OPEN', 'Ca của dòng này đã kết: chỉ sửa được khi ca còn mở.');
    const bankRef = p.bankRef?.trim() || null;
    if (p.method === 'bank' && !bankRef) throw new DomainError('BANK_REF_REQUIRED', 'Ghi mã giao dịch ngân hàng.');
    // W40 (Gemini vòng 6): thu tiền mặt → chuyển khoản làm tiền mặt rời két; người thu / chủ ca không tự sửa dòng của mình.
    // W43 (Gemini G2): chiều ngược lại cũng vậy: chi chuyển khoản → chi tiền mặt làm tiền mặt rời két (tự sửa = tự rút tiền).
    const cashLeaves = (pay.direction === 'in' && pay.method === 'cash') || (pay.direction === 'out' && p.method === 'cash');
    if (cashLeaves && (shift.userId === p.userId || pay.createdBy === p.userId) && !(await hasBranchPermission(tx, p.userId, p.branchId, 'approve.owner')))
      throw new DomainError('PAYMENT_FIX_SELF', pay.direction === 'in' ? 'Không tự sửa khoản thu tiền mặt của mình sang chuyển khoản. Nhờ quản lý khác sửa.' : 'Không tự sửa khoản chi của mình sang tiền mặt (tiền rời két). Nhờ quản lý khác sửa.', 403);
    // W13: cả dòng chi sửa sang chuyển khoản cũng kiểm mã (trước chỉ kiểm dòng thu).
    if (p.method === 'bank') await assertBankRefFree(tx, p.branchId, bankRef!, pay.direction === 'in' ? { customerId: pay.customerId, now: new Date() } : undefined);
    const amt = new Decimal(pay.amount);
    // W14: sửa làm tiền mặt RỜI két (chi chuyển khoản → chi tiền mặt; thu tiền mặt → thu chuyển khoản): két của ca phải đủ.
    if ((pay.direction === 'out' && p.method === 'cash') || (pay.direction === 'in' && pay.method === 'cash')) await assertTillHas(tx, p.branchId, shift.userId, amt, 'sửa');
    const sign = pay.direction === 'in' ? 1 : -1;
    const memo = `Sửa hình thức: ${p.reason}`;
    const doc = await engine.post(
      { id: p.key, docType: 'SK', branchId: p.branchId, createdBy: p.userId, stock: [], money: [{ account: p.method, amount: amt.mul(sign), memo }, { account: pay.method, amount: amt.mul(-sign), memo }], payload: { paymentId: pay.id, reason: p.reason } },
      tx,
    );
    // W40 (kiểm toán Gemini vòng 2): dòng đảo giữ tài khoản ngân hàng của dòng gốc, dòng mới chuyển khoản vào tài khoản mặc định
    // (trước đây cả hai để trống → số dư từng tài khoản ngân hàng lệch mãi).
    const usable = p.method === 'bank' ? await usableBankAccounts(tx, p.branchId) : [];
    const newAccount = p.method === 'bank' ? (usable.find((a) => a.isDefault)?.id ?? (usable.length === 1 ? usable[0]!.id : null)) : null;
    await tx.insert(payments).values([
      { branchId: p.branchId, shiftId: shift.id, direction: pay.direction === 'in' ? 'out' : 'in', method: pay.method, amount: pay.amount, source: 'method_fix', refId: pay.id, customerId: pay.customerId, docId: doc.doc.id, note: memo, bankRef: pay.bankRef, bankAccountId: pay.bankAccountId, createdBy: p.userId },
      { branchId: p.branchId, shiftId: shift.id, direction: pay.direction, method: p.method, amount: pay.amount, source: 'method_fix', refId: pay.id, customerId: pay.customerId, docId: doc.doc.id, note: memo, bankRef, bankAccountId: newAccount, createdBy: p.userId },
    ]);
    await audit(tx, { actor: p.actor, action: 'fix_method', entity: 'payments', entityId: pay.id, before: { method: pay.method }, after: { method: p.method, bankRef, reason: p.reason, docNo: doc.doc.docNo } });
    // W20: thu tiền mặt sửa thành chuyển khoản = tiền mặt được phép rời két → cảnh báo đỏ cho chủ / kế toán soát sao kê (người thứ hai).
    if (pay.direction === 'in' && pay.method === 'cash' && p.method === 'bank')
      await tx
        .insert(alerts)
        .values({ branchId: p.branchId, code: 'PAYMENT_FIXED_TO_BANK', refId: pay.id, message: `${p.actor} sửa khoản thu tiền mặt ${new Decimal(pay.amount).toFixed(0)}đ (${doc.doc.docNo}) thành chuyển khoản mã ${bankRef}: ${p.reason}` })
        .onConflictDoNothing();
    return { docNo: doc.doc.docNo, duplicate: false };
  });
}

/** Dòng thu/chi chờ khớp sao kê: chuyển khoản và nộp tiền mặt vào ngân hàng. Số có dấu như trên sao kê (+ tiền vào tài khoản). */
async function bankCandidates(q: Q, branchId: string) {
  const rows = await q
    .select({ p: payments, docStatus: documents.status })
    .from(payments)
    .leftJoin(documents, eq(documents.id, payments.docId))
    .where(
      and(
        eq(payments.branchId, branchId),
        sql`${payments.reconciledAt} is null`,
        sql`(${payments.method} = 'bank' or ${payments.source} = 'deposit_bank')`,
        // Kiểm tra 13/12 (vòng 6, lỗi 1): dòng đảo của phiếu VinFast đã hủy: tiền chưa từng qua ngân hàng, không chờ khớp sao kê.
        sql`not (${payments.source} = 'cancel' and exists (select 1 from documents o where o.id = ${payments.refId} and o.doc_type = 'TV'))`,
      ),
    )
    .orderBy(asc(payments.createdAt));
  // W13: bỏ các cặp tiền chưa từng qua ngân hàng — dòng đã sửa hình thức + dòng đảo của nó; phiếu đã hủy (chưa khớp sao kê) + dòng hủy cùng mã, cùng số tiền.
  const fixed = new Set(rows.filter((r) => r.p.source === 'method_fix' && r.p.refId).map((r) => r.p.refId!));
  const byId = new Map(rows.map((r) => [r.p.id, r.p]));
  const drop = new Set<string>();
  for (const { p: r } of rows) {
    if (fixed.has(r.id)) drop.add(r.id);
    if (r.source === 'method_fix' && r.refId && byId.get(r.refId) && byId.get(r.refId)!.direction !== r.direction) drop.add(r.id);
  }
  // W14: phiếu nộp tiền ngân hàng đã hủy mà chưa khớp sao kê: tiền chưa từng tới ngân hàng (dòng hủy là tiền mặt về két).
  for (const { p: r, docStatus } of rows) if ((r.source === 'deposit_bank' || r.source === 'vf_payment') && docStatus === 'cancelled') drop.add(r.id);
  const key = (r: { bankRef: string | null; amount: string; method: string }) => `${r.method}|${refKey(r.bankRef ?? '')}|${r.amount}`;
  const cancels = rows.filter((r) => r.p.source === 'cancel' && !drop.has(r.p.id));
  for (const { p: r, docStatus } of rows) {
    if (docStatus !== 'cancelled' || r.source === 'cancel' || drop.has(r.id)) continue;
    const pair = cancels.find((c) => !drop.has(c.p.id) && c.p.direction !== r.direction && key(c.p) === key(r));
    if (pair) drop.add(r.id).add(pair.p.id);
  }
  return rows
    .map((r) => r.p)
    .filter((r) => !drop.has(r.id))
    .map((r) => ({ ...r, signed: r.source === 'deposit_bank' ? new Decimal(r.amount) : r.direction === 'in' ? new Decimal(r.amount) : new Decimal(r.amount).neg() }));
}

export async function bankUnreconciled(q: Q, branchId: string, now: Date) {
  return (await bankCandidates(q, branchId)).map((r) => ({ id: r.id, at: r.createdAt, source: r.source, amount: r.signed.toFixed(0), bankRef: r.bankRef, note: r.note, ageDays: Math.floor((now.getTime() - r.createdAt.getTime()) / 86_400_000) }));
}

/**
 * Đối chiếu sao kê: mỗi dòng sao kê khớp một dòng PM cùng số tiền (có dấu) và nội dung sao kê chứa mã giao dịch PM ghi.
 * Trả: dòng đã khớp, dòng sao kê không có trên PM, dòng PM chưa thấy trên sao kê (nghi thu ngân chọn "chuyển khoản" mà cầm tiền mặt).
 */
/**
 * W40 (kiểm toán Gemini vòng 1): mã giao dịch phải đứng riêng trong nội dung sao kê, không chỉ là một đoạn giữa số khác
 * (mã "123456" không khớp "999123456888"). Cho phép mã viết tách bằng dấu cách / gạch (ghép tối đa 3 cụm liền nhau).
 */
export function refInText(text: string, ref: string): boolean {
  const want = refKey(ref);
  const toks = text.toUpperCase().split(/[^0-9A-Z]+/).filter(Boolean);
  for (let i = 0; i < toks.length; i++) {
    let s = '';
    for (let j = i; j < Math.min(toks.length, i + 3); j++) {
      s += toks[j];
      if (s === want) return true;
      if (s.length >= want.length) break;
    }
  }
  return false;
}

export async function reconcileBank(db: Db, p: { branchId: string; userId: string; actor: string; bankAccountId?: string; lines: { date?: string; amount: string; text: string }[]; now: Date }) {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'bank-reconcile:' + p.branchId}))`);
    // W40: dán sao kê của một tài khoản thì không khớp vào dòng đã ghi cho tài khoản khác.
    const cands = (await bankCandidates(tx, p.branchId)).filter((c) => !p.bankAccountId || !c.bankAccountId || c.bankAccountId === p.bankAccountId);
    const used = new Set<string>();
    const matched: { line: number; paymentId: string; amount: string; bankRef: string | null }[] = [];
    const unmatched: { line: number; amount: string; text: string }[] = [];
    const norm = refKey;
    p.lines.forEach((l, i) => {
      const amt = new Decimal(l.amount);
      const has = (ref: string) => refInText(l.text, ref);
      const hit = cands.find((c) => !used.has(c.id) && c.signed.eq(amt) && refUsable(c.bankRef) && has(c.bankRef!));
      if (hit) {
        used.add(hit.id);
        matched.push({ line: i + 1, paymentId: hit.id, amount: amt.toFixed(0), bankRef: hit.bankRef });
        return;
      }
      // Một lần chuyển trả nhiều phiếu (W11b): các dòng PM cùng mã cộng lại đúng số trên sao kê.
      const refs = [...new Set(cands.filter((c) => !used.has(c.id) && c.method === 'bank' && refUsable(c.bankRef) && has(c.bankRef!)).map((c) => norm(c.bankRef!)))];
      for (const ref of refs) {
        const group = cands.filter((c) => !used.has(c.id) && c.method === 'bank' && norm(c.bankRef ?? '') === ref);
        if (group.length > 1 && group.reduce((a, c) => a.plus(c.signed), new Decimal(0)).eq(amt)) {
          for (const c of group) {
            used.add(c.id);
            matched.push({ line: i + 1, paymentId: c.id, amount: c.signed.toFixed(0), bankRef: c.bankRef });
          }
          return;
        }
      }
      unmatched.push({ line: i + 1, amount: amt.toFixed(0), text: l.text });
    });
    if (used.size) await tx.update(payments).set({ reconciledAt: p.now, reconciledBy: p.userId }).where(inArray(payments.id, [...used]));
    await audit(tx, { actor: p.actor, action: 'bank_reconcile', entity: 'payments', entityId: null, after: { lines: p.lines.length, matched: matched.length } });
    return { matched, unmatched, pending: await bankUnreconciled(tx, p.branchId, p.now) };
  });
}

export async function shiftPayments(q: Q, branchId: string, shiftId: string) {
  const rows = await q
    .select({ p: payments, docNo: documents.docNo })
    .from(payments)
    .innerJoin(documents, eq(documents.id, payments.docId))
    .where(and(eq(payments.branchId, branchId), eq(payments.shiftId, shiftId)))
    .orderBy(asc(payments.createdAt));
  return rows.map(({ p, docNo }) => ({ ...p, docNo }));
}

// ---------------------------------------------------------------- W26: tài khoản ngân hàng

/** Tài khoản ngân hàng đang dùng được ở chi nhánh (của chi nhánh hoặc dùng chung). */
export async function usableBankAccounts(q: Q, branchId: string) {
  const companyId = await companyOfBranch(q, branchId);
  return q
    .select()
    .from(bankAccounts)
    .where(and(eq(bankAccounts.companyId, companyId), eq(bankAccounts.active, true), sql`(${bankAccounts.branchId} is null or ${bankAccounts.branchId} = ${branchId})`))
    .orderBy(desc(bankAccounts.isDefault), asc(bankAccounts.bankName));
}

/**
 * W40 (Gemini vòng 6–7): tiền chuyển khoản với VinFast (chứng từ TV) cũng ghi một dòng thu/chi (không thuộc ca) để có số dư từng
 * tài khoản ngân hàng, hiện ở đối chiếu sao kê và giữ mã giao dịch (không lấy mã VinFast chuyển ghi cho phiếu thu khách).
 */
export async function recordVfBankPayment(tx: Tx, p: { branchId: string; userId: string; docId: string; direction: 'in' | 'out'; amount: Decimal; bankRef: string; note: string }) {
  await assertBankRefFree(tx, p.branchId, p.bankRef);
  const usable = await usableBankAccounts(tx, p.branchId);
  const account = usable.find((a) => a.isDefault)?.id ?? (usable.length === 1 ? usable[0]!.id : null);
  await tx.insert(payments).values({ branchId: p.branchId, shiftId: null, direction: p.direction, method: 'bank', amount: p.amount.toFixed(0), source: 'vf_payment', docId: p.docId, note: p.note, bankRef: p.bankRef.trim(), bankAccountId: account, createdBy: p.userId });
}

/** Danh sách tài khoản (cả ngừng dùng) kèm số tiền vào / ra qua từng tài khoản. */
export async function listBankAccounts(q: Q, branchId: string) {
  const companyId = await companyOfBranch(q, branchId);
  const rows = await q.execute<{ id: string; bank_name: string; account_no: string; account_name: string; branch_id: string | null; is_default: boolean; active: boolean; money_in: string; money_out: string }>(sql`
    select a.id, a.bank_name, a.account_no, a.account_name, a.branch_id, a.is_default, a.active,
      coalesce(sum(p.amount) filter (where (p.direction = 'in' and p.source not in ('deposit_bank', 'vf_payment')) or (p.source = 'deposit_bank' and d.status = 'posted') or (p.source = 'vf_payment' and p.direction = 'in' and d.status = 'posted')), 0)::text as money_in,
      coalesce(sum(p.amount) filter (where (p.direction = 'out' and p.source not in ('deposit_bank', 'vf_payment')) or (p.source = 'vf_payment' and p.direction = 'out' and d.status = 'posted')), 0)::text as money_out
    from bank_accounts a
      -- Kiểm tra 13/12 (vòng 6, lỗi 1): dòng đảo của phiếu VinFast đã hủy không tính (dòng gốc đã bị loại khi phiếu hủy; tính dòng đảo là lệch số dư).
      left join payments p on p.bank_account_id = a.id and not (p.source = 'cancel' and exists (select 1 from documents o where o.id = p.ref_id and o.doc_type = 'TV'))
      left join documents d on d.id = p.doc_id
    where a.company_id = ${companyId}
    group by a.id order by a.active desc, a.is_default desc, a.bank_name`);
  return rows.rows.map((r) => ({ id: r.id, bankName: r.bank_name, accountNo: r.account_no, accountName: r.account_name, branchId: r.branch_id, isDefault: r.is_default, active: r.active, moneyIn: r.money_in, moneyOut: r.money_out, balance: new Decimal(r.money_in).minus(r.money_out).toFixed(0) }));
}

export async function saveBankAccount(db: Db, p: { branchId: string; id?: string; actor: string; dto: { bankName: string; accountNo: string; accountName: string; branchId?: string; isDefault: boolean; active: boolean } }) {
  const companyId = await companyOfBranch(db, p.branchId);
  return db.transaction(async (tx) => {
    if (p.dto.branchId && (await companyOfBranch(tx, p.dto.branchId)) !== companyId) throw new DomainError('BRANCH_UNKNOWN', 'Chi nhánh không thuộc công ty.');
    if (p.dto.isDefault) await tx.update(bankAccounts).set({ isDefault: false }).where(eq(bankAccounts.companyId, companyId));
    const v = { bankName: p.dto.bankName, accountNo: p.dto.accountNo.replace(/\s+/g, ''), accountName: p.dto.accountName.toUpperCase(), branchId: p.dto.branchId ?? null, isDefault: p.dto.isDefault, active: p.dto.active };
    let id = p.id;
    if (id) {
      const [old] = await tx.select().from(bankAccounts).where(eq(bankAccounts.id, id));
      if (!old || old.companyId !== companyId) throw new DomainError('BANK_ACCOUNT_NOT_FOUND', 'Không tìm thấy tài khoản.', 404);
      await tx.update(bankAccounts).set(v).where(eq(bankAccounts.id, id));
    } else {
      const [dup] = await tx.select({ id: bankAccounts.id }).from(bankAccounts).where(and(eq(bankAccounts.companyId, companyId), eq(bankAccounts.bankName, v.bankName), eq(bankAccounts.accountNo, v.accountNo)));
      if (dup) throw new DomainError('BANK_ACCOUNT_TAKEN', 'Tài khoản này đã có.', 409);
      id = (await tx.insert(bankAccounts).values({ companyId, ...v }).returning())[0]!.id;
    }
    await audit(tx, { actor: p.actor, action: p.id ? 'update' : 'create', entity: 'bank_accounts', entityId: id, after: v });
    const [r] = await tx.select().from(bankAccounts).where(eq(bankAccounts.id, id));
    return r!;
  });
}

// ---------------------------------------------------------------- W26: màn Khách hàng

/** Danh sách khách (mới nhất trước): tìm theo tên / SĐT / CCCD, lọc nhóm; kèm số xe đã mua, tổng mua, nợ. */
/**
 * Danh sách khách. W29: ô tìm khớp mọi thông tin của khách (tên, SĐT, SĐT phụ, CCCD, email, công ty, mã số thuế, khu vực,
 * địa chỉ cũ, nguồn, nhóm, giới tính, ghi chú, người tạo) và số xe đã mua. Lọc nhóm, giới tính, khu vực, ngày tạo.
 */
export async function listCustomers(q: Q, branchId: string, o: { text?: string; group?: string; gender?: string; area?: string; from?: string; to?: string; owner?: string; mineOnly?: string; limit?: number; phoneOk?: boolean }) {
  const companyId = await companyOfBranch(q, branchId);
  const t = (o.text ?? '').trim();
  const digits = t.replace(/\D/g, '');
  const like = `%${t.replace(/[\\%_]/g, (x) => '\\' + x)}%`;
  const conds = [sql`c.company_id = ${companyId}`];
  if (t)
    conds.push(sql`(concat_ws(' ', c.code, c.name, ${o.phoneOk === false ? sql`null, null, null` : sql`c.phone, c.sub_phone`}, c.email, c.company_name, c.tax_code, c.area, c.address, c.province, c.ward, c.source, c.group_name, c.gender, c.note, c.facebook, u.full_name, u.username, ow.full_name, ow.username) ilike ${like}
      ${o.phoneOk === false ? sql`or c.phone = ${digits} or c.phone = ${'0' + digits.replace(/^(84|0)/, '')}` : sql``}
      ${digits.length === 12 ? sql`or c.id_no = ${encryptPii(digits)}` : sql``}
      ${o.phoneOk !== false && digits.length >= 4 && digits.length === t.replace(/[\s.]/g, '').length ? sql`or c.phone like ${'%' + digits + '%'} or c.sub_phone like ${'%' + digits + '%'}` : sql``}
      or exists (select 1 from vehicle_sales v where v.customer_id = c.id and v.vin ilike ${like}))`);
  if (o.group) conds.push(sql`c.group_name = ${o.group}`);
  if (o.mineOnly) conds.push(sql`(c.owner_user_id is null or c.owner_user_id = ${o.mineOnly}::uuid)`);
  if (o.owner) conds.push(o.owner === '-' ? sql`c.owner_user_id is null` : sql`c.owner_user_id = ${o.owner}::uuid`);
  if (o.gender) conds.push(sql`c.gender = ${o.gender}`);
  if (o.area) conds.push(sql`c.area ilike ${likeAny(o.area)}`);
  if (o.from) conds.push(sql`(c.created_at at time zone 'Asia/Ho_Chi_Minh')::date >= ${o.from}::date`);
  if (o.to) conds.push(sql`(c.created_at at time zone 'Asia/Ho_Chi_Minh')::date <= ${o.to}::date`);
  const rows = await q.execute<Record<string, string | null>>(sql`
    select c.id, c.code, c.name, c.phone, c.group_name, c.province, c.source, c.created_at, c.gender, c.area, c.id_no, u.full_name as created_by_name, c.owner_user_id, coalesce(ow.full_name, ow.username) owner_name,
      (select count(*) from vehicle_sales v where v.customer_id = c.id and v.status <> 'cancelled')::text vehicles,
      ((select coalesce(sum(total), 0) from vehicle_sales v where v.customer_id = c.id and v.status <> 'cancelled')
        + (select coalesce(sum(total), 0) from retail_sales r where r.customer_id = c.id and r.status = 'posted')
        -- Kiểm tra 14/12 (vòng 23, lỗi 1): trừ hàng khách đã trả lại (chứng từ TH), như màn Hóa đơn. Trước: trả hàng rồi "tổng mua" vẫn nguyên.
        - (select coalesce(sum(ml.amount), 0) from retail_sales r join documents d on d.doc_type = 'TH' and d.status <> 'cancelled' and d.payload->>'saleId' = r.id::text
            join money_ledger ml on ml.doc_id = d.id and ml.account in ('revenue_retail', 'vat_output') where r.customer_id = c.id and r.status = 'posted')
        + (select coalesce(sum(customer_total), 0) from repair_orders o where o.customer_id = c.id and o.closed_at is not null))::text spent,
      (select coalesce(sum(amount), 0) from money_ledger m where m.account = 'ar_customer' and m.partner = c.id::text)::text debt
    from customers c left join users u on u.id = c.created_by left join users ow on ow.id = c.owner_user_id
    where ${sql.join(conds, sql` and `)}
    order by c.created_at desc limit ${Math.min(o.limit ?? 100, 500)}`);
  return rows.rows.map((r) => ({ id: r.id, code: r.code, name: r.name, phone: r.phone, groupName: r.group_name, province: r.province, source: r.source, createdAt: r.created_at, gender: r.gender, area: r.area, idNo: r.id_no ? decryptPii(r.id_no) : null, createdByName: r.created_by_name, ownerUserId: r.owner_user_id, ownerName: r.owner_name, vehicles: Number(r.vehicles), spent: new Decimal(r.spent ?? '0').toFixed(0), debt: new Decimal(r.debt ?? '0').toFixed(0) }));
}

/** Lịch sử mua của một khách: xe, hàng quầy, sửa chữa (mới nhất trước). */
export async function customerHistory(q: Q, branchId: string, id: string, scope?: { branchIds: string[]; mineOnly?: string }) {
  await getCustomer(q, branchId, id);
  // Kiểm tra 13/12 (vòng 6, lỗi 5): chỉ giao dịch ở chi nhánh người xem có vai trò; tắt cờ "xem giao dịch người khác" thì chỉ giao dịch của mình.
  const br = (col: ReturnType<typeof sql>) => (scope ? sql`and ${col} in (${sql.join([...scope.branchIds, '00000000-0000-0000-0000-000000000000'].map((b) => sql`${b}::uuid`), sql`, `)})` : sql``);
  const me = scope?.mineOnly;
  const rows = await q.execute<{ kind: string; id: string; at: string; title: string; amount: string; status: string }>(sql`
    select 'vehicle' kind, v.id, v.created_at at, concat(v.model, coalesce(' · ' || v.color, ''), coalesce(' · ' || v.vin, '')) title, v.total::text amount, v.status::text status
      from vehicle_sales v where v.customer_id = ${id} ${br(sql`v.branch_id`)} ${me ? sql`and (v.created_by = ${me} or v.salesperson_id = ${me})` : sql``}
    union all
    select 'pos', r.id, r.created_at, coalesce(d.doc_no, 'Bán quầy'), r.total::text, r.status::text
      from retail_sales r left join documents d on d.id = r.doc_id where r.customer_id = ${id} ${br(sql`r.branch_id`)} ${me ? sql`and (r.created_by = ${me} or r.seller_id = ${me})` : sql``}
    union all
    select 'workshop', o.id, o.opened_at, concat(o.ro_no, ' · ', coalesce(o.plate_no, o.vin)), coalesce(o.customer_total, 0)::text, o.status::text
      from repair_orders o where o.customer_id = ${id} ${br(sql`o.branch_id`)} ${me ? sql`and o.advisor_id = ${me}` : sql``}
    order by 3 desc limit 200`);
  return rows.rows;
}

export async function customerGroups(q: Q, branchId: string) {
  const companyId = await companyOfBranch(q, branchId);
  const rows = await q.execute<{ g: string; n: string }>(sql`select group_name g, count(*)::text n from customers where company_id = ${companyId} and group_name is not null group by 1 order by 1`);
  return rows.rows.map((r) => ({ name: r.g, count: Number(r.n) }));
}

// ---------------------------------------------------------------- W39 loại thu / loại chi (KiotViet: danh mục có cờ hạch toán KQKD)

/** Loại mặc định theo kiểu phiếu: tạo sẵn lần đầu cho công ty (thu nợ, trả NCC, nộp ngân hàng không phải doanh thu / chi phí). */
const DEFAULT_CATEGORIES: { kind: string; direction: 'in' | 'out'; name: string; affectPnl: boolean }[] = [
  { kind: 'debt', direction: 'in', name: 'Thu tiền khách trả', affectPnl: false },
  { kind: 'other_in', direction: 'in', name: 'Thu khác', affectPnl: true },
  { kind: 'expense', direction: 'out', name: 'Chi phí hoạt động', affectPnl: true },
  { kind: 'supplier_pay', direction: 'out', name: 'Chi trả nhà cung cấp', affectPnl: false },
  { kind: 'deposit_bank', direction: 'out', name: 'Nộp tiền vào ngân hàng', affectPnl: false },
  { kind: 'deposit_refund', direction: 'out', name: 'Trả lại tiền cọc khách', affectPnl: false },
];

async function ensureDefaultCategories(q: Q, companyId: string) {
  await q
    .insert(cashCategories)
    .values(DEFAULT_CATEGORIES.map((c) => ({ companyId, direction: c.direction, name: c.name, affectPnl: c.affectPnl })))
    .onConflictDoNothing();
}

export async function listCashCategories(q: Q, branchId: string) {
  const companyId = await companyOf(q, branchId);
  await ensureDefaultCategories(q, companyId);
  const rows = await q.select().from(cashCategories).where(eq(cashCategories.companyId, companyId)).orderBy(asc(cashCategories.direction), asc(cashCategories.createdAt));
  return rows.map((c) => ({ ...c, defaultFor: DEFAULT_CATEGORIES.find((d) => d.name === c.name && d.direction === c.direction)?.kind ?? null }));
}

export async function createCashCategory(db: Db, p: { branchId: string; actor: string; direction: 'in' | 'out'; name: string; affectPnl: boolean }) {
  return db.transaction(async (tx) => {
    const companyId = await companyOf(tx, p.branchId);
    const [c] = await tx.insert(cashCategories).values({ companyId, direction: p.direction, name: p.name.trim(), affectPnl: p.affectPnl }).onConflictDoNothing().returning();
    if (!c) throw new DomainError('CATEGORY_TAKEN', `Đã có loại ${p.direction === 'in' ? 'thu' : 'chi'} «${p.name.trim()}».`, 409);
    await audit(tx, { actor: p.actor, action: 'create', entity: 'cash_categories', entityId: c.id, after: c });
    return c;
  });
}

async function voucherCategory(q: Q, branchId: string, direction: 'in' | 'out', kind: string, id?: string) {
  const companyId = await companyOf(q, branchId);
  await ensureDefaultCategories(q, companyId);
  if (id) {
    const [c] = await q.select().from(cashCategories).where(and(eq(cashCategories.id, id), eq(cashCategories.companyId, companyId)));
    if (!c || !c.active) throw new DomainError('CATEGORY_UNKNOWN', 'Loại thu / chi không có trong danh mục.');
    if (c.direction !== direction) throw new DomainError('CATEGORY_WRONG_DIRECTION', `«${c.name}» là loại ${c.direction === 'in' ? 'thu' : 'chi'}, không dùng cho phiếu này.`);
    // W40 (Gemini vòng 11): thu nợ khách, trả NCC, nộp ngân hàng, trả cọc không phải thu nhập / chi phí: không gắn loại tính KQKD
    // — báo cáo lãi lỗ không lệch. (Chi phí / thu khác thì được chọn loại không tính KQKD, VD tạm ứng.)
    if (c.affectPnl && kind !== 'expense' && kind !== 'other_in')
      throw new DomainError('CATEGORY_WRONG_KIND', `«${c.name}» tính vào lãi lỗ, không dùng cho phiếu thu nợ / trả NCC / nộp ngân hàng / trả cọc. Chọn loại khác.`);
    return c;
  }
  const d = DEFAULT_CATEGORIES.find((x) => x.kind === kind)!;
  const [c] = await q.select().from(cashCategories).where(and(eq(cashCategories.companyId, companyId), eq(cashCategories.direction, d.direction), eq(cashCategories.name, d.name)));
  return c!;
}

/**
 * W51 vòng 4 (tiêu chí 1.25, NĐ 13/2023): xóa thông tin cá nhân khi khách yêu cầu.
 * Giữ dòng khách và mã KH (chứng từ, công nợ, bảo hành vẫn trỏ được: Luật Kế toán giữ chứng từ 10 năm),
 * xóa SĐT, CCCD, ngày sinh, giới tính, email, địa chỉ, Facebook, ghi chú; tên thay bằng "Khách đã xóa thông tin".
 * Tổ chức (có mã số thuế) giữ tên + MST vì cần cho hóa đơn. Nhật ký chỉ ghi các ô đã xóa và lý do, không ghi giá trị cũ.
 */
export async function anonymizeCustomer(db: Db, branchId: string, id: string, reason: string, actor: string) {
  if (reason.trim().length < 5) throw new DomainError('REASON_REQUIRED', 'Ghi lý do xóa thông tin (ví dụ: khách yêu cầu ngày …).');
  return db.transaction(async (tx) => {
    const [old] = await tx.select().from(customers).where(eq(customers.id, id)).for('update');
    if (!old || old.companyId !== (await companyOf(tx, branchId))) throw new DomainError('NOT_FOUND', 'Không tìm thấy khách.', 404);
    const org = old.customerType === 'Tổ chức' && !!old.taxCode;
    const set = {
      name: org ? old.name : `Khách đã xóa thông tin (${old.code ?? 'không mã'})`,
      phone: null, subPhone: null, idNo: null, birthDate: null, gender: null, email: null,
      address: null, province: null, ward: null, area: null, facebook: null, note: null,
      ...(org ? {} : { taxCode: null, companyName: null }),
    };
    await tx.update(customers).set(set).where(eq(customers.id, id));
    const cleared = Object.keys(set).filter((k) => (old as Record<string, unknown>)[k] != null && k !== 'name');
    await audit(tx, { actor, action: 'anonymize', entity: 'customers', entityId: id, after: { cleared, reason: reason.trim() } });
    return { id, cleared };
  });
}
