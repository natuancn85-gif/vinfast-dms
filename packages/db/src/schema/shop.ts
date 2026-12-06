/**
 * T16 Web bán hàng, kênh online (bản đầu): danh sách xe đăng lên web (chọn tay, giá lấy từ bảng giá), khách để lại thông tin
 * (tư vấn / lái thử / giữ xe) → tư vấn bán hàng gọi lại, đổi thành khách, gắn đơn bán xe. Chưa nhận tiền online.
 */
import { boolean, index, integer, pgEnum, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { branches, companies, created, ts } from './core.js';
import { customers } from './cash.js';
import { users } from './ledger.js';
import { vehicleSales } from './vehicle-sales.js';

export const shopListings = pgTable(
  'shop_listings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    productCode: text('product_code').notNull(),
    title: text('title').notNull(),
    description: text('description'),
    /** Ảnh: đường dẫn https (ảnh VinFast công bố hoặc ảnh cửa hàng tự chụp). */
    imageUrl: text('image_url'),
    published: boolean('published').notNull().default(false),
    sortOrder: integer('sort_order').notNull().default(0),
    updatedBy: uuid('updated_by').references(() => users.id),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex('shop_listings_code_uq').on(t.companyId, t.productCode)],
);

export const leadKind = pgEnum('lead_kind', ['consult', 'test_ride', 'hold']);
export const leadStatus = pgEnum('lead_status', ['new', 'contacted', 'appointment', 'won', 'lost']);

export const onlineLeads = pgTable(
  'online_leads',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branches.id),
    kind: leadKind('kind').notNull(),
    name: text('name').notNull(),
    phone: text('phone').notNull(),
    productCode: text('product_code'),
    preferredAt: ts('preferred_at'),
    note: text('note'),
    /** Lúc khách tick đồng ý cho cửa hàng dùng thông tin để liên hệ (bảo vệ dữ liệu cá nhân). */
    consentAt: ts('consent_at').notNull(),
    status: leadStatus('status').notNull().default('new'),
    assignedTo: uuid('assigned_to').references(() => users.id),
    contactedAt: ts('contacted_at'),
    appointmentAt: ts('appointment_at'),
    closedReason: text('closed_reason'),
    customerId: uuid('customer_id').references(() => customers.id),
    vehicleSaleId: uuid('vehicle_sale_id').references(() => vehicleSales.id),
    /** Băm địa chỉ máy gửi (chống gửi dồn), không lưu địa chỉ gốc. */
    sourceHash: text('source_hash'),
    createdAt: created(),
  },
  (t) => [index('online_leads_branch_idx').on(t.branchId, t.status, t.createdAt), index('online_leads_phone_idx').on(t.phone, t.createdAt)],
);
