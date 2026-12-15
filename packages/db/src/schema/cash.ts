/**
 * T09 Quỹ và bán quầy: khách hàng, ca thu ngân, phiếu thu/chi, đơn bán lẻ.
 * Tiền và kho chỉ ghi qua bộ ghi sổ; bảng ở đây là phiếu và thông tin để kết ca, tra cứu.
 */
import { sql } from 'drizzle-orm';
import { boolean, check, date, index, integer, numeric, pgEnum, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { encryptedText } from '../pii.js';
import { branches, companies, created, money, ts, warehouses } from './core.js';
import { documents, users } from './ledger.js';

/** Khách hàng (dùng chung bán quầy, xưởng, bán xe). Dữ liệu thật chỉ ở máy chủ, không vào repo. */
export const customers = pgTable(
  'customers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    name: text('name').notNull(),
    /** SĐT đã chuẩn hóa (0xxxxxxxxx). */
    phone: text('phone'),
    taxCode: text('tax_code'),
    address: text('address'),
    /** Số CCCD 12 số (quét QR, T08). */
    idNo: encryptedText('id_no'),
    birthDate: date('birth_date', { mode: 'string' }),
    gender: text('gender'),
    /** W25: trường tùy chọn (như app kiot-dvnn của anh): để trống vẫn lưu được. */
    subPhone: text('sub_phone'),
    email: text('email'),
    /** Cá nhân / Tổ chức. */
    customerType: text('customer_type'),
    companyName: text('company_name'),
    province: text('province'),
    ward: text('ward'),
    /** Khách biết cửa hàng qua đâu (Đi ngang, Facebook, Người quen giới thiệu…). */
    source: text('source'),
    note: text('note'),
    /** W26: nhóm khách (Khách lẻ, Khách quen, Đại lý con…), như app kiot-dvnn. */
    groupName: text('group_name'),
    /** W29: khu vực (anh dặn: bỏ tỉnh / xã / địa chỉ chi tiết trên màn khách, thay bằng một ô Khu vực). */
    area: text('area'),
    /** W29: người tạo khách. */
    createdBy: uuid('created_by').references(() => users.id),
    /** W29: mã khách như KiotViet (KH000001); khách chuyển từ KiotViet giữ mã cũ. */
    code: text('code').default(sql`'KH' || lpad(nextval('customer_code_seq')::text, 6, '0')`),
    /** W39 (KiotViet): người phụ trách khách, Facebook. */
    ownerUserId: uuid('owner_user_id').references(() => users.id),
    facebook: text('facebook'),
    createdAt: created(),
  },
  (t) => [
    uniqueIndex('customers_company_code_uq').on(t.companyId, t.code).where(sql`${t.code} is not null`),
    uniqueIndex('customers_company_phone_uq').on(t.companyId, t.phone).where(sql`${t.phone} is not null`),
    uniqueIndex('customers_company_id_no_uq').on(t.companyId, t.idNo).where(sql`${t.idNo} is not null`),
  ],
);

export const shiftStatus = pgEnum('shift_status', ['open', 'pending_approval', 'closed']);

/** Ca thu ngân: mọi khoản thu/chi trên PM của người đó vào ca đang mở. */
export const cashShifts = pgTable(
  'cash_shifts',
  {
    id: uuid('id').primaryKey(),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branches.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    status: shiftStatus('status').notNull().default('open'),
    openingCash: money('opening_cash').notNull(),
    openedAt: ts('opened_at').notNull(),
    closedAt: ts('closed_at'),
    expectedCash: money('expected_cash'),
    countedCash: money('counted_cash'),
    diff: money('diff'),
    diffDocId: uuid('diff_doc_id').references(() => documents.id),
    approvedBy: uuid('approved_by').references(() => users.id),
    note: text('note'),
    /** W40 (anh chốt 08/12/2026): tiền mặt cuối ca nộp kế toán. Trống = chưa nộp (cảnh báo `SHIFT_CASH_NOT_HANDED`). */
    handedAt: ts('handed_at'),
    handedBy: uuid('handed_by').references(() => users.id),
    /** Nộp vào đâu: 'cash' (quỹ tiền mặt kế toán) hoặc 'bank' (nộp ngân hàng), theo cách nộp của chi nhánh. */
    handoverMethod: text('handover_method'),
    handoverDocId: uuid('handover_doc_id').references(() => documents.id),
    handoverBankRef: text('handover_bank_ref'),
  },
  (t) => [uniqueIndex('cash_shifts_one_open_uq').on(t.branchId, t.userId).where(sql`${t.status} = 'open'`), index('cash_shifts_branch_idx').on(t.branchId, t.openedAt)],
);

export const paymentDirection = pgEnum('payment_direction', ['in', 'out']);
export const paymentMethod = pgEnum('payment_method', ['cash', 'bank']);

/** W26: tài khoản ngân hàng của cửa hàng (nhiều tài khoản; quản lý thêm / sửa ở Kế toán → Tài khoản ngân hàng). */
export const bankAccounts = pgTable(
  'bank_accounts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    /** Trống = dùng cho mọi chi nhánh. */
    branchId: uuid('branch_id').references(() => branches.id),
    bankName: text('bank_name').notNull(),
    accountNo: text('account_no').notNull(),
    accountName: text('account_name').notNull(),
    isDefault: boolean('is_default').notNull().default(false),
    active: boolean('active').notNull().default(true),
    createdAt: created(),
  },
  (t) => [uniqueIndex('bank_accounts_no_uq').on(t.companyId, t.bankName, t.accountNo)],
);

/** Phiếu thu / chi (mỗi dòng một hình thức). Thu chuyển khoản, quẹt thẻ = `bank`. */
export const payments = pgTable(
  'payments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branches.id),
    shiftId: uuid('shift_id').references(() => cashShifts.id),
    direction: paymentDirection('direction').notNull(),
    method: paymentMethod('method').notNull(),
    amount: money('amount').notNull(),
    /** Nguồn: pos (bán quầy), debt (thu nợ khách), refund (trả lại khi hủy), expense (chi phí), deposit_bank (nộp tiền mặt vào ngân hàng)... */
    source: text('source').notNull(),
    refId: uuid('ref_id'),
    customerId: uuid('customer_id').references(() => customers.id),
    /** W32: tên người nộp / người nhận trên phiếu thu chi (khi không phải khách trong danh sách, hoặc ghi rõ người nộp thay). */
    partyName: text('party_name'),
    docId: uuid('doc_id')
      .notNull()
      .references(() => documents.id),
    note: text('note'),
    /** Mã giao dịch ngân hàng (bắt buộc với chuyển khoản, nộp tiền vào ngân hàng) để đối chiếu sao kê. */
    bankRef: text('bank_ref'),
    /** W26: tài khoản ngân hàng nhận / chi (cửa hàng có nhiều tài khoản). */
    bankAccountId: uuid('bank_account_id').references(() => bankAccounts.id),
    /** Đã khớp với một dòng sao kê ngân hàng. */
    reconciledAt: ts('reconciled_at'),
    reconciledBy: uuid('reconciled_by').references(() => users.id),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: created(),
  },
  (t) => [index('payments_shift_idx').on(t.shiftId), index('payments_doc_idx').on(t.docId), check('payments_amount_ck', sql`${t.amount} > 0`)],
);

export const saleStatus = pgEnum('sale_status', ['posted', 'cancelled']);

/** Đơn bán lẻ tại quầy (phụ tùng, phụ kiện, hàng ngoài). `id` = id chứng từ BL = Idempotency-Key. */
export const retailSales = pgTable(
  'retail_sales',
  {
    id: uuid('id').primaryKey(),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branches.id),
    warehouseId: uuid('warehouse_id')
      .notNull()
      .references(() => warehouses.id),
    shiftId: uuid('shift_id').references(() => cashShifts.id),
    customerId: uuid('customer_id').references(() => customers.id),
    status: saleStatus('status').notNull().default('posted'),
    total: money('total').notNull(),
    discount: money('discount').notNull(),
    paid: money('paid').notNull(),
    debt: money('debt').notNull(),
    /** Khách lấy hóa đơn: số HĐĐT nhập tay tới khi chốt nơi xuất (Q3). */
    invoiceRequested: boolean('invoice_requested').notNull().default(false),
    invoiceNo: text('invoice_no'),
    docId: uuid('doc_id').references(() => documents.id),
    cancelReason: text('cancel_reason'),
    createdBy: uuid('created_by').references(() => users.id),
    /** W34: người bán (người chốt khách); trống = người tạo. */
    sellerId: uuid('seller_id').references(() => users.id),
    createdAt: created(),
  },
  (t) => [index('retail_sales_branch_idx').on(t.branchId, t.createdAt)],
);

export const retailSaleLines = pgTable(
  'retail_sale_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    saleId: uuid('sale_id')
      .notNull()
      .references(() => retailSales.id),
    productCode: text('product_code').notNull(),
    name: text('name').notNull(),
    qty: numeric('qty', { precision: 18, scale: 3 }).notNull(),
    /** Giá niêm yết lúc bán (bảng giá T03). */
    listPrice: money('list_price').notNull(),
    discount: money('discount').notNull(),
    amount: money('amount').notNull(),
    vatRate: integer('vat_rate').notNull(),
    cost: money('cost').notNull(),
    /** Số lượng khách đã trả lại (phiếu TH). */
    returnedQty: numeric('returned_qty', { precision: 18, scale: 3 }).notNull().default('0'),
    /** W51: bán theo đơn vị quy đổi (hộp, thùng…): tên đơn vị và số lượng theo đơn vị đó. `qty` luôn là đơn vị gốc. */
    unit: text('unit'),
    unitQty: numeric('unit_qty', { precision: 18, scale: 3 }),
  },
  (t) => [index('retail_sale_lines_sale_idx').on(t.saleId)],
);

export const approvalStatus = pgEnum('approval_status', ['pending', 'approved', 'rejected', 'used']);

/**
 * Xin duyệt (W9): việc vượt ngưỡng của nhân viên (chi quá mức, bán nợ, giảm giá, giá xưởng, ngày lấy giá…).
 * Nhân viên gửi → quản lý duyệt trên điện thoại → nhân viên bấm lại, lệnh mang `approvalId` và dùng một lần.
 * Quản lý tự làm việc vượt ngưỡng cũng ghi một dòng `self = true` để chủ đại lý xem lại.
 */
export const approvalRequests = pgTable(
  'approval_requests',
  {
    id: uuid('id').primaryKey(),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branches.id),
    kind: text('kind').notNull(),
    /** Số tiền cần duyệt (đồng), nếu có. Duyệt cho số này thì dùng được cho số nhỏ hơn hoặc bằng. */
    amount: money('amount'),
    summary: text('summary').notNull(),
    status: approvalStatus('status').notNull().default('pending'),
    self: boolean('self').notNull().default(false),
    requestedBy: uuid('requested_by')
      .notNull()
      .references(() => users.id),
    decidedBy: uuid('decided_by').references(() => users.id),
    decidedAt: ts('decided_at'),
    decisionNote: text('decision_note'),
    usedAt: ts('used_at'),
    createdAt: created(),
  },
  (t) => [index('approval_requests_branch_idx').on(t.branchId, t.status, t.createdAt)],
);

/**
 * W51 vòng 4 (tiêu chí 2.16): số hóa đơn điều chỉnh giảm cho phiếu trả hàng (chứng từ TH) của đơn đã xuất hóa đơn điện tử.
 * Bảng riêng vì chứng từ đã ghi sổ không sửa được (trigger khóa sổ, W51).
 */
export const einvoiceAdjustments = pgTable('einvoice_adjustments', {
  docId: uuid('doc_id')
    .primaryKey()
    .references(() => documents.id),
  branchId: uuid('branch_id')
    .notNull()
    .references(() => branches.id),
  invoiceNo: text('invoice_no').notNull(),
  createdBy: text('created_by').notNull(),
  createdAt: created(),
});
