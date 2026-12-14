/**
 * W47 (anh dặn 14/12/2026) — trả góp.
 * - Đơn xe trả góp: khi giao xe, phần `finance_amount` ghi Nợ `ar_finance` (đối tác = đơn vị trả góp) thay cho nợ khách (xem vehicle-sale.service).
 * - Đơn vị trả góp chuyển khoản (một lần có thể gộp nhiều xe): phiếu TG — Nợ ngân hàng / Có `ar_finance` từng xe; dòng chuyển khoản
 *   vào ca người ghi như mọi khoản thu chuyển khoản (mã giao dịch không dùng lại được, đối chiếu sao kê được).
 * - Hủy phiếu ghi nhầm = chứng từ đảo, chỉ khi chưa khớp sao kê.
 * Còn nợ từng xe = finance_amount − tiền đã chia vào xe (phiếu chưa hủy). Chỉ chia vào xe đã giao (lúc đó mới ghi công nợ).
 */
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { financeCompanies, financeReceiptLines, financeReceipts, payments, vehicleSales, type Db, type Tx } from '@vin/db';
import { Decimal, money, vnDay, type FinanceReceiptIn } from '@vin/shared';
import { DomainError } from '../../../common/domain-error.js';
import { assertNotMethodFixed, companyOfBranch, recordPayments } from '../../cash/index.js';
import type { MoneyLine, PostingEngine } from '../../ledger/index.js';
import { hasBranchPermission } from '../../approvals/index.js';
import { audit } from '../../platform/index.js';

type Q = Db | Tx;

/** Đơn vị trả góp của công ty (dùng khi chọn trên đơn xe). `forNew` = phải còn dùng. */
export async function financeCompanyOf(q: Q, branchId: string, id: string, forNew = true) {
  const companyId = await companyOfBranch(q, branchId);
  const [f] = await q.select().from(financeCompanies).where(eq(financeCompanies.id, id));
  if (!f || f.companyId !== companyId) throw new DomainError('FINANCE_COMPANY_NOT_FOUND', 'Không tìm thấy đơn vị trả góp.', 404);
  if (forNew && !f.active) throw new DomainError('FINANCE_COMPANY_INACTIVE', `Đơn vị trả góp ${f.name} đã ngừng dùng.`);
  return f;
}

export async function listFinanceCompanies(q: Q, branchId: string, activeOnly = false) {
  const companyId = await companyOfBranch(q, branchId);
  const rows = await q
    .select()
    .from(financeCompanies)
    .where(and(eq(financeCompanies.companyId, companyId), activeOnly ? eq(financeCompanies.active, true) : undefined))
    .orderBy(sql`${financeCompanies.active} desc`, asc(financeCompanies.name));
  return rows.map((r) => ({ id: r.id, name: r.name, phone: r.phone, note: r.note, active: r.active }));
}

export async function saveFinanceCompany(db: Db, p: { branchId: string; id?: string; actor: string; dto: { name: string; phone?: string; note?: string; active: boolean } }) {
  return db.transaction(async (tx) => {
    const companyId = await companyOfBranch(tx, p.branchId);
    const v = { name: p.dto.name.trim().replace(/\s+/g, ' '), phone: p.dto.phone?.trim() || null, note: p.dto.note?.trim() || null, active: p.dto.active };
    const [dup] = await tx
      .select({ id: financeCompanies.id })
      .from(financeCompanies)
      .where(and(eq(financeCompanies.companyId, companyId), sql`lower(${financeCompanies.name}) = lower(${v.name})`, p.id ? sql`${financeCompanies.id} <> ${p.id}` : undefined));
    if (dup) throw new DomainError('FINANCE_COMPANY_TAKEN', `Đã có đơn vị trả góp tên "${v.name}".`, 409);
    let id = p.id;
    let before = null;
    if (id) {
      const [old] = await tx.select().from(financeCompanies).where(eq(financeCompanies.id, id)).for('update');
      if (!old || old.companyId !== companyId) throw new DomainError('FINANCE_COMPANY_NOT_FOUND', 'Không tìm thấy đơn vị trả góp.', 404);
      before = { name: old.name, phone: old.phone, note: old.note, active: old.active };
      await tx.update(financeCompanies).set(v).where(eq(financeCompanies.id, id));
    } else {
      id = (await tx.insert(financeCompanies).values({ companyId, ...v }).returning())[0]!.id;
    }
    await audit(tx, { actor: p.actor, action: p.id ? 'update' : 'create', entity: 'finance_companies', entityId: id, before, after: v });
    return { id, ...v };
  });
}

/** Tiền đã chia vào từng đơn xe (phiếu chưa hủy). */
const collectedSql = sql`coalesce((select sum(l.amount) from finance_receipt_lines l join finance_receipts r on r.id = l.receipt_id join documents d on d.id = r.doc_id
  where l.vehicle_sale_id = v.id and d.status = 'posted'), 0)`;

export interface FinanceSaleRow {
  id: string;
  financeCompanyId: string;
  customerName: string;
  vin: string | null;
  productCode: string;
  contractNo: string | null;
  status: string;
  total: string;
  financeAmount: string;
  collected: string;
  remaining: string;
  deliveredAt: Date | null;
  ageDays: number | null;
}

/** Đơn xe trả góp của chi nhánh (chưa hủy): số tiền trả góp, đã về, còn nợ. `openOnly` = còn nợ hoặc chưa giao. */
export async function financeSales(q: Q, branchId: string, opts: { financeCompanyId?: string; openOnly?: boolean; now: Date }): Promise<FinanceSaleRow[]> {
  const rows = await q.execute<{ id: string; fc: string; name: string; vin: string | null; product_code: string; contract: string | null; status: string; total: string; fin: string; got: string; delivered_at: Date | null }>(sql`
    select v.id, v.finance_company_id fc, c.name, v.vin, v.product_code, v.finance_contract_no contract, v.status::text status, v.total::text total,
      v.finance_amount::text fin, ${collectedSql}::text got, v.delivered_at
    from vehicle_sales v join customers c on c.id = v.customer_id
    where v.branch_id = ${branchId} and v.payment_mode = 'installment' and v.status <> 'cancelled'
      ${opts.financeCompanyId ? sql`and v.finance_company_id = ${opts.financeCompanyId}` : sql``}
    order by v.delivered_at nulls last, v.created_at`);
  return rows.rows
    .map((r) => {
      const rest = new Decimal(r.fin).minus(r.got);
      return {
        id: r.id,
        financeCompanyId: r.fc,
        customerName: r.name,
        vin: r.vin,
        productCode: r.product_code,
        contractNo: r.contract,
        status: r.status,
        total: r.total,
        financeAmount: r.fin,
        collected: r.got,
        remaining: rest.toFixed(0),
        deliveredAt: r.delivered_at,
        ageDays: r.delivered_at ? Math.floor((opts.now.getTime() - new Date(r.delivered_at).getTime()) / 86_400_000) : null,
      };
    })
    .filter((r) => !opts.openOnly || r.status !== 'delivered' || new Decimal(r.remaining).gt(0));
}

/** Tổng công nợ từng đơn vị trả góp ở chi nhánh: đang nợ (xe đã giao), chờ giao xe, đã về; số xe; xe nợ lâu nhất. */
export async function financeSummary(q: Q, branchId: string, now: Date) {
  const companies = await listFinanceCompanies(q, branchId);
  const sales = await financeSales(q, branchId, { now });
  // Sổ tiền: số dư ar_finance từng đơn vị (để so với số tính từ đơn: hai số phải bằng nhau).
  const book = await q.execute<{ partner: string; s: string }>(sql`
    select partner, sum(amount)::text s from money_ledger where branch_id = ${branchId} and account = 'ar_finance' group by partner`);
  const bookBy = new Map(book.rows.map((r) => [r.partner, r.s]));
  return companies
    .map((c) => {
      const mine = sales.filter((s) => s.financeCompanyId === c.id);
      const delivered = mine.filter((s) => s.status === 'delivered');
      const owing = delivered.filter((s) => new Decimal(s.remaining).gt(0));
      return {
        ...c,
        owed: owing.reduce((a, s) => a.plus(s.remaining), new Decimal(0)).toFixed(0),
        owedCount: owing.length,
        pending: mine.filter((s) => s.status !== 'delivered').reduce((a, s) => a.plus(s.financeAmount), new Decimal(0)).toFixed(0),
        pendingCount: mine.filter((s) => s.status !== 'delivered').length,
        collected: mine.reduce((a, s) => a.plus(s.collected), new Decimal(0)).toFixed(0),
        oldestDays: owing.reduce<number | null>((a, s) => (s.ageDays !== null && (a === null || s.ageDays > a) ? s.ageDays : a), null),
        bookBalance: new Decimal(bookBy.get(c.id) ?? '0').toFixed(0),
      };
    })
    .filter((c) => c.active || c.owedCount > 0 || c.pendingCount > 0 || new Decimal(c.collected).gt(0));
}

/** Phiếu tiền về (mới nhất trước), kèm từng xe. */
export async function listFinanceReceipts(q: Q, branchId: string, opts: { financeCompanyId?: string; limit?: number }) {
  const rows = await q.execute<{ id: string; fc: string; fc_name: string; amount: string; bank_ref: string; received_on: string; note: string | null; doc_no: string; status: string; created_at: Date; by: string | null; account: string | null; reconciled: boolean }>(sql`
    select r.id, r.finance_company_id fc, f.name fc_name, r.amount::text amount, r.bank_ref, to_char(r.received_on, 'YYYY-MM-DD') received_on, r.note,
      d.doc_no, d.status::text status, r.created_at, u.full_name by,
      (select a.bank_name || ' ' || a.account_no from bank_accounts a join payments p on p.bank_account_id = a.id where p.doc_id = r.doc_id limit 1) account,
      exists (select 1 from payments p where p.doc_id = r.doc_id and p.reconciled_at is not null) reconciled
    from finance_receipts r join finance_companies f on f.id = r.finance_company_id join documents d on d.id = r.doc_id left join users u on u.id = r.created_by
    where r.branch_id = ${branchId} ${opts.financeCompanyId ? sql`and r.finance_company_id = ${opts.financeCompanyId}` : sql``}
    order by r.received_on desc, r.created_at desc limit ${opts.limit ?? 200}`);
  const ids = rows.rows.map((r) => r.id);
  const lines = ids.length
    ? (
        await q.execute<{ receipt_id: string; sale_id: string; amount: string; vin: string | null; name: string; product_code: string; contract: string | null }>(sql`
        select l.receipt_id, l.vehicle_sale_id sale_id, l.amount::text amount, v.vin, c.name, v.product_code, v.finance_contract_no contract
        from finance_receipt_lines l join vehicle_sales v on v.id = l.vehicle_sale_id join customers c on c.id = v.customer_id
        where l.receipt_id in (${sql.join(ids.map((i) => sql`${i}`), sql`, `)}) order by v.vin`)
      ).rows
    : [];
  return rows.rows.map((r) => ({
    id: r.id,
    financeCompanyId: r.fc,
    financeCompanyName: r.fc_name,
    amount: r.amount,
    bankRef: r.bank_ref,
    receivedOn: r.received_on,
    note: r.note,
    docNo: r.doc_no,
    cancelled: r.status === 'cancelled',
    reconciled: r.reconciled,
    bankAccount: r.account,
    createdAt: r.created_at,
    createdBy: r.by,
    lines: lines.filter((l) => l.receipt_id === r.id).map((l) => ({ vehicleSaleId: l.sale_id, amount: l.amount, vin: l.vin, customerName: l.name, productCode: l.product_code, contractNo: l.contract })),
  }));
}

/** Ghi tiền đơn vị trả góp chuyển về, chia vào từng xe. Gửi lại cùng khóa → trả phiếu cũ. */
export async function recordFinanceReceipt(db: Db, engine: PostingEngine, p: { key: string; branchId: string; userId: string; actor: string; dto: FinanceReceiptIn; now: Date }) {
  return db.transaction(async (tx) => {
    const replay = async () => {
      const [old] = await tx.select().from(financeReceipts).where(eq(financeReceipts.id, p.key));
      if (!old) return null;
      if (old.branchId !== p.branchId || old.financeCompanyId !== p.dto.financeCompanyId || !new Decimal(old.amount).eq(p.dto.amount))
        throw new DomainError('IDEMPOTENCY_CONFLICT', 'Lần bấm trước đã ghi một phiếu khác với khóa này. Tải lại trang rồi xem phiếu vừa ghi.', 409);
      // QA 14/12 vòng 2 (lỗi 4): cùng số tiền nhưng đã sửa mã giao dịch hoặc cách chia tiền vào từng xe sau khi rớt mạng → báo,
      // không trả "đã ghi" (phiếu đã ghi theo cách chia cũ: xe trên màn và xe trên sổ khác nhau).
      const had = await tx.select({ id: financeReceiptLines.vehicleSaleId, amount: financeReceiptLines.amount }).from(financeReceiptLines).where(eq(financeReceiptLines.receiptId, old.id));
      const sig = (xs: { id: string; amount: string }[]) => xs.map((x) => `${x.id}:${new Decimal(x.amount).toFixed(0)}`).sort().join('|');
      // QA 14/12 vòng 6 (lỗi 2): cả tài khoản nhận và ngày tiền về (đổi tài khoản → tiền nằm sai tài khoản, sao kê không khớp).
      if ((old.bankAccountId ?? null) !== (p.dto.bankAccountId ?? null) || old.receivedOn !== p.dto.receivedOn)
        throw new DomainError('IDEMPOTENCY_CONFLICT', 'Lần bấm trước đã ghi phiếu này vào tài khoản / ngày tiền về khác. Tải lại trang, xem phiếu vừa ghi: sai thì hủy phiếu rồi ghi lại.', 409);
      if (old.bankRef !== p.dto.bankRef.trim() || sig(had) !== sig(p.dto.lines.map((l) => ({ id: l.vehicleSaleId, amount: l.amount }))))
        throw new DomainError('IDEMPOTENCY_CONFLICT', 'Lần bấm trước đã ghi phiếu này với mã giao dịch / cách chia vào xe khác. Tải lại trang, xem phiếu vừa ghi: sai thì hủy phiếu rồi ghi lại.', 409);
      const [d] = (await tx.execute<{ doc_no: string }>(sql`select doc_no from documents where id = ${old.docId}`)).rows;
      return { id: old.id, docNo: d!.doc_no, duplicate: true };
    };
    const before = await replay();
    if (before) return before;
    const fc = await financeCompanyOf(tx, p.branchId, p.dto.financeCompanyId, false);
    // Cùng một đơn vị trả góp ở chi nhánh: ghi lần lượt (hai người cùng chia tiền vào một xe không vượt số còn nợ).
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'finance:' + p.branchId + ':' + fc.id}))`);
    // Kiểm tra 14/12 (vòng 19, lỗi 2): hai lần bấm cùng lúc: lần sau chờ khóa xong phải xem lại (trước: lần sau báo lỗi máy chủ vì trùng mã phiếu).
    const after = await replay();
    if (after) return after;
    const today = vnDay(p.now);
    if (p.dto.receivedOn > today || p.dto.receivedOn < vnDay(new Date(p.now.getTime() - 92 * 86_400_000)))
      throw new DomainError('FINANCE_DATE', 'Ngày tiền về không được sau hôm nay hay cũ hơn 3 tháng.');
    const lk = await tx.execute<{ until: string | null }>(sql`select to_char(c.books_locked_until, 'YYYY-MM-DD') until from branches b join companies c on c.id = b.company_id where b.id = ${p.branchId}`);
    const until = lk.rows[0]?.until;
    if (until && p.dto.receivedOn <= until) throw new DomainError('BOOKS_LOCKED', `Đã khóa sổ đến hết ngày ${until.split('-').reverse().join('/')}: không ghi tiền về ngày ${p.dto.receivedOn.split('-').reverse().join('/')}.`, 409);

    const amount = money(p.dto.amount);
    const ids = p.dto.lines.map((l) => l.vehicleSaleId);
    if (new Set(ids).size !== ids.length) throw new DomainError('FINANCE_LINE_DUPLICATE', 'Một xe chỉ ghi một dòng trong phiếu.');
    const sum = p.dto.lines.reduce((a, l) => a.plus(money(l.amount)), new Decimal(0));
    if (!sum.eq(amount)) throw new DomainError('FINANCE_SPLIT_MISMATCH', `Tổng tiền chia cho các xe ${sum.toFixed(0)}đ phải bằng số tiền về ${amount.toFixed(0)}đ.`);
    // Kiểm tra 14/12 (vòng 18, lỗi 3): khóa các đơn xe trong phiếu trước khi đọc trạng thái. "Nhận lại xe" khóa đơn rồi mới kiểm tiền trả góp đã về;
    // không khóa ở đây thì hai việc chạy cùng lúc đều qua: xe đã về kho, công nợ đã đảo mà vẫn ghi tiền về (sổ đơn vị trả góp thành âm).
    await tx.select({ id: vehicleSales.id }).from(vehicleSales).where(and(eq(vehicleSales.branchId, p.branchId), inArray(vehicleSales.id, ids))).orderBy(asc(vehicleSales.id)).for('update');
    const open = new Map((await financeSales(tx, p.branchId, { financeCompanyId: fc.id, now: p.now })).map((s) => [s.id, s]));
    const lines: MoneyLine[] = [];
    for (const l of p.dto.lines) {
      const s = open.get(l.vehicleSaleId);
      if (!s) throw new DomainError('FINANCE_SALE_NOT_FOUND', `Có xe trong phiếu không phải đơn trả góp qua ${fc.name} ở chi nhánh này.`);
      if (s.status !== 'delivered') throw new DomainError('FINANCE_SALE_NOT_DELIVERED', `Đơn của ${s.customerName} chưa giao xe: chưa có công nợ trả góp để trừ. Giao xe trước rồi ghi tiền về.`);
      if (money(l.amount).gt(s.remaining)) throw new DomainError('FINANCE_OVER_REMAINING', `Xe ${s.vin} (${s.customerName}) chỉ còn ${new Decimal(s.remaining).toFixed(0)}đ trả góp chưa về.`);
      lines.push({ account: 'ar_finance', partner: fc.id, amount: money(l.amount).neg(), dmsRef: s.vin ?? undefined, memo: `${fc.name} trả góp xe ${s.vin ?? ''} (${s.customerName})` });
    }
    lines.push({ account: 'bank', amount, memo: `${fc.name} chuyển tiền trả góp (${p.dto.bankRef})` });
    const doc = await engine.post(
      { id: p.key, docType: 'TG', branchId: p.branchId, createdBy: p.userId, stock: [], money: lines, payload: { financeCompanyId: fc.id, bankRef: p.dto.bankRef, receivedOn: p.dto.receivedOn } },
      tx,
    );
    // Chứng từ với khóa này đã có mà không có phiếu tiền về tương ứng: không coi là đã ghi.
    if (doc.duplicate) throw new DomainError('IDEMPOTENCY_CONFLICT', 'Khóa gửi trùng đã dùng cho chứng từ khác', 409);
    await tx.insert(financeReceipts).values({
      id: p.key,
      branchId: p.branchId,
      financeCompanyId: fc.id,
      amount: amount.toFixed(0),
      bankRef: p.dto.bankRef.trim(),
      bankAccountId: p.dto.bankAccountId ?? null,
      receivedOn: p.dto.receivedOn,
      note: p.dto.note?.trim() || null,
      docId: doc.doc.id,
      createdBy: p.userId,
      createdAt: p.now,
    });
    await tx.insert(financeReceiptLines).values(p.dto.lines.map((l) => ({ receiptId: p.key, vehicleSaleId: l.vehicleSaleId, amount: money(l.amount).toFixed(0) })));
    await recordPayments(tx, {
      branchId: p.branchId,
      userId: p.userId,
      docId: doc.doc.id,
      rows: [{ direction: 'in', method: 'bank', amount, source: 'finance_payment', refId: p.key, partyName: fc.name, note: `${fc.name} chuyển tiền trả góp ${p.dto.lines.length} xe`, bankRef: p.dto.bankRef, bankAccountId: p.dto.bankAccountId }],
    });
    await audit(tx, { actor: p.actor, action: 'finance_receipt', entity: 'finance_receipts', entityId: p.key, after: { docNo: doc.doc.docNo, financeCompany: fc.name, amount: amount.toFixed(0), bankRef: p.dto.bankRef, lines: p.dto.lines } });
    return { id: p.key, docNo: doc.doc.docNo, duplicate: false };
  });
}

/** Hủy phiếu tiền về ghi nhầm (chứng từ đảo). Đã khớp sao kê thì không hủy. */
export async function cancelFinanceReceipt(db: Db, engine: PostingEngine, p: { key: string; id: string; branchId: string; userId: string; actor: string; reason: string }) {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'bank-reconcile:' + p.branchId}))`);
    const [r] = await tx.select().from(financeReceipts).where(eq(financeReceipts.id, p.id));
    if (!r || r.branchId !== p.branchId) throw new DomainError('NOT_FOUND', 'Không tìm thấy phiếu tiền trả góp.', 404);
    // Kiểm tra 14/12 (QA lỗi 6): hủy phiếu tiền về làm xe "còn nợ" lại và tiền ngân hàng trên sổ giảm (như phiếu thu bị hủy, V7.1):
    // người ghi phiếu không tự hủy (trừ chủ đại lý).
    if (r.createdBy === p.userId && !(await hasBranchPermission(tx, p.userId, p.branchId, 'approve.owner')))
      throw new DomainError('FINANCE_CANCEL_SELF', 'Không tự hủy phiếu tiền trả góp mình ghi. Nhờ quản lý khác hoặc chủ đại lý hủy.', 403);
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'finance:' + p.branchId + ':' + r.financeCompanyId}))`);
    const rev = await engine.cancel({ id: p.key, docId: r.docId, reason: p.reason, by: p.userId }, tx);
    if (rev.duplicate) return { docNo: rev.doc.docNo, duplicate: true };
    const rows = await tx.select().from(payments).where(eq(payments.docId, r.docId));
    await assertNotMethodFixed(tx, rows, 'Ghi phiếu mới để điều chỉnh.');
    if (rows.some((x) => x.reconciledAt)) throw new DomainError('PAYMENT_RECONCILED', 'Phiếu đã khớp sao kê ngân hàng, không hủy được.');
    await recordPayments(tx, {
      branchId: p.branchId,
      userId: p.userId,
      docId: rev.doc.id,
      rows: rows.map((x) => ({ direction: x.direction === 'in' ? 'out' : 'in', method: x.method, amount: new Decimal(x.amount), source: 'cancel', refId: r.docId, note: p.reason, bankRef: x.bankRef ?? undefined, bankAccountId: x.bankAccountId ?? undefined })),
    });
    await audit(tx, { actor: p.actor, action: 'cancel', entity: 'finance_receipts', entityId: r.id, after: { status: 'cancelled', reversal: rev.doc.docNo, reason: p.reason } });
    return { docNo: rev.doc.docNo, duplicate: false };
  });
}

/** Tiền trả góp đã về của một đơn (phiếu chưa hủy): chặn nhận lại xe / đổi trả góp khi đã có tiền về. */
export async function financeCollectedFor(q: Q, saleId: string) {
  const r = await q.execute<{ s: string }>(sql`select ${collectedSql}::text s from vehicle_sales v where v.id = ${saleId}`);
  return new Decimal(r.rows[0]?.s ?? '0');
}
