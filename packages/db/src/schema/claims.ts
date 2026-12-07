/**
 * T12B Claim VinFast (QT-08): chính sách hỗ trợ bán xe (gốc PM), bản sao "Danh sách đơn hàng claim" DMS,
 * đợt claim tuần (tick đơn → bộ hồ sơ → gửi trên DMS → theo dõi), file hóa đơn / tri ân, ghi nhận GSM.
 * Tiền VinFast nợ chỉ ghi qua bộ ghi sổ (chứng từ CL, GS). Trạng thái DMS lưu nguyên chữ.
 */
import { sql } from 'drizzle-orm';
import { boolean, customType, date, index, integer, pgEnum, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { branches, companies, created, money, ts } from './core.js';
import { dmsImportBatches } from './dms.js';
import { documents, users } from './ledger.js';
import { vehicleSales } from './vehicle-sales.js';

const bytea = customType<{ data: Buffer }>({ dataType: () => 'bytea' });

/** Chính sách hỗ trợ bán xe (DC) theo thông báo VinFast. Áp theo ngày xuất hóa đơn. */
export const claimPolicies = pgTable(
  'claim_policies',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    code: text('code').notNull(),
    name: text('name').notNull(),
    /** Đầu mã sản phẩm / mẫu xe; trống = mọi mẫu. */
    modelPrefix: text('model_prefix'),
    amount: money('amount').notNull(),
    validFrom: date('valid_from', { mode: 'string' }).notNull(),
    validTo: date('valid_to', { mode: 'string' }),
    needsThanks: boolean('needs_thanks').notNull().default(true),
    note: text('note'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: created(),
  },
  (t) => [uniqueIndex('claim_policies_code_uq').on(t.companyId, t.code)],
);

/** Danh sách đơn hàng claim (DMS, thứ Hai). Mỗi đơn một dòng, cập nhật theo Mã đơn hàng. */
export const dmsClaimOrders = pgTable(
  'dms_claim_orders',
  {
    dmsSoCode: text('dms_so_code').primaryKey(),
    branchId: uuid('branch_id').references(() => branches.id),
    vin: text('vin'),
    programName: text('program_name'),
    claimAmount: money('claim_amount'),
    claimStatus: text('claim_status').notNull(),
    dmsDcNo: text('dms_dc_no'),
    dmsEinvoiceNo: text('dms_einvoice_no'),
    invoicedAt: ts('invoiced_at'),
    lastBatchId: uuid('last_batch_id').references(() => dmsImportBatches.id),
    updatedAt: created(),
  },
  (t) => [index('dms_claim_orders_dc_idx').on(t.dmsDcNo)],
);

/** draft: đang tick · built: đã tạo bộ hồ sơ · sent: đã gửi trên DMS · rejected: HO trả về · approved: SAP duyệt · cancelled. */
export const claimBatchStatus = pgEnum('claim_batch_status', ['draft', 'built', 'sent', 'rejected', 'approved', 'cancelled']);

/** Đợt claim tuần. `id` = Idempotency-Key lúc mở đợt. */
export const claimBatches = pgTable(
  'claim_batches',
  {
    id: uuid('id').primaryKey(),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branches.id),
    batchNo: text('batch_no').notNull(),
    status: claimBatchStatus('status').notNull().default('draft'),
    upTo: date('up_to', { mode: 'string' }).notNull(),
    total: money('total').notNull().default('0'),
    note: text('note'),
    builtAt: ts('built_at'),
    /** Tên + sha256 các file của bộ hồ sơ lần tạo gần nhất. */
    dossier: text('dossier'),
    sentAt: ts('sent_at'),
    sentBy: uuid('sent_by').references(() => users.id),
    /** Chứng từ CL đang hiệu lực (ghi VinFast nợ). Mở lại → hủy chứng từ, gửi lại → chứng từ mới. */
    sentDocId: uuid('sent_doc_id').references(() => documents.id),
    sendCount: integer('send_count').notNull().default(0),
    dmsDcNo: text('dms_dc_no'),
    /** W21: Mã đề nghị của các lần gửi trước (bị từ chối, đã mở lại): không gắn lại vào đợt. */
    prevDcNos: text('prev_dc_nos').array().notNull().default(sql`'{}'::text[]`),
    dmsStatus: text('dms_status'),
    dmsReason: text('dms_reason'),
    reopenReason: text('reopen_reason'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: created(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex('claim_batches_no_uq').on(t.branchId, t.batchNo)],
);

/** Dòng đợt claim: một xe. Một xe chỉ nằm ở một đợt còn hiệu lực (không tính dòng bỏ tick, đợt hủy). */
export const claimBatchLines = pgTable(
  'claim_batch_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    batchId: uuid('batch_id')
      .notNull()
      .references(() => claimBatches.id),
    vehicleSaleId: uuid('vehicle_sale_id')
      .notNull()
      .references(() => vehicleSales.id),
    policyId: uuid('policy_id').references(() => claimPolicies.id),
    included: boolean('included').notNull().default(true),
    position: integer('position').notNull(),
    vin: text('vin').notNull(),
    dmsSoCode: text('dms_so_code'),
    invoiceNo: text('invoice_no'),
    invoicedAt: ts('invoiced_at'),
    amount: money('amount').notNull(),
    /** Ghi chú vì sao chưa đủ (thiếu hóa đơn, thiếu tri ân, khác số DMS...). */
    problems: text('problems').array().notNull().default(sql`'{}'::text[]`),
  },
  (t) => [
    uniqueIndex('claim_batch_lines_uq').on(t.batchId, t.vehicleSaleId),
    index('claim_batch_lines_sale_idx').on(t.vehicleSaleId),
  ],
);

export const claimFileKind = pgEnum('claim_file_kind', ['invoice', 'thanks']);

/**
 * File PDF cho hồ sơ: hóa đơn xe (tải hàng loạt mỗi tuần, tự gắn theo số hóa đơn) và chứng từ tri ân (theo số khung).
 * TẠM: lưu trong DB (bytea); khi có kho file (T17 bản sau) thì chuyển ra đĩa / S3.
 */
export const claimFiles = pgTable(
  'claim_files',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branches.id),
    kind: claimFileKind('kind').notNull(),
    vehicleSaleId: uuid('vehicle_sale_id').references(() => vehicleSales.id),
    invoiceNo: text('invoice_no'),
    vin: text('vin'),
    fileName: text('file_name').notNull(),
    sha256: text('sha256').notNull(),
    bytes: integer('bytes').notNull(),
    content: bytea('content').notNull(),
    uploadedBy: uuid('uploaded_by').references(() => users.id),
    createdAt: created(),
  },
  (t) => [uniqueIndex('claim_files_sha_uq').on(t.branchId, t.kind, t.sha256), index('claim_files_sale_idx').on(t.vehicleSaleId)],
);

/** GSM VinFast đã duyệt → ghi VinFast nợ (chứng từ GS). Một hồ sơ GSM một lần ghi. */
export const gsmBookings = pgTable('gsm_bookings', {
  dmsGsmNo: text('dms_gsm_no').primaryKey(),
  branchId: uuid('branch_id')
    .notNull()
    .references(() => branches.id),
  amount: money('amount').notNull(),
  docId: uuid('doc_id')
    .notNull()
    .references(() => documents.id),
  bookedBy: uuid('booked_by').references(() => users.id),
  createdAt: created(),
});
