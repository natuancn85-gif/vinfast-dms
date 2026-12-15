/**
 * Cổng DMS — nấc 1 (QT-00): nhận file DMS, nhận diện, lưu, cập nhật bản sao DMS, tự gắn mã DMS, báo lệch.
 * Không gọi DMS, không ghi gì lên DMS.
 */
import { createHash } from 'node:crypto';
import { and, desc, eq, isNull, ne, or, sql } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import {
  branches,
  dmsDeliveryOrderLines,
  dmsImportBatches,
  dmsImportRows,
  dmsSalesOrders,
  dmsWorkOrderLines,
  dmsWorkOrders,
  dmsWarrantyClaims,
  dmsWcs,
  dmsDcClaims,
  dmsClaimOrders,
  dmsGsmClaims,
  dmsMinmax,
  dmsPartsStock,
  dmsWarehouseScooters,
  dmsPosoLines,
  type Db,
  type Tx,
} from '@vin/db';
import { DetectError, parseDmsFile, screenByCode, SCREENS, XlsxUnsafeError, type Alert, type ParseResult } from '@vin/dms';
import { moneyToDb, parseVersionName } from '@vin/shared';
import type { DmsEventBus } from '../../../common/dms-events.js';

/**
 * Một dòng file DMS đã chuẩn hóa (packages/dms). Cột và kiểu theo từng màn hình trong Từ điển trường, ghi thẳng vào bảng dms_*.
 * W51 vòng 7 (4.13): chỗ duy nhất trong mã chạy thật được dùng any, có lý do.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- kiểu cột theo màn hình DMS, đã kiểm ở bộ chuẩn hóa
type DmsRow = Record<string, any>;

export interface ImportSummary {
  batchId: string;
  /** Đã thả file này trước đó → không nhập lại. */
  duplicate: boolean;
  screen: string | null;
  dmsScreen: string | null;
  dealerCode: string | null;
  rowCount: number;
  errorRows: { rowNo: number; errors: { field: string; message: string }[] }[];
  missingRequired: string[];
  unknownColumns: string[];
  /** Số chứng từ PM vừa được tự gắn mã DMS. */
  linked: number;
  alerts: Alert[];
  /** Câu báo thêm cho người thả file (vòng 12). */
  notices?: string[];
}

/** W40 (Gemini vòng 6): thả lại file không có Mã đại lý (chi nhánh trống) không xóa chi nhánh đã gắn của dòng cũ. */
/**
 * Kiểm tra 13/12 (vòng 5, lỗi 2): file không có Mã đại lý (chi nhánh lấy theo chi nhánh người thả đang chọn, `soft`) thì KHÔNG
 * đổi chi nhánh của dòng đã thuộc chi nhánh khác (thả nhầm file của chi nhánh A khi đang đứng ở B không kéo đơn của A sang B).
 */
const keepBranch = (col: AnyPgColumn, soft = false) => (soft ? sql`coalesce(${col}, excluded.branch_id)` : sql`coalesce(excluded.branch_id, ${col})`);

/** Giờ Việt Nam dd/mm/yyyy hh:mm (cho câu báo file cũ). */
const formatDateTime = (d: Date) => new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(d);

export class DmsImportError extends Error {
  constructor(
    readonly code: 'DMS_FILE_UNKNOWN' | 'DMS_FILE_MISSING_COLUMNS' | 'DMS_FILE_BAD' | 'DMS_BRANCH_UNKNOWN' | 'DMS_BRANCH_MISMATCH' | 'DMS_BRANCH_REQUIRED' | 'DMS_BRANCH_CONFIRM' | 'DMS_FILE_MULTI_DEALER' | 'DMS_FILE_OLDER',
    message: string,
  ) {
    super(message);
    this.name = 'DmsImportError';
  }
}

const keyOf = (...parts: unknown[]) => parts.map((p) => (p == null ? '' : String(p))).join('|');
/**
 * W40 (kiểm toán Gemini vòng 1): file không có cột / ô "STT" mà một chứng từ có 2 dòng cùng mã (VD hàng bán + hàng khuyến mãi)
 * thì khóa dòng trùng → dòng sau ghi đè dòng trước, mất dòng. Lần gặp đầu giữ khóa cũ (tương thích bản sao đã có),
 * lần sau thêm "#2", "#3"… theo thứ tự trong file (nhập lại cùng file ra cùng khóa).
 */
export function lineKeys() {
  const seen = new Map<string, number>();
  return (doc: unknown, lineNo: unknown, key: string) => {
    if (lineNo != null && String(lineNo).trim() !== '') return key;
    const k = `${String(doc)}§${key}`;
    const n = (seen.get(k) ?? 0) + 1;
    seen.set(k, n);
    return n === 1 ? key : `${key}|#${n}`;
  };
}

export class DmsImportService {
  constructor(
    private readonly db: Db,
    private readonly events: DmsEventBus,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  /** File thả gần nhất của chi nhánh (kể cả file chưa gắn chi nhánh do không có Mã đại lý). */
  async recent(branchId: string, limit = 50) {
    const rows = await this.db
      .select({
        id: dmsImportBatches.id,
        screen: dmsImportBatches.screen,
        fileName: dmsImportBatches.fileName,
        status: dmsImportBatches.status,
        rowCount: dmsImportBatches.rowCount,
        errorRowCount: dmsImportBatches.errorRowCount,
        createdAt: dmsImportBatches.createdAt,
      })
      .from(dmsImportBatches)
      .where(or(eq(dmsImportBatches.branchId, branchId), isNull(dmsImportBatches.branchId)))
      .orderBy(desc(dmsImportBatches.createdAt))
      .limit(limit);
    return {
      items: rows.map((r) => ({ ...r, dmsScreen: r.screen ? (screenByCode(r.screen)?.dmsScreen ?? r.screen) : null })),
      screens: SCREENS.map((s) => ({ code: s.code, dmsScreen: s.dmsScreen, schedule: s.schedule })),
    };
  }

  async importFile(fileName: string, buf: Uint8Array, opts: { /** W45: giờ sửa cuối của file trên máy người thả. */ fileModifiedAt?: Date; /** W45: đã xác nhận vẫn thả file cũ hơn. */ confirmOlder?: boolean; uploadedBy?: string; screen?: string; /** Chi nhánh người dùng đang chọn. */ branchId?: string; /** W21: đã xác nhận file không có Mã đại lý là của chi nhánh đang chọn. */ confirmBranch?: boolean } = {}): Promise<ImportSummary> {
    const sha = createHash('sha256').update(buf).digest('hex');
    // Trùng file theo từng chi nhánh (W10b): thả nhầm chi nhánh (file không có cột Mã đại lý) thì vẫn thả lại được ở chi nhánh đúng.
    const same = await this.db.select().from(dmsImportBatches).where(eq(dmsImportBatches.fileSha256, sha));
    const existing = same.find((b) => !opts.branchId || b.branchId === null || b.branchId === opts.branchId);
    if (existing) {
      return {
        batchId: existing.id,
        duplicate: true,
        screen: existing.screen,
        dmsScreen: null,
        dealerCode: null,
        rowCount: existing.rowCount,
        errorRows: [],
        missingRequired: existing.notes?.missingRequired ?? [],
        unknownColumns: existing.notes?.unknownColumns ?? [],
        linked: 0,
        alerts: [],
      };
    }

    let parsed: ParseResult;
    try {
      parsed = await parseDmsFile(fileName, buf, { screen: opts.screen });
    } catch (e) {
      if (e instanceof DetectError) throw new DmsImportError('DMS_FILE_UNKNOWN', e.message);
      if (e instanceof XlsxUnsafeError) throw new DmsImportError('DMS_FILE_BAD', e.message);
      throw e;
    }
    if (parsed.missingRequired.length) {
      throw new DmsImportError(
        'DMS_FILE_MISSING_COLUMNS',
        `File ${parsed.screen.dmsScreen} thiếu cột: ${parsed.missingRequired.join(', ')}. Có thể VinFast đã đổi tên cột — báo người phụ trách phần mềm.`,
      );
    }

    // File có nhiều Mã đại lý (W10b): không gán cả file cho đại lý ở dòng đầu. Riêng Kho Xe máy điện giữ mã đại lý từng xe.
    if (parsed.screen.code !== 'warehouse_scooters') {
      const dealers = [...new Set(parsed.rows.map((r) => r.data.dealerCode).filter((x): x is string => typeof x === 'string' && !!x.trim()).map((x) => x.trim().toUpperCase()))];
      if (dealers.length > 1) throw new DmsImportError('DMS_FILE_MULTI_DEALER', `File có nhiều Mã đại lý (${dealers.join(', ')}). Trên DMS lọc theo từng đại lý rồi xuất từng file.`);
    }

    // eslint-disable-next-line complexity -- nợ kỹ thuật W51 (docs/no-ky-thuat.md)
    return this.db.transaction(async (tx) => {
      // W40 (Gemini vòng 6): hai người / hai tab thả cùng file cùng lúc → người sau chờ, thấy file đã nhận (không ghi hai lần).
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'dms-file:' + sha}))`);
      const again = (await tx.select().from(dmsImportBatches).where(eq(dmsImportBatches.fileSha256, sha))).find((b) => !opts.branchId || b.branchId === null || b.branchId === opts.branchId);
      if (again)
        return { batchId: again.id, duplicate: true, screen: again.screen, dmsScreen: null, dealerCode: null, rowCount: again.rowCount, errorRows: [], missingRequired: again.notes?.missingRequired ?? [], unknownColumns: again.notes?.unknownColumns ?? [], linked: 0, alerts: [] } as ImportSummary;
      // W40 (Gemini vòng 5): file Kho Xe máy điện có xe của nhiều đại lý → thả ở chi nhánh nào có mã trong file thì nhận cho chi nhánh đó
      // (không chỉ chi nhánh của dòng đầu), để chi nhánh thứ hai cũng dọn được xe cũ của mình.
      const chosen = opts.branchId ? await tx.query.branches.findFirst({ where: eq(branches.id, opts.branchId) }) : undefined;
      const inFile =
        parsed.screen.code === 'warehouse_scooters' &&
        !!chosen?.dmsDealerCode &&
        parsed.rows.some((r) => typeof r.data.dealerCode === 'string' && r.data.dealerCode.trim().toUpperCase() === chosen.dmsDealerCode!.toUpperCase());
      const branch = inFile
        ? chosen
        : parsed.dealerCode
        ? await tx.query.branches.findFirst({ where: eq(branches.dmsDealerCode, parsed.dealerCode) })
        : opts.branchId
          ? await tx.query.branches.findFirst({ where: eq(branches.id, opts.branchId) })
          : undefined;
      if (parsed.dealerCode && !branch) {
        throw new DmsImportError('DMS_BRANCH_UNKNOWN', `Mã đại lý ${parsed.dealerCode} chưa gắn với chi nhánh nào trong phần mềm.`);
      }
      if (opts.branchId && branch && branch.id !== opts.branchId) {
        throw new DmsImportError('DMS_BRANCH_MISMATCH', `File này của Mã đại lý ${branch.dmsDealerCode}, khác chi nhánh đang chọn. Đổi chi nhánh rồi thả lại.`);
      }
      // W45 (kiểm tra vòng 5, lỗi 6; anh bảo sửa): file DMS không ghi ngày xuất, nên so giờ sửa cuối của file (trình duyệt gửi kèm)
      // với file cùng màn hình, cùng chi nhánh đã thả trước đó. File cũ hơn thì hỏi lại, không lặng lẽ đè trạng thái mới bằng trạng thái cũ.
      if (opts.fileModifiedAt && !opts.confirmOlder) {
        const [newer] = await tx
          .select({ at: dmsImportBatches.fileModifiedAt, name: dmsImportBatches.fileName })
          .from(dmsImportBatches)
          .where(
            and(
              eq(dmsImportBatches.screen, parsed.screen.code),
              branch ? eq(dmsImportBatches.branchId, branch.id) : isNull(dmsImportBatches.branchId),
              sql`${dmsImportBatches.status} <> 'failed'`,
              sql`${dmsImportBatches.fileModifiedAt} > ${opts.fileModifiedAt.toISOString()}::timestamptz`,
            ),
          )
          .orderBy(desc(dmsImportBatches.fileModifiedAt))
          .limit(1);
        if (newer)
          throw new DmsImportError(
            'DMS_FILE_OLDER',
            `File này (lưu lúc ${formatDateTime(opts.fileModifiedAt)}) cũ hơn file ${parsed.screen.dmsScreen} đã thả trước đó («${newer.name}», lưu lúc ${formatDateTime(newer.at!)}). Thả tiếp thì trạng thái cũ sẽ đè trạng thái mới. Vẫn thả?`,
          );
      }
      const errorRows = parsed.rows.filter((r) => r.errors.length).map((r) => ({ rowNo: r.rowNo, errors: r.errors }));
      const [batch] = await tx
        .insert(dmsImportBatches)
        .values({
          screen: parsed.screen.code,
          branchId: branch?.id ?? null,
          fileName,
          fileSha256: sha,
          status: 'parsed',
          rowCount: parsed.rows.length,
          errorRowCount: errorRows.length,
          notes: { missingRequired: parsed.missingRequired, unknownColumns: parsed.unknownColumns },
          uploadedBy: opts.uploadedBy ?? null,
          fileModifiedAt: opts.fileModifiedAt ?? null,
        })
        .returning({ id: dmsImportBatches.id });
      const batchId = batch!.id;

      for (let i = 0; i < parsed.rows.length; i += 500) {
        await tx.insert(dmsImportRows).values(
          parsed.rows.slice(i, i + 500).map((r) => ({ batchId, rowNo: r.rowNo, raw: r.raw as object, errors: r.errors })),
        );
      }

      const good = parsed.rows.filter((r) => !r.errors.length).map((r) => r.data);
      const ctx = { tx, batchId, branchId: branch?.id ?? null, soft: !inFile && !parsed.dealerCode && !opts.confirmBranch };
      switch (parsed.screen.code) {
        case 'delivery_orders':
          await this.upsertDeliveryLines(ctx, good);
          break;
        case 'sales_orders_scooter':
          await this.upsertSalesOrders(ctx, good);
          break;
        case 'work_orders':
          await this.upsertWorkOrders(ctx, good);
          break;
        case 'work_order_lines':
          await this.upsertWorkOrderLines(ctx, good);
          break;
        case 'warranty_claims':
        case 'wcs':
        case 'claim_dc':
        case 'gsm':
          await this.upsertMoneyClaims(parsed.screen.code, ctx, good);
          break;
        case 'poso':
          await this.upsertPoso(ctx, good);
          break;
        case 'claim_orders':
          await this.upsertClaimOrders(ctx, good);
          break;
        case 'as_parts_stock':
        case 'report_minmax':
        case 'warehouse_scooters':
          if (!ctx.branchId) {
            throw new DmsImportError('DMS_BRANCH_REQUIRED', `File ${parsed.screen.dmsScreen} không có Mã đại lý. Chọn chi nhánh rồi thả lại.`);
          }
          // W21: file thay cả bản DMS của chi nhánh; không có Mã đại lý thì hỏi lại đúng chi nhánh chưa (chọn nhầm sẽ xóa bản của chi nhánh kia).
          if (!parsed.dealerCode && !opts.confirmBranch)
            throw new DmsImportError('DMS_BRANCH_CONFIRM', `File ${parsed.screen.dmsScreen} không có Mã đại lý: sẽ thay toàn bộ bản DMS của chi nhánh ${branch?.name ?? ''}. Đúng là file của chi nhánh này?`);
          await this.replacePartsSnapshot(parsed.screen.code, { ...ctx, branchId: ctx.branchId }, good);
          break;
      }

      // Bộ ghép của các module (xưởng, bán xe, kho...) chạy trong cùng giao dịch: lỗi thì không nhận file.
      const matched = await this.events.emit({ screen: parsed.screen.code, branchId: ctx.branchId, batchId, tx, now: this.clock() });

      return {
        batchId,
        duplicate: false,
        screen: parsed.screen.code,
        dmsScreen: parsed.screen.dmsScreen,
        dealerCode: parsed.dealerCode,
        rowCount: parsed.rows.length,
        errorRows,
        missingRequired: parsed.missingRequired,
        unknownColumns: parsed.unknownColumns,
        linked: matched.linked,
        alerts: matched.alerts,
        notices: matched.notices ?? [],
      };
    });
  }

  // ---------------------------------------------------------------- bản sao DMS

  private async upsertDeliveryLines(c: { tx: Tx; batchId: string; branchId: string | null; soft?: boolean }, rows: DmsRow[]) {
    const uk = lineKeys();
    for (const r of rows) {
      const v = {
        branchId: c.branchId,
        dmsDoNo: r.dmsDoNo,
        lineKey: uk(r.dmsDoNo, r.lineNo, keyOf(r.productCode, r.vin, r.lineNo)),
        dmsPosoNo: r.dmsPosoNo,
        dmsPoNo: r.dmsPoNo,
        dmsIssueNo: r.dmsIssueNo,
        dmsSapDocNo: r.dmsSapDocNo,
        dmsEinvoiceNo: r.dmsEinvoiceNo,
        pgiAt: r.pgiAt,
        category: r.category,
        productCode: r.productCode,
        productName: r.productName,
        uom: r.uom,
        qtyDelivered: r.qtyDelivered,
        vin: r.vin,
        wholesalePrice: moneyToDb(r.wholesalePrice),
        dmsStatus: r.dmsStatus,
        receivedAt: r.receivedAt,
        lastBatchId: c.batchId,
        updatedAt: this.clock(),
      };
      await c.tx.insert(dmsDeliveryOrderLines).values(v).onConflictDoUpdate({ target: [dmsDeliveryOrderLines.dmsDoNo, dmsDeliveryOrderLines.lineKey], set: { ...v, branchId: keepBranch(dmsDeliveryOrderLines.branchId, c.soft) } });
    }
  }

  private async upsertSalesOrders(c: { tx: Tx; batchId: string; branchId: string | null; soft?: boolean }, rows: DmsRow[]) {
    for (const r of rows) {
      const v = {
        dmsSoCode: r.dmsSoCode,
        branchId: c.branchId,
        dmsStatus: r.dmsStatus,
        dmsCreatedAt: r.createdAt,
        customerName: r.customerName,
        customerPhone: r.customerPhone,
        salesperson: r.salesperson,
        model: r.model,
        productCode: r.productCode,
        exteriorColor: r.exteriorColor,
        vin: r.vin,
        batteryService: r.batteryService,
        deposit: moneyToDb(r.deposit),
        dealerDiscount: moneyToDb(r.dealerDiscount),
        totalAmount: moneyToDb(r.totalAmount),
        invoicedAt: r.invoicedAt,
        deliveredAt: r.deliveredAt,
        lastBatchId: c.batchId,
        updatedAt: this.clock(),
      };
      await c.tx.insert(dmsSalesOrders).values(v).onConflictDoUpdate({ target: dmsSalesOrders.dmsSoCode, set: { ...v, branchId: keepBranch(dmsSalesOrders.branchId, c.soft) } });
    }
  }

  private async upsertWorkOrders(c: { tx: Tx; batchId: string; branchId: string | null; soft?: boolean }, rows: DmsRow[]) {
    for (const r of rows) {
      const v = {
        dmsRoNo: r.dmsRoNo,
        branchId: c.branchId,
        dmsStatus: r.dmsStatus,
        vin: r.vin,
        plateNo: r.plateNo,
        serviceType: r.serviceType,
        openedAt: r.roOpenedAt,
        settledAt: r.settledAt,
        completedAt: r.roCompletedAt,
        totalAmount: moneyToDb(r.totalAmount),
        lastBatchId: c.batchId,
        updatedAt: this.clock(),
      };
      await c.tx.insert(dmsWorkOrders).values(v).onConflictDoUpdate({ target: dmsWorkOrders.dmsRoNo, set: { ...v, branchId: keepBranch(dmsWorkOrders.branchId, c.soft) } });
    }
  }

  private async upsertWorkOrderLines(c: { tx: Tx; batchId: string }, rows: DmsRow[]) {
    const uk = lineKeys();
    for (const r of rows) {
      const v = {
        dmsRoNo: r.dmsRoNo,
        lineKey: uk(r.dmsRoNo, r.lineNo, keyOf(r.lineType, r.itemCode, r.lineNo)),
        lineType: r.lineType,
        itemCode: r.itemCode,
        itemName: r.itemName,
        payType: r.payType,
        qty: r.qty,
        qtyIssued: r.qtyIssued,
        qtyReturned: r.qtyReturned,
        unitPrice: moneyToDb(r.unitPrice),
        discount: moneyToDb(r.discount),
        lineAmount: moneyToDb(r.lineAmount),
        lastBatchId: c.batchId,
      };
      await c.tx.insert(dmsWorkOrderLines).values(v).onConflictDoUpdate({ target: [dmsWorkOrderLines.dmsRoNo, dmsWorkOrderLines.lineKey], set: v });
    }
  }

  // ---------------------------------------------------------------- file thứ Hai: tiền VinFast còn nợ
  private async upsertMoneyClaims(screen: string, c: { tx: Tx; batchId: string; branchId: string | null; soft?: boolean }, rows: DmsRow[]) {
    const common = { branchId: c.branchId, lastBatchId: c.batchId, updatedAt: this.clock() };
    for (const r of rows) {
      if (screen === 'warranty_claims') {
        const v = {
          ...common,
          dmsWcNo: r.dmsWcNo,
          dmsStatus: r.dmsStatus,
          dmsRoNo: r.dmsRoNo,
          vin: r.vin,
          dmsCreatedAt: r.createdAt,
          warrantyType: r.warrantyType,
          claimType: r.claimType,
          laborAmountRequested: moneyToDb(r.laborAmountRequested),
          partsAmountRequested: moneyToDb(r.partsAmountRequested),
          totalRequested: moneyToDb(r.totalRequested)!,
          approvedAmount: moneyToDb(r.approvedAmount),
          approvedAt: r.approvedAt,
          locked: r.locked,
          reason: r.reason,
          dmsWcsNo: r.dmsWcsNo,
        };
        await c.tx.insert(dmsWarrantyClaims).values(v).onConflictDoUpdate({ target: dmsWarrantyClaims.dmsWcNo, set: { ...v, branchId: keepBranch(dmsWarrantyClaims.branchId, c.soft) } });
      } else if (screen === 'wcs') {
        const v = {
          ...common,
          dmsWcsNo: r.dmsWcsNo,
          settlementPeriod: r.settlementPeriod,
          dmsCreatedAt: r.createdAt,
          laborTotal: moneyToDb(r.wcsLaborTotal),
          partsTotal: moneyToDb(r.wcsPartsTotal),
          requestStatus: r.requestStatus,
          lockStatus: r.lockStatus,
        };
        await c.tx.insert(dmsWcs).values(v).onConflictDoUpdate({ target: dmsWcs.dmsWcsNo, set: { ...v, branchId: keepBranch(dmsWcs.branchId, c.soft) } });
      } else if (screen === 'claim_dc') {
        const v = {
          ...common,
          dmsDcNo: r.dmsDcNo,
          dmsStatus: r.dmsStatus,
          txnDate: r.txnDate,
          dmsCreatedAt: r.createdAt,
          claimTotal: moneyToDb(r.claimTotal)!,
          ocrStatus: r.ocrStatus,
          lastApprovedAt: r.lastApprovedAt,
          reason: r.reason,
        };
        await c.tx.insert(dmsDcClaims).values(v).onConflictDoUpdate({ target: dmsDcClaims.dmsDcNo, set: { ...v, branchId: keepBranch(dmsDcClaims.branchId, c.soft) } });
      } else if (screen === 'gsm') {
        const v = {
          ...common,
          dmsGsmNo: r.dmsGsmNo,
          dmsStatus: r.dmsStatus,
          paymentPeriod: r.paymentPeriod,
          dmsRoNo: r.dmsRoNo,
          dmsCreatedAt: r.createdAt,
          amountPreVat: moneyToDb(r.gsmAmountPreVat),
          amount: moneyToDb(r.gsmAmount)!,
          invoiceNoToVf: r.invoiceNoToVf,
          dmsSapFiDoc: r.dmsSapFiDoc,
        };
        await c.tx.insert(dmsGsmClaims).values(v).onConflictDoUpdate({ target: dmsGsmClaims.dmsGsmNo, set: { ...v, branchId: keepBranch(dmsGsmClaims.branchId, c.soft) } });
      }
    }
  }

  /** T12B: Danh sách đơn hàng claim — cập nhật theo Mã đơn hàng. */
  private async upsertClaimOrders(c: { tx: Tx; batchId: string; branchId: string | null; soft?: boolean }, rows: DmsRow[]) {
    for (const r of rows) {
      const v = {
        dmsSoCode: r.dmsSoCode as string,
        branchId: c.branchId,
        vin: r.vin ?? null,
        programName: r.programName ?? null,
        claimAmount: moneyToDb(r.claimAmount),
        claimStatus: r.claimStatus as string,
        dmsDcNo: r.dmsDcNo ?? null,
        dmsEinvoiceNo: r.dmsEinvoiceNo ?? null,
        invoicedAt: r.invoicedAt ?? null,
        lastBatchId: c.batchId,
        updatedAt: this.clock(),
      };
      await c.tx.insert(dmsClaimOrders).values(v).onConflictDoUpdate({ target: dmsClaimOrders.dmsSoCode, set: { ...v, branchId: keepBranch(dmsClaimOrders.branchId, c.soft) } });
    }
  }

  /**
   * File tuần phụ tùng là danh sách đầy đủ của chi nhánh: cập nhật theo mã, mã không còn trong file thì bỏ khỏi bản sao
   * (bản sao DMS, không phải chứng từ). Mã lặp trong file: lấy dòng cuối.
   */
  private async replacePartsSnapshot(screen: string, c: { tx: Tx; batchId: string; branchId: string }, rows: DmsRow[]) {
    const common = { branchId: c.branchId, lastBatchId: c.batchId, updatedAt: this.clock() };
    const byCode = new Map(screen === 'warehouse_scooters' ? [] : rows.map((r) => [r.productCode as string, r]));
    for (const r of byCode.values()) {
      if (screen === 'as_parts_stock') {
        const v = {
          ...common,
          productCode: r.productCode,
          productName: r.productName,
          category: r.category,
          uom: r.uom,
          stockQty: r.stockQty,
          retailPrice: moneyToDb(r.retailPrice),
        };
        await c.tx.insert(dmsPartsStock).values(v).onConflictDoUpdate({ target: [dmsPartsStock.branchId, dmsPartsStock.productCode], set: v });
      } else {
        const v = {
          ...common,
          productCode: r.productCode,
          productName: r.productName,
          minQty: r.minQty,
          maxQty: r.maxQty,
          stockQty: r.stockQty,
          onRoQty: r.onRoQty,
          onOrderQty: r.onOrderQty,
          avgMonthlySales: r.avgMonthlySales,
          reorderPoint: r.reorderPoint,
          suggestedOrderQty: r.suggestedOrderQty,
          retailPrice: moneyToDb(r.retailPrice),
        };
        await c.tx.insert(dmsMinmax).values(v).onConflictDoUpdate({ target: [dmsMinmax.branchId, dmsMinmax.productCode], set: v });
      }
    }
    if (screen === 'warehouse_scooters') {
      // W40 (kiểm toán Gemini vòng 1): file Kho xe có thể gồm xe của nhiều đại lý (giữ mã đại lý từng xe). Xe mang mã đại lý
      // của chi nhánh KHÁC trong công ty thì gán đúng chi nhánh đó, không gom hết về chi nhánh đang thả file.
      const [me] = await c.tx.select({ companyId: branches.companyId }).from(branches).where(eq(branches.id, c.branchId));
      const others = me
        ? new Map(
            (await c.tx.select({ id: branches.id, code: branches.dmsDealerCode }).from(branches).where(eq(branches.companyId, me.companyId)))
              .filter((b) => b.code)
              .map((b) => [b.code!.trim().toUpperCase(), b.id]),
          )
        : new Map<string, string>();
      for (const r of new Map(rows.map((x) => [x.vin as string, x])).values()) {
        const own = (typeof r.dealerCode === 'string' && others.get(r.dealerCode.trim().toUpperCase())) || c.branchId;
        const v = {
          ...common,
          branchId: own,
          vin: r.vin,
          dmsDealerCode: r.dealerCode,
          engineNo: r.engineNo,
          batterySerial: r.batterySerial,
          productCode: r.productCode,
          productName: r.productName,
          // W25: file chỉ có "Tên phiên bản" (FELIZ_2025_HT_Marble_Green_GNW) → tự tách dòng xe + màu.
          model: r.model ?? parseVersionName(r.productName as string | null)?.line ?? null,
          color: r.exteriorColor ?? (parseVersionName(r.productName as string | null)?.colorLabel || null),
          dmsStatus: r.dmsStatus,
          dmsWarehouse: r.dmsWarehouse,
          stockInAt: r.stockInAt,
        };
        await c.tx.insert(dmsWarehouseScooters).values(v).onConflictDoUpdate({ target: dmsWarehouseScooters.vin, set: v });
      }
      // Chỉ dọn xe cũ của chi nhánh đang thả file: file có vài xe chi nhánh khác không có nghĩa là đủ danh sách chi nhánh đó.
      await c.tx.delete(dmsWarehouseScooters).where(and(eq(dmsWarehouseScooters.branchId, c.branchId), ne(dmsWarehouseScooters.lastBatchId, c.batchId)));
      return;
    }
    const t = screen === 'as_parts_stock' ? dmsPartsStock : dmsMinmax;
    await c.tx.delete(t).where(and(eq(t.branchId, c.branchId), ne(t.lastBatchId, c.batchId)));
  }

  private async upsertPoso(c: { tx: Tx; batchId: string; branchId: string | null; soft?: boolean }, rows: DmsRow[]) {
    const uk = lineKeys();
    for (const r of rows) {
      const v = {
        branchId: c.branchId,
        dmsPoNo: r.dmsPoNo,
        dmsPosoNo: r.dmsPosoNo,
        lineKey: uk(r.dmsPoNo, r.lineNo, keyOf(r.productCode, r.lineNo)),
        dmsCreatedAt: r.createdAt,
        orderType: r.orderType,
        category: r.category,
        productCode: r.productCode,
        productName: r.productName,
        qtyOrdered: r.qtyOrdered,
        qtyConfirmed: r.qtyConfirmed,
        wholesalePrice: moneyToDb(r.wholesalePrice),
        desiredDate: r.desiredDate,
        dmsStatus: r.dmsStatus,
        lastBatchId: c.batchId,
        updatedAt: this.clock(),
      };
      await c.tx.insert(dmsPosoLines).values(v).onConflictDoUpdate({ target: [dmsPosoLines.dmsPoNo, dmsPosoLines.lineKey], set: { ...v, branchId: keepBranch(dmsPosoLines.branchId, c.soft) } });
    }
  }
}
