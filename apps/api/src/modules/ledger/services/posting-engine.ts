/**
 * Bộ ghi sổ (T01). CHỈ ở đây ghi `documents`, `stock_ledger`, `money_ledger` (00 mục 5).
 * - Chống gửi trùng: id chứng từ = Idempotency-Key; gửi lại cùng khóa → trả chứng từ cũ.
 * - Hủy = chứng từ đảo tại thời điểm hủy, có lý do; chứng từ gốc chuyển `cancelled`. Không xóa.
 * - Một số khung/serial chỉ ở kho tối đa một lần (khóa theo serial trong giao dịch).
 */
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { branches, docCounters, documents, moneyLedger, stockLedger, warehouses, type Db, type Tx } from '@vin/db';
import { Decimal, REVERSAL_SUFFIX, vnDay } from '@vin/shared';
import { DomainError } from '../../../common/domain-error.js';
import { audit } from '../../platform/index.js';
import { reversePlan, validatePlan, type PostingPlan } from './plan.js';

export interface PostCommand extends PostingPlan {
  /** Idempotency-Key (uuid) = id chứng từ. */
  id: string;
  docType: string;
  branchId: string;
  createdBy: string | null;
  /** Mặc định: lúc ghi. Chưa cho chen chứng từ vào quá khứ (cần bộ tính lại giá vốn). */
  payload?: unknown;
}

export interface CancelCommand {
  /** Idempotency-Key của lệnh hủy = id chứng từ đảo. */
  id: string;
  docId: string;
  reason: string;
  by: string | null;
}

type Doc = typeof documents.$inferSelect;

export interface PostResult {
  doc: Doc;
  duplicate: boolean;
}

export class PostingEngine {
  constructor(
    private readonly db: Db,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  /** Ghi một chứng từ. Gọi trong giao dịch có sẵn (`tx`) hoặc tự mở giao dịch. */
  async post(cmd: PostCommand, tx?: Tx): Promise<PostResult> {
    validatePlan(cmd);
    return tx ? this.postIn(tx, cmd) : this.db.transaction((t) => this.postIn(t, cmd));
  }

  async cancel(cmd: CancelCommand, tx?: Tx): Promise<PostResult> {
    if (!cmd.reason?.trim()) throw new DomainError('VALIDATION_FAILED', 'Cần ghi lý do hủy');
    return tx ? this.cancelIn(tx, cmd) : this.db.transaction((t) => this.cancelIn(t, cmd));
  }

  // ------------------------------------------------------------------

  private async existing(tx: Tx, id: string): Promise<Doc | undefined> {
    return tx.query.documents.findFirst({ where: eq(documents.id, id) });
  }

  private async postIn(tx: Tx, cmd: PostCommand): Promise<PostResult> {
    // Khóa theo khóa gửi trùng: hai lần bấm cùng lúc chờ nhau.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'doc:' + cmd.id}))`);
    const old = await this.existing(tx, cmd.id);
    if (old) {
      // Kiểm tra 14/12 (vòng 19, lỗi 1): chứng từ ĐẢO mang cùng loại với chứng từ gốc và có id = khóa của lần hủy. Gửi lệnh ghi mới
      // bằng chính khóa đó thì trước đây trả "trùng" (không ghi sổ) mà nơi gọi vẫn lưu phiếu của mình như đã ghi. Lệnh ghi không bao giờ trùng với chứng từ đảo.
      if (old.docType !== cmd.docType || old.branchId !== cmd.branchId || old.reversesId) {
        throw new DomainError('IDEMPOTENCY_CONFLICT', 'Khóa gửi trùng đã dùng cho chứng từ khác', 409);
      }
      // W43 (Gemini H4): khóa của chứng từ ĐÃ HỦY (mở lại lệnh / đợt claim rồi đóng lại trên cùng màn hình) không trả
      // "trùng": nơi gọi sẽ tưởng đã ghi sổ mà thật ra chứng từ đã bị đảo → mất doanh thu, công nợ.
      if (old.status === 'cancelled') throw new DomainError('DOC_KEY_CANCELLED', 'Phiếu gửi lần trước đã bị hủy. Tải lại trang rồi làm lại.', 409);
      return { doc: old, duplicate: true };
    }
    const now = this.clock();
    await this.assertOpen(tx, cmd.branchId, now, 'ghi');
    const docNo = await this.nextDocNo(tx, cmd.branchId, cmd.docType, now);
    const [doc] = await tx
      .insert(documents)
      .values({ id: cmd.id, docType: cmd.docType, docNo, branchId: cmd.branchId, txnTime: now, createdBy: cmd.createdBy, payload: (cmd.payload ?? null) as object | null })
      .returning();
    await this.writeLines(tx, doc!, cmd);
    await audit(tx, { actor: cmd.createdBy ?? 'hệ thống', action: 'post', entity: 'documents', entityId: doc!.id, after: { docNo, docType: cmd.docType } });
    return { doc: doc!, duplicate: false };
  }

  private async cancelIn(tx: Tx, cmd: CancelCommand): Promise<PostResult> {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'doc:' + cmd.id}))`);
    const old = await this.existing(tx, cmd.id);
    if (old) {
      if (old.reversesId !== cmd.docId) throw new DomainError('IDEMPOTENCY_CONFLICT', 'Khóa gửi trùng đã dùng cho chứng từ khác', 409);
      return { doc: old, duplicate: true };
    }
    const [orig] = await tx.select().from(documents).where(eq(documents.id, cmd.docId)).for('update');
    if (!orig) throw new DomainError('NOT_FOUND', 'Không tìm thấy chứng từ', 404);
    if (orig.reversesId) throw new DomainError('DOC_IS_REVERSAL', 'Không hủy được chứng từ đảo');
    if (orig.status === 'cancelled') throw new DomainError('DOC_ALREADY_CANCELLED', `Chứng từ ${orig.docNo} đã hủy rồi`);
    await this.assertOpen(tx, orig.branchId, orig.txnTime, 'hủy', orig.docNo);

    const stock = await tx.select().from(stockLedger).where(eq(stockLedger.docId, orig.id)).orderBy(stockLedger.lineNo);
    const money = await tx.select().from(moneyLedger).where(eq(moneyLedger.docId, orig.id)).orderBy(moneyLedger.lineNo);
    const plan = reversePlan({
      stock: stock.map((l) => ({ warehouseId: l.warehouseId, locationId: l.locationId, itemKind: l.itemKind, productCode: l.productCode, serial: l.serial, qty: new Decimal(l.qty), value: new Decimal(l.value) })),
      money: money.map((l) => ({ account: l.account, partner: l.partner, amount: new Decimal(l.amount), dmsRef: l.dmsRef, memo: l.memo, branchId: l.branchId })),
    });

    // Xuất trước, nhập sau: đảo một phiếu chuyển xe không làm cùng số khung có 2 lần trong kho giữa chừng.
    plan.stock.sort((a, b) => Number(a.qty.isNeg() ? 0 : 1) - Number(b.qty.isNeg() ? 0 : 1));

    const now = this.clock();
    const [rev] = await tx
      .insert(documents)
      .values({ id: cmd.id, docType: orig.docType, docNo: orig.docNo + REVERSAL_SUFFIX, branchId: orig.branchId, txnTime: now, createdBy: cmd.by, reason: cmd.reason.trim(), reversesId: orig.id })
      .returning();
    await this.writeLines(tx, rev!, plan);
    await tx.update(documents).set({ status: 'cancelled' }).where(eq(documents.id, orig.id));
    await audit(tx, { actor: cmd.by ?? 'hệ thống', action: 'cancel', entity: 'documents', entityId: orig.id, before: { status: 'posted' }, after: { status: 'cancelled', reason: cmd.reason, reversalId: rev!.id } });
    return { doc: rev!, duplicate: false };
  }

  /** W41: khóa sổ: chứng từ có ngày (giờ VN) đến hết ngày khóa sổ của công ty thì không ghi, không hủy được, kể cả chủ đại lý. */
  private async assertOpen(tx: Tx, branchId: string, at: Date, verb: 'ghi' | 'hủy', docNo?: string) {
    const r = await tx.execute<{ until: string | null }>(sql`select to_char(c.books_locked_until, 'YYYY-MM-DD') until from branches b join companies c on c.id = b.company_id where b.id = ${branchId}`);
    const until = r.rows[0]?.until;
    const day = vnDay(at);
    if (until && day <= until) {
      const d = (x: string) => x.split('-').reverse().join('/');
      throw new DomainError('BOOKS_LOCKED', `Đã khóa sổ đến hết ngày ${d(until)}: không ${verb} được ${docNo ? `chứng từ ${docNo} ` : 'chứng từ '}ngày ${d(day)}.`, 409);
    }
  }

  private async writeLines(tx: Tx, doc: Doc, plan: PostingPlan) {
    // Dòng sổ kho mang chi nhánh của KHO (chuyển kho khác chi nhánh: một chứng từ, hai chi nhánh).
    const whIds = [...new Set(plan.stock.map((l) => l.warehouseId))];
    const whs = whIds.length ? await tx.select({ id: warehouses.id, branchId: warehouses.branchId }).from(warehouses).where(inArray(warehouses.id, whIds)) : [];
    const whBranch = new Map(whs.map((w) => [w.id, w.branchId]));
    let i = 0;
    for (const l of plan.stock) {
      i++;
      const branchId = whBranch.get(l.warehouseId);
      if (!branchId) throw new DomainError('WAREHOUSE_UNKNOWN', `Dòng kho ${i}: không tìm thấy kho`);
      if (l.serial) await this.checkSerial(tx, l.serial, l.qty, l.warehouseId, l.productCode);
      await tx.insert(stockLedger).values({
        docId: doc.id,
        lineNo: i,
        branchId,
        warehouseId: l.warehouseId,
        locationId: l.locationId ?? null,
        itemKind: l.itemKind,
        productCode: l.productCode,
        serial: l.serial ?? null,
        qty: l.qty.toString(),
        value: l.value.toFixed(0),
        txnTime: doc.txnTime,
      });
    }
    // Hàng theo số lượng: sau khi ghi, tồn từng mã ở kho có dòng xuất không được âm (chặn hai người cùng bán món cuối).
    const outs = [...new Set(plan.stock.filter((l) => !l.serial && l.qty.isNeg()).map((l) => `${l.warehouseId}|${l.productCode}`))].sort();
    for (const k of outs) {
      const [warehouseId, productCode] = k.split('|') as [string, string];
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'stock:' + warehouseId + ':' + productCode}))`);
      const [r] = await tx
        .select({ s: sql<string>`coalesce(sum(${stockLedger.qty}), 0)` })
        .from(stockLedger)
        .where(and(eq(stockLedger.warehouseId, warehouseId), eq(stockLedger.productCode, productCode), isNull(stockLedger.serial)));
      if (new Decimal(r!.s).isNeg()) throw new DomainError('STOCK_NOT_ENOUGH', `Mã ${productCode}: trong kho không đủ để xuất (còn ${new Decimal(r!.s).plus(plan.stock.filter((l) => !l.serial && l.warehouseId === warehouseId && l.productCode === productCode).reduce((a, l) => a.minus(l.qty), new Decimal(0))).toString()}).`);
    }
    i = 0;
    for (const l of plan.money) {
      i++;
      await tx.insert(moneyLedger).values({
        docId: doc.id,
        lineNo: i,
        branchId: l.branchId ?? doc.branchId,
        account: l.account,
        partner: l.partner ?? null,
        amount: l.amount.toFixed(0),
        dmsRef: l.dmsRef ?? null,
        memo: l.memo ?? null,
        txnTime: doc.txnTime,
      });
    }
  }

  /** Số khung/serial: tồn trên toàn hệ thống sau khi ghi phải là 0 hoặc 1. */
  private async checkSerial(tx: Tx, serial: string, qty: Decimal, warehouseId: string, productCode: string) {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'serial:' + serial}))`);
    const [r] = await tx.select({ s: sql<string>`coalesce(sum(${stockLedger.qty}), 0)` }).from(stockLedger).where(eq(stockLedger.serial, serial));
    const after = new Decimal(r!.s).plus(qty);
    if (after.gt(1)) throw new DomainError('SERIAL_IN_STOCK', `${serial} đã có trong kho, không nhập lần nữa`);
    if (after.lt(0)) throw new DomainError('SERIAL_NOT_IN_STOCK', `${serial} không có trong kho để xuất`);
    // W40 (Gemini vòng 6): xuất số khung phải đúng kho đang giữ và đúng mã hàng (không xuất xe đang ở chi nhánh / kho khác).
    if (qty.isNeg()) {
      const [w] = await tx
        .select({ s: sql<string>`coalesce(sum(${stockLedger.qty}), 0)` })
        .from(stockLedger)
        .where(and(eq(stockLedger.serial, serial), eq(stockLedger.warehouseId, warehouseId), eq(stockLedger.productCode, productCode)));
      if (new Decimal(w!.s).plus(qty).lt(0)) throw new DomainError('SERIAL_NOT_IN_WAREHOUSE', `${serial} không nằm ở kho này với mã ${productCode}: kiểm lại kho / chi nhánh đang giữ xe`);
    }
  }

  private async nextDocNo(tx: Tx, branchId: string, docType: string, now: Date): Promise<string> {
    const b = await tx.query.branches.findFirst({ where: eq(branches.id, branchId) });
    if (!b) throw new DomainError('NOT_FOUND', 'Không tìm thấy chi nhánh', 404);
    const period = vnDay(now).slice(2, 7).replace('-', ''); // YYMM
    const [c] = await tx
      .insert(docCounters)
      .values({ branchId, docType, period, lastNo: 1 })
      .onConflictDoUpdate({ target: [docCounters.branchId, docCounters.docType, docCounters.period], set: { lastNo: sql`${docCounters.lastNo} + 1` } })
      .returning({ n: docCounters.lastNo });
    // W40 (Gemini vòng 5): chi nhánh chưa có mã đại lý DMS → "PM" + 4 ký tự mã chi nhánh (không in "null", hai chi nhánh không trùng số).
    const code = b.dmsDealerCode ?? `PM${b.id.replace(/-/g, '').slice(0, 4).toUpperCase()}`;
    return `${docType}-${code}-${period}-${String(c!.n).padStart(4, '0')}`;
  }
}

/** Tồn hiện tại theo mã hàng ở một kho (để nghiệp vụ kiểm trước khi xuất). */
export async function stockOnHand(tx: Tx | Db, warehouseId: string, productCode: string): Promise<Decimal> {
  const [r] = await tx
    .select({ s: sql<string>`coalesce(sum(${stockLedger.qty}), 0)` })
    .from(stockLedger)
    .where(and(eq(stockLedger.warehouseId, warehouseId), eq(stockLedger.productCode, productCode)));
  return new Decimal(r!.s);
}
