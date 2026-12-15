/**
 * T03 Danh mục hàng hóa và bảng giá theo mã VinFast.
 *
 * Mã hàng = mã sản phẩm DMS (`product_code`, cùng khóa với `stock_ledger.product_code`). Hàng ngoài tự đặt mã.
 * Giá: không sửa, không xóa; đổi giá = thêm dòng mới có ngày hiệu lực. Giá tại một thời điểm = dòng hiệu lực mới nhất.
 */
import { sql } from 'drizzle-orm';
import { boolean, check, date, index, integer, numeric, pgEnum, pgTable, primaryKey, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { branches, companies, created, money, ts } from './core.js';
import { dmsImportBatches } from './dms.js';
import { users } from './ledger.js';

/** Xe máy điện, pin, phụ tùng, phụ kiện, hàng ngoài (không phải hàng VinFast), công việc xưởng (giờ công). */
export const itemKind = pgEnum('item_kind', ['vehicle', 'battery', 'part', 'accessory', 'external', 'labor']);
/** Xe theo Số khung, pin theo serial; còn lại theo số lượng. */
export const itemTracking = pgEnum('item_tracking', ['serial', 'qty', 'none']);
export const catalogSource = pgEnum('catalog_source', ['dms', 'manual']);
/** retail: giá bán lẻ (bán quầy, xưởng, bảng giá xe); wholesale: đơn giá bán buôn VinFast (tham khảo giá vốn). */
export const priceKind = pgEnum('price_kind', ['retail', 'wholesale']);

export const items = pgTable(
  'items',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    kind: itemKind('kind').notNull(),
    /** Mã sản phẩm DMS (hàng VinFast) hoặc mã tự đặt (hàng ngoài, công việc). */
    productCode: text('product_code').notNull(),
    name: text('name').notNull(),
    /** Tên trên DMS lần gần nhất (để biết DMS đổi tên). */
    dmsName: text('dms_name'),
    /** Ngành hàng DMS, nguyên chữ. */
    dmsCategory: text('dms_category'),
    uom: text('uom'),
    tracking: itemTracking('tracking').notNull(),
    /** Mẫu xe (chỉ xe). */
    model: text('model'),
    /** W24: màu xe (chọn từ danh sách khi bán, tránh gõ nhầm). */
    color: text('color'),
    /** W24: hàng dùng làm quà tặng kèm xe (vẫn nhập kho, kiểm kê như hàng thường). */
    isGift: boolean('is_gift').notNull().default(false),
    barcodes: text('barcodes').array().notNull().default(sql`'{}'::text[]`),
    /** % thuế GTGT. Trống = theo mặc định của loại hàng. */
    vatRate: integer('vat_rate'),
    source: catalogSource('source').notNull(),
    active: boolean('active').notNull().default(true),
    /** T11: hạng mục không được bảo hành (má phanh, lốp, cầu chì, bóng đèn, vật tư định kỳ…). */
    wtyExcluded: boolean('wty_excluded').notNull().default(false),
    /** W28 (trang Hàng hóa như KiotViet): nhóm hàng, thương hiệu, vị trí, nhà cung cấp, định mức tồn, ghi chú. */
    groupName: text('group_name'),
    brand: text('brand'),
    location: text('location'),
    /** W35: kho để hàng (tên kho, giống nhau ở mọi chi nhánh). Trống = theo loại hàng (Kho phụ tùng; quà tặng: Kho quà tặng). */
    homeWarehouse: text('home_warehouse'),
    supplier: text('supplier'),
    minStock: numeric('min_stock', { precision: 18, scale: 3 }),
    maxStock: numeric('max_stock', { precision: 18, scale: 3 }),
    note: text('note'),
    createdAt: created(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('items_company_code_uq').on(t.companyId, t.productCode),
    index('items_barcodes_idx').using('gin', t.barcodes),
    check('items_vat_rate_ck', sql`${t.vatRate} is null or ${t.vatRate} between 0 and 100`),
  ],
);

export const itemPrices = pgTable(
  'item_prices',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    itemId: uuid('item_id')
      .notNull()
      .references(() => items.id),
    kind: priceKind('kind').notNull(),
    /** Trống = mọi chi nhánh; có = giá riêng chi nhánh (ưu tiên hơn). */
    branchId: uuid('branch_id').references(() => branches.id),
    price: money('price').notNull(),
    effectiveFrom: ts('effective_from').notNull(),
    source: catalogSource('source').notNull(),
    dmsBatchId: uuid('dms_batch_id').references(() => dmsImportBatches.id),
    note: text('note'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: created(),
  },
  (t) => [
    index('item_prices_lookup_idx').on(t.itemId, t.kind, t.effectiveFrom),
    check('item_prices_price_ck', sql`${t.price} >= 0`),
  ],
);

/** W28: nhóm hàng (Tạo mới ở trang Hàng hóa). Hàng ghi tên nhóm ở `items.group_name`. */
export const itemGroups = pgTable(
  'item_groups',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    name: text('name').notNull(),
    createdAt: created(),
  },
  (t) => [uniqueIndex('item_groups_name_uq').on(t.companyId, t.name)],
);

/**
 * W30: bảng giá như KiotViet (anh dặn: tạo được nhiều bảng giá, bán buôn, bán lẻ…). "Bảng giá chung" = giá bán lẻ ở `item_prices`.
 * Bảng giá khác: giá riêng từng mã; mã không có trong bảng thì lấy giá chung. Hiệu lực theo ngày, theo chi nhánh (trống = mọi chi nhánh).
 */
export const priceBooks = pgTable(
  'price_books',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    name: text('name').notNull(),
    active: boolean('active').notNull().default(true),
    validFrom: date('valid_from', { mode: 'string' }),
    validTo: date('valid_to', { mode: 'string' }),
    branchIds: uuid('branch_ids').array().notNull().default(sql`'{}'::uuid[]`),
    /** W51 (tiêu chí 2.13): nhóm khách tự dùng bảng giá này khi bán (trống = chỉ chọn tay). */
    customerGroups: text('customer_groups').array().notNull().default(sql`'{}'::text[]`),
    note: text('note'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: created(),
  },
  (t) => [uniqueIndex('price_books_name_uq').on(t.companyId, t.name)],
);
export const priceBookItems = pgTable(
  'price_book_items',
  {
    bookId: uuid('book_id')
      .notNull()
      .references(() => priceBooks.id),
    itemId: uuid('item_id')
      .notNull()
      .references(() => items.id),
    price: money('price').notNull(),
    updatedBy: uuid('updated_by').references(() => users.id),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.bookId, t.itemId] }), check('price_book_items_price_ck', sql`${t.price} >= 0`)],
);

/**
 * W51 (tiêu chí 2.13): đơn vị quy đổi của mã hàng (hộp, thùng, bộ…). Tồn kho, giá vốn, sổ luôn tính theo đơn vị gốc (`items.uom`);
 * bán theo đơn vị quy đổi thì số lượng gốc = số lượng × `factor`, giá = giá đơn vị gốc × `factor`.
 */
export const itemUnits = pgTable(
  'item_units',
  {
    itemId: uuid('item_id')
      .notNull()
      .references(() => items.id),
    unit: text('unit').notNull(),
    factor: numeric('factor', { precision: 18, scale: 3 }).notNull(),
    barcode: text('barcode'),
    createdAt: created(),
  },
  (t) => [primaryKey({ columns: [t.itemId, t.unit] }), check('item_units_factor_ck', sql`${t.factor} > 1`), uniqueIndex('item_units_barcode_uq').on(t.barcode)],
);
