/**
 * T08 Bán xe (QT-04): đơn bán xe trên PM. Khai DMS ngay lúc khách ngồi (bảng chép), file Đơn hàng XMĐ & Pin sáng hôm sau
 * điền Mã đơn hàng, trạng thái, ngày hóa đơn, ngày giao. Tiền (cọc, thu, giao xe) chỉ ghi qua bộ ghi sổ.
 */
import { sql } from 'drizzle-orm';
import { boolean, date, index, integer, jsonb, pgEnum, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { branches, created, money, ts, warehouses } from './core.js';
import { customers } from './cash.js';
import { documents, users } from './ledger.js';
import { claimPolicies } from './claim-policies.js';

/** ordered: đã chốt đơn · vin_matched: đã ghép số khung · delivered: đã giao (xuất kho) · cancelled. */
export const vehicleSaleStatus = pgEnum('vehicle_sale_status', ['ordered', 'vin_matched', 'delivered', 'cancelled']);

/** `id` = Idempotency-Key lúc chốt đơn. */
export const vehicleSales = pgTable(
  'vehicle_sales',
  {
    id: uuid('id').primaryKey(),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branches.id),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id),
    salespersonId: uuid('salesperson_id').references(() => users.id),
    status: vehicleSaleStatus('status').notNull().default('ordered'),
    productCode: text('product_code').notNull(),
    model: text('model').notNull(),
    color: text('color'),
    batteryService: text('battery_service').notNull(),
    batteryProductCode: text('battery_product_code'),
    priceDate: date('price_date', { mode: 'string' }).notNull(),
    listPrice: money('list_price').notNull(),
    batteryPrice: money('battery_price').notNull().default('0'),
    discount: money('discount').notNull().default('0'),
    /** W24: hàng bán kèm và quà tặng: [{kind, productCode, name, qty, unitPrice, discount, amount, vatRate}]. */
    extras: jsonb('extras').notNull().default(sql`'[]'::jsonb`),
    /** W24: tiền hàng bán kèm (đã trừ giảm giá từng dòng). Quà 0đ. */
    extrasTotal: money('extras_total').notNull().default('0'),
    /** W24: tài liệu chương trình VinFast kèm đơn: [{ref, name}]. */
    attachments: jsonb('attachments').notNull().default(sql`'[]'::jsonb`),
    /** W25: chương trình giảm giá VinFast áp cho đơn (chính sách claim DC) và số tiền giảm cho khách; VinFast trả lại qua đợt claim. */
    vfPolicyId: uuid('vf_policy_id').references(() => claimPolicies.id),
    vfDiscount: money('vf_discount').notNull().default('0'),
    total: money('total').notNull(),
    vatRate: integer('vat_rate').notNull(),
    /** Đã thu (cọc + tiền xe), trừ phần hoàn. */
    paid: money('paid').notNull().default('0'),
    dueDate: date('due_date', { mode: 'string' }),
    /** W47: 'full' trả thẳng · 'installment' trả góp (phần `finance_amount` do đơn vị trả góp trả, không phải khách nợ). */
    paymentMode: text('payment_mode').notNull().default('full'),
    /** W47: đơn vị trả góp (bảng finance_companies; khai khóa ngoại ở migration, tránh vòng import). */
    financeCompanyId: uuid('finance_company_id'),
    /** W47: số tiền đơn vị trả góp sẽ chuyển cho đại lý (khi giao xe ghi vào công nợ đơn vị trả góp). */
    financeAmount: money('finance_amount').notNull().default('0'),
    /** W47: số hợp đồng vay (để so tin nhắn ngân hàng). */
    financeContractNo: text('finance_contract_no'),
    /** Ưu đãi vượt ngưỡng: chờ quản lý duyệt (không giao xe khi chưa duyệt). */
    needsApproval: boolean('needs_approval').notNull().default(false),
    approvedBy: uuid('approved_by').references(() => users.id),
    vin: text('vin'),
    vinMatchedAt: ts('vin_matched_at'),
    warehouseId: uuid('warehouse_id').references(() => warehouses.id),
    handover: jsonb('handover'),
    deliveredAt: ts('delivered_at'),
    deliveryDocId: uuid('delivery_doc_id').references(() => documents.id),
    cost: money('cost'),
    cancelReason: text('cancel_reason'),
    // ----- từ file DMS (chỉ đọc)
    dmsSoCode: text('dms_so_code'),
    dmsStatus: text('dms_status'),
    dmsInvoicedAt: ts('dms_invoiced_at'),
    dmsDeliveredAt: ts('dms_delivered_at'),
    dmsSeenAt: ts('dms_seen_at'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: created(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [
    index('vehicle_sales_branch_idx').on(t.branchId, t.createdAt),
    uniqueIndex('vehicle_sales_vin_uq').on(t.vin).where(sql`${t.vin} is not null and ${t.status} <> 'cancelled'`),
    uniqueIndex('vehicle_sales_dms_so_uq').on(t.dmsSoCode).where(sql`${t.dmsSoCode} is not null`),
  ],
);
