/** T02 Cổng DMS: nhật ký nhận file, ảnh chụp dữ liệu DMS; đầu lệnh sửa chữa PM cho bộ ghép LSC. */
import { sql } from 'drizzle-orm';
import { index, integer, jsonb, pgEnum, pgTable, primaryKey, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { branches, created, money, ts } from './core.js';
import { documents, users } from './ledger.js';
import { customers } from './cash.js';

// ================================================================ T02: Cổng DMS — nhận file

export const dmsBatchStatus = pgEnum('dms_batch_status', ['received', 'parsed', 'failed']);

/** Mỗi lần thả một file DMS (nhật ký đồng bộ). */
export const dmsImportBatches = pgTable(
  'dms_import_batches',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** Mã màn hình (QT-00). */
    screen: text('screen'),
    branchId: uuid('branch_id').references(() => branches.id),
    fileName: text('file_name').notNull(),
    /** SHA-256 nội dung: thả lại cùng file không nhập hai lần. */
    fileSha256: text('file_sha256').notNull(),
    status: dmsBatchStatus('status').notNull().default('received'),
    rowCount: integer('row_count').notNull().default(0),
    errorRowCount: integer('error_row_count').notNull().default(0),
    notes: jsonb('notes').$type<{ missingRequired?: string[]; unknownColumns?: string[]; error?: string }>(),
    uploadedBy: text('uploaded_by'),
    createdAt: created(),
    /** W45: giờ sửa cuối của file trên máy người thả (trình duyệt gửi kèm) để nhận ra file cũ thả sau file mới. */
    fileModifiedAt: ts('file_modified_at'),
  },
  (t) => [uniqueIndex('dms_import_batches_sha_branch_uq').on(t.fileSha256, sql`coalesce(${t.branchId}, '00000000-0000-0000-0000-000000000000'::uuid)`), index('dms_import_batches_screen_idx').on(t.screen, t.createdAt)],
);

/** Từng dòng file DMS, giữ nguyên dữ liệu gốc để tra khi có lệch. */
export const dmsImportRows = pgTable(
  'dms_import_rows',
  {
    batchId: uuid('batch_id')
      .notNull()
      .references(() => dmsImportBatches.id, { onDelete: 'cascade' }),
    rowNo: integer('row_no').notNull(),
    raw: jsonb('raw').notNull(),
    errors: jsonb('errors').$type<{ field: string; message: string }[]>().notNull().default(sql`'[]'::jsonb`),
  },
  (t) => [primaryKey({ columns: [t.batchId, t.rowNo] })],
);

// ================================================================ T02: ảnh chụp dữ liệu DMS (bản mới nhất)

/** Dòng đơn giao hàng (DO) theo sản phẩm. Xe có Số khung. */
export const dmsDeliveryOrderLines = pgTable(
  'dms_delivery_order_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    branchId: uuid('branch_id').references(() => branches.id),
    dmsDoNo: text('dms_do_no').notNull(),
    lineKey: text('line_key').notNull(),
    dmsPosoNo: text('dms_poso_no'),
    dmsPoNo: text('dms_po_no'),
    dmsIssueNo: text('dms_issue_no'),
    dmsSapDocNo: text('dms_sap_doc_no'),
    dmsEinvoiceNo: text('dms_einvoice_no'),
    pgiAt: ts('pgi_at'),
    category: text('category'),
    productCode: text('product_code').notNull(),
    productName: text('product_name'),
    uom: text('uom'),
    qtyDelivered: integer('qty_delivered').notNull(),
    vin: text('vin'),
    wholesalePrice: money('wholesale_price'),
    dmsStatus: text('dms_status'),
    receivedAt: ts('received_at'),
    lastBatchId: uuid('last_batch_id').references(() => dmsImportBatches.id),
    updatedAt: created(),
  },
  (t) => [uniqueIndex('dms_do_lines_key_uq').on(t.dmsDoNo, t.lineKey), index('dms_do_lines_vin_idx').on(t.vin)],
);

/** Đơn hàng XMĐ & Pin (SO) trên DMS. */
export const dmsSalesOrders = pgTable(
  'dms_sales_orders',
  {
    dmsSoCode: text('dms_so_code').primaryKey(),
    branchId: uuid('branch_id').references(() => branches.id),
    dmsStatus: text('dms_status').notNull(),
    dmsCreatedAt: ts('dms_created_at'),
    customerName: text('customer_name'),
    customerPhone: text('customer_phone'),
    salesperson: text('salesperson'),
    model: text('model').notNull(),
    productCode: text('product_code'),
    exteriorColor: text('exterior_color'),
    vin: text('vin'),
    batteryService: text('battery_service'),
    deposit: money('deposit'),
    dealerDiscount: money('dealer_discount'),
    totalAmount: money('total_amount'),
    invoicedAt: ts('invoiced_at'),
    deliveredAt: ts('delivered_at'),
    lastBatchId: uuid('last_batch_id').references(() => dmsImportBatches.id),
    updatedAt: created(),
  },
  (t) => [index('dms_sales_orders_phone_idx').on(t.customerPhone), index('dms_sales_orders_vin_idx').on(t.vin)],
);

/** Lệnh sửa chữa (LSC) trên DMS. Trạng thái đã thấy: Báo giá, Phát hành, Quyết toán, Hoàn thành thanh toán. */
export const dmsWorkOrders = pgTable(
  'dms_work_orders',
  {
    dmsRoNo: text('dms_ro_no').primaryKey(),
    branchId: uuid('branch_id').references(() => branches.id),
    dmsStatus: text('dms_status').notNull(),
    vin: text('vin').notNull(),
    plateNo: text('plate_no'),
    serviceType: text('service_type'),
    openedAt: ts('opened_at').notNull(),
    settledAt: ts('settled_at'),
    completedAt: ts('completed_at'),
    totalAmount: money('total_amount'),
    lastBatchId: uuid('last_batch_id').references(() => dmsImportBatches.id),
    updatedAt: created(),
  },
  (t) => [index('dms_work_orders_vin_idx').on(t.vin, t.openedAt)],
);

/** Dòng LSC (Xuất chi tiết): so tiền thay cho phiếu thu xưởng (không bắt buộc trên DMS). */
export const dmsWorkOrderLines = pgTable(
  'dms_work_order_lines',
  {
    dmsRoNo: text('dms_ro_no').notNull(),
    lineKey: text('line_key').notNull(),
    lineType: text('line_type'),
    itemCode: text('item_code').notNull(),
    itemName: text('item_name'),
    payType: text('pay_type').notNull(),
    qty: text('qty'),
    qtyIssued: integer('qty_issued'),
    qtyReturned: integer('qty_returned'),
    unitPrice: money('unit_price'),
    discount: money('discount'),
    lineAmount: money('line_amount'),
    lastBatchId: uuid('last_batch_id').references(() => dmsImportBatches.id),
  },
  (t) => [primaryKey({ columns: [t.dmsRoNo, t.lineKey] })],
);

// ================================================================ Đầu lệnh sửa chữa PM (T10 làm đầy đủ)

export const roStatus = pgEnum('repair_order_status', ['draft', 'quoted', 'in_progress', 'done', 'closed', 'cancelled']);

/** Lệnh sửa chữa trên PM (W1). Bản đầu chỉ có đầu lệnh để bộ ghép LSC chạy được; dòng lệnh, xuất kho, thu tiền ở T10. */
export const repairOrders = pgTable(
  'repair_orders',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    roNo: text('ro_no').notNull().unique(),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branches.id),
    vin: text('vin').notNull(),
    plateNo: text('plate_no'),
    openedAt: ts('opened_at').notNull(),
    closedAt: ts('closed_at'),
    status: roStatus('status').notNull().default('draft'),
    /** Gói mẫu (bảo dưỡng định kỳ, nâng cấp pin, PDI...). */
    templateCode: text('template_code'),
    totalAmount: money('total_amount'),
    /** Tự gắn khi file LSC về, không ai gõ. */
    dmsRoNo: text('dms_ro_no').unique(),
    dmsStatus: text('dms_status'),
    idempotencyKey: text('idempotency_key').unique(),
    // ----- T10 (W1)
    customerId: uuid('customer_id').references(() => customers.id),
    advisorId: uuid('advisor_id').references(() => users.id),
    odometer: integer('odometer'),
    serviceType: text('service_type'),
    promisedAt: ts('promised_at'),
    quotedAt: ts('quoted_at'),
    releasedAt: ts('released_at'),
    doneAt: ts('done_at'),
    note: text('note'),
    /** Phần khách trả (dòng Phân loại TT = Khách hàng). */
    customerTotal: money('customer_total'),
    /** W51 (tiêu chí 2.11): số hóa đơn điện tử phần khách trả (nhập lại từ file phần mềm hóa đơn điện tử). */
    invoiceNo: text('invoice_no'),
    paid: money('paid'),
    debt: money('debt'),
    closeDocId: uuid('close_doc_id').references(() => documents.id),
    cancelReason: text('cancel_reason'),
    createdAt: created(),
  },
  (t) => [index('repair_orders_vin_idx').on(t.vin, t.openedAt)],
);

// ================================================================ T02 phần 2: file thứ Hai — tiền VinFast còn nợ (T12A)

/** Đề xuất bảo hành (ĐXBH) trên DMS. Trạng thái chép nguyên chữ (danh sách đầy đủ chưa biết — Quy chuẩn D). */
export const dmsWarrantyClaims = pgTable(
  'dms_warranty_claims',
  {
    dmsWcNo: text('dms_wc_no').primaryKey(),
    branchId: uuid('branch_id').references(() => branches.id),
    dmsStatus: text('dms_status').notNull(),
    dmsRoNo: text('dms_ro_no'),
    vin: text('vin'),
    dmsCreatedAt: ts('dms_created_at'),
    warrantyType: text('warranty_type'),
    claimType: text('claim_type'),
    laborAmountRequested: money('labor_amount_requested'),
    partsAmountRequested: money('parts_amount_requested'),
    totalRequested: money('total_requested').notNull(),
    approvedAmount: money('approved_amount'),
    approvedAt: ts('approved_at'),
    locked: text('locked'),
    reason: text('reason'),
    dmsWcsNo: text('dms_wcs_no'),
    lastBatchId: uuid('last_batch_id').references(() => dmsImportBatches.id),
    updatedAt: created(),
  },
  (t) => [index('dms_warranty_claims_wcs_idx').on(t.dmsWcsNo), index('dms_warranty_claims_ro_idx').on(t.dmsRoNo)],
);

/** Yêu cầu thanh toán bảo hành (WCS) theo kỳ quyết toán. */
export const dmsWcs = pgTable('dms_wcs', {
  dmsWcsNo: text('dms_wcs_no').primaryKey(),
  branchId: uuid('branch_id').references(() => branches.id),
  settlementPeriod: text('settlement_period').notNull(),
  dmsCreatedAt: ts('dms_created_at'),
  laborTotal: money('labor_total'),
  partsTotal: money('parts_total'),
  requestStatus: text('request_status').notNull(),
  lockStatus: text('lock_status'),
  lastBatchId: uuid('last_batch_id').references(() => dmsImportBatches.id),
  updatedAt: created(),
});

/** Đề nghị thanh toán hỗ trợ bán xe (DC). */
export const dmsDcClaims = pgTable('dms_dc_claims', {
  dmsDcNo: text('dms_dc_no').primaryKey(),
  branchId: uuid('branch_id').references(() => branches.id),
  dmsStatus: text('dms_status').notNull(),
  txnDate: ts('txn_date'),
  dmsCreatedAt: ts('dms_created_at'),
  claimTotal: money('claim_total').notNull(),
  ocrStatus: text('ocr_status'),
  lastApprovedAt: ts('last_approved_at'),
  reason: text('reason'),
  lastBatchId: uuid('last_batch_id').references(() => dmsImportBatches.id),
  updatedAt: created(),
});

/** Hồ sơ hỗ trợ chi phí GSM. */
export const dmsGsmClaims = pgTable('dms_gsm_claims', {
  dmsGsmNo: text('dms_gsm_no').primaryKey(),
  branchId: uuid('branch_id').references(() => branches.id),
  dmsStatus: text('dms_status').notNull(),
  paymentPeriod: text('payment_period'),
  dmsRoNo: text('dms_ro_no'),
  dmsCreatedAt: ts('dms_created_at'),
  amountPreVat: money('amount_pre_vat'),
  amount: money('amount').notNull(),
  invoiceNoToVf: text('invoice_no_to_vf'),
  dmsSapFiDoc: text('dms_sap_fi_doc'),
  lastBatchId: uuid('last_batch_id').references(() => dmsImportBatches.id),
  updatedAt: created(),
});

// ================================================================ T03: thứ Hai — phụ tùng (danh mục, giá bán lẻ, tồn DMS)

/** Quản lý tồn kho (hậu mãi): mỗi chi nhánh một dòng mỗi mã. Bản thay thế toàn bộ khi file tuần mới về. */
export const dmsPartsStock = pgTable(
  'dms_parts_stock',
  {
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branches.id),
    productCode: text('product_code').notNull(),
    productName: text('product_name').notNull(),
    category: text('category'),
    uom: text('uom'),
    stockQty: integer('stock_qty').notNull(),
    retailPrice: money('retail_price'),
    lastBatchId: uuid('last_batch_id').references(() => dmsImportBatches.id),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.branchId, t.productCode] })],
);

/** Cảnh báo tồn kho Min/Max: số của DMS, giữ đúng tên (00 điểm 15). T06 dùng để gợi ý đặt. */
export const dmsMinmax = pgTable(
  'dms_minmax',
  {
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branches.id),
    productCode: text('product_code').notNull(),
    productName: text('product_name'),
    minQty: integer('min_qty'),
    maxQty: integer('max_qty'),
    stockQty: integer('stock_qty'),
    onRoQty: integer('on_ro_qty'),
    onOrderQty: integer('on_order_qty'),
    /** Nguyên chữ DMS (có thể có số lẻ). */
    avgMonthlySales: text('avg_monthly_sales'),
    reorderPoint: integer('reorder_point'),
    suggestedOrderQty: integer('suggested_order_qty').notNull(),
    retailPrice: money('retail_price'),
    lastBatchId: uuid('last_batch_id').references(() => dmsImportBatches.id),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.branchId, t.productCode] })],
);
