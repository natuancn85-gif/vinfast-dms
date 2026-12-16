/** Zod schema dùng chung giữa API và web. */
import { z } from 'zod';

export const alertDto = z.object({ code: z.string(), refId: z.string().optional(), dmsRef: z.string().optional(), message: z.string() });

export const dmsImportSummaryDto = z.object({
  batchId: z.string().uuid(),
  duplicate: z.boolean(),
  screen: z.string().nullable(),
  dmsScreen: z.string().nullable(),
  dealerCode: z.string().nullable(),
  rowCount: z.number().int(),
  errorRows: z.array(z.object({ rowNo: z.number().int(), errors: z.array(z.object({ field: z.string(), message: z.string() })) })),
  missingRequired: z.array(z.string()),
  unknownColumns: z.array(z.string()),
  linked: z.number().int(),
  alerts: z.array(alertDto),
});
export type DmsImportSummary = z.infer<typeof dmsImportSummaryDto>;
export type AlertDto = z.infer<typeof alertDto>;

export const loginDto = z.object({ username: z.string().min(1).max(100), password: z.string().min(1).max(200) });
export const changePasswordDto = z.object({ oldPassword: z.string().min(1).max(200), newPassword: z.string().min(1).max(200) });
/** W51: bước 2 của đăng nhập (mã 6 số từ app Authenticator). */
export const loginTotpDto = z.object({ ticket: z.string().min(10).max(1000), code: z.string().trim().regex(/^\d{6}$/, 'Mã gồm 6 chữ số') });
export const totpCodeDto = z.object({ code: z.string().trim().regex(/^\d{6}$/, 'Mã gồm 6 chữ số') });
/** W51: PIN 4–6 số cho máy đã ghi nhớ. */
export const pinDto = z.object({ pin: z.string().regex(/^\d{4,6}$/, 'PIN gồm 4 đến 6 chữ số') });
export const pinLoginDto = z.object({ deviceId: z.string().uuid(), deviceSecret: z.string().min(20).max(200), pin: z.string().regex(/^\d{4,6}$/, 'PIN gồm 4 đến 6 chữ số') });

// ---------------------------------------------------------------- T03 danh mục, bảng giá
export const ITEM_KINDS = ['vehicle', 'battery', 'part', 'accessory', 'external', 'labor'] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];
export const ITEM_KIND_LABEL: Record<ItemKind, string> = {
  vehicle: 'Xe máy điện',
  battery: 'Pin',
  part: 'Phụ tùng',
  accessory: 'Phụ kiện',
  external: 'Hàng ngoài',
  labor: 'Công việc xưởng',
};
/** Tiền gửi lên dạng chuỗi chữ số đồng (không số lẻ), ví dụ "350000". */
const moneyStr = z.string().regex(/^\d{1,15}$/, 'Giá là số đồng, không dấu chấm, không số lẻ');
const code = z.string().trim().min(1).max(60).regex(/^[A-Za-z0-9._\-/]+$/, 'Mã chỉ gồm chữ không dấu, số, . _ - /');

export const createItemDto = z.object({
  kind: z.enum(ITEM_KINDS),
  productCode: code,
  name: z.string().trim().min(1).max(200),
  uom: z.string().trim().max(20).optional(),
  model: z.string().trim().max(60).optional(),
  color: z.string().trim().max(60).optional(),
  isGift: z.boolean().optional(),
  barcodes: z.array(z.string().trim().min(1).max(60)).max(10).optional(),
  vatRate: z.number().int().min(0).max(100).optional(),
  /** W28: thông tin như KiotViet. */
  groupName: z.string().trim().max(80).optional(),
  brand: z.string().trim().max(80).optional(),
  location: z.string().trim().max(80).optional(),
  /** W35: kho để hàng (tên kho chung mọi chi nhánh). */
  homeWarehouse: z.string().trim().max(80).optional(),
  supplier: z.string().trim().max(120).optional(),
  minStock: z.string().regex(/^\d{1,9}(\.\d{1,3})?$/).optional(),
  maxStock: z.string().regex(/^\d{1,9}(\.\d{1,3})?$/).optional(),
  note: z.string().trim().max(500).optional(),
});
export const updateItemDto = createItemDto
  .pick({ name: true, uom: true, model: true, color: true, isGift: true, barcodes: true, vatRate: true, groupName: true, brand: true, location: true, homeWarehouse: true, supplier: true, note: true })
  .extend({
    active: z.boolean().optional(),
    vatRate: z.number().int().min(0).max(100).nullable().optional(),
    minStock: z.string().regex(/^\d{1,9}(\.\d{1,3})?$/).nullable().optional(),
    maxStock: z.string().regex(/^\d{1,9}(\.\d{1,3})?$/).nullable().optional(),
  })
  .partial();
export const setPriceDto = z.object({
  kind: z.enum(['retail', 'wholesale']).default('retail'),
  price: moneyStr,
  /** ISO; trống = ngay bây giờ. Không đặt lùi ngày. */
  effectiveFrom: z.string().datetime({ offset: true }).optional(),
  /** true = chỉ chi nhánh đang chọn; false = mọi chi nhánh. */
  branchOnly: z.boolean().default(false),
  note: z.string().trim().max(300).optional(),
});
export type CreateItem = z.infer<typeof createItemDto>;
export type UpdateItem = z.infer<typeof updateItemDto>;
export type SetPrice = z.infer<typeof setPriceDto>;
/** Dán bảng giá hàng loạt (W11): cùng loại giá, cùng phạm vi cho cả bảng; tất cả hoặc không. */
export const bulkPriceDto = z.object({
  kind: z.enum(['retail', 'wholesale']).default('retail'),
  effectiveFrom: z.string().datetime({ offset: true }).optional(),
  branchOnly: z.boolean().default(false),
  note: z.string().trim().max(300).optional(),
  lines: z.array(z.object({ productCode: z.string().trim().min(1).max(60), price: moneyStr })).min(1).max(2000),
});
export type BulkPrice = z.infer<typeof bulkPriceDto>;
/** W35: thêm kho, tạo cùng lúc ở mọi chi nhánh. */
export const WAREHOUSE_PURPOSES = ['main', 'gift', 'showroom', 'consignment', 'scrap'] as const;
export const createWarehouseDto = z.object({ name: z.string().trim().min(2).max(60), kind: z.enum(WAREHOUSE_PURPOSES) });

// ---------------------------------------------------------------- T04 kho: chuyển kho, kiểm kê
const qtyStr = z.string().regex(/^\d{1,9}(\.\d{1,3})?$/, 'Số lượng là số không âm, tối đa 3 chữ số lẻ');
/** W43 (thử nghiệm 09/12): số lượng bán / chuyển / xuất phải lớn hơn 0 (trước nhận 0 → hóa đơn 0đ). */
const qtyPos = qtyStr.refine((v) => Number(v) > 0, 'Số lượng phải lớn hơn 0');
export const docRefDto = z.object({ ref: z.string().trim().min(3).max(200), name: z.string().trim().max(120) });
export const transferLineDto = z.union([
  z.object({ serial: z.string().trim().min(3).max(40) }),
  z.object({ productCode: z.string().trim().min(1).max(60), qty: qtyPos }),
]);
export const createTransferDto = z
  .object({
    fromWarehouseId: z.string().uuid(),
    toWarehouseId: z.string().uuid().optional(),
    /** W30: chọn chi nhánh nhận: hàng vào kho cùng loại ở chi nhánh đó. */
    toBranchId: z.string().uuid().optional(),
    lines: z.array(transferLineDto).min(1).max(500),
    note: z.string().trim().max(300).optional(),
    /** W28: chuyển chi nhánh: người nhận bên chi nhánh nhận, chứng từ tải lên. */
    receiverId: z.string().uuid().optional(),
    docs: z.array(docRefDto).max(10).optional(),
    /** W30: Lưu tạm (chưa xuất kho). */
    draft: z.boolean().optional(),
  })
  .refine((d) => !!d.toWarehouseId || !!d.toBranchId, { message: 'Chọn kho hoặc chi nhánh nhận.', path: ['toBranchId'] });
/** W28: xuất dùng nội bộ / xuất hủy. */
export const stockIssueDto = z.object({
  warehouseId: z.string().uuid(),
  kind: z.enum(['internal', 'scrap']),
  reason: z.string().trim().min(3).max(300),
  lines: z.array(transferLineDto).min(1).max(200),
  docs: z.array(docRefDto).max(10).optional(),
});
export type StockIssueIn = z.infer<typeof stockIssueDto>;
export const STOCK_COUNT_KINDS = ['vehicle_scan', 'cycle'] as const;
export const createCountDto = z.object({
  warehouseId: z.string().uuid(),
  kind: z.enum(STOCK_COUNT_KINDS),
  /** Đếm xoay vòng: các kệ đếm hôm nay. Trống = cả kho. */
  locationIds: z.array(z.string().uuid()).max(50).optional(),
});
export const countEntryDto = z.object({
  /** Quét xe/pin: danh sách serial thấy thực tế (gửi lại cả danh sách mỗi lần). */
  serials: z.array(z.string().trim().min(3).max(40)).max(2000).optional(),
  /** Phụ tùng: số đếm từng mã (theo kệ nếu có). */
  // W43 (Gemini H3): qty null = xóa số đã đếm (ô bị xóa trắng).
  counts: z.array(z.object({ productCode: z.string().trim().min(1).max(60), locationId: z.string().uuid().nullable().optional(), qty: qtyStr.nullable() })).max(2000).optional(),
});
export const decideCountDto = z.object({ approve: z.boolean(), note: z.string().trim().max(300).optional() });
export type CreateTransfer = z.infer<typeof createTransferDto>;
export type CreateCount = z.infer<typeof createCountDto>;
export type CountEntry = z.infer<typeof countEntryDto>;

// ---------------------------------------------------------------- T05 nhận hàng
const qtyStr5 = z.string().regex(/^\d{1,9}(\.\d{1,3})?$/, 'Số lượng là số không âm, tối đa 3 chữ số lẻ');
export const receiveVehiclesDto = z.object({
  warehouseId: z.string().uuid(),
  vehicles: z
    .array(
      z.object({
        vin: z.string().trim().min(5).max(40),
        engineNo: z.string().trim().max(40).optional(),
        batterySerial: z.string().trim().max(40).optional(),
        productCode: z.string().trim().max(60).optional(),
        // W52 (anh dặn 16/12/2026: mọi việc nhập tay được, file DMS chỉ để đối chiếu): giá nhập gõ tay từng xe. Trống = lấy giá trên DO (nếu có).
        unitCost: z.string().regex(/^\d{1,15}$/, 'Giá nhập là số đồng, không dấu chấm, không số lẻ').optional(),
      }),
    )
    .min(1)
    .max(100),
});
export const receiveDoDto = z.object({
  warehouseId: z.string().uuid(),
  /** Chỉ dòng lệch. Trống = Nhận đủ. */
  edits: z.array(z.object({ productCode: z.string().trim().min(1).max(60), qty: qtyStr5, reason: z.string().trim().max(300).optional() })).max(500).default([]),
});
/** W52: gõ giá nhập cho xe đã nhận tạm (chưa có giá vốn), không cần chờ file DO. */
export const setStubCostDto = z.object({ unitCost: z.string().regex(/^[1-9]\d{0,14}$/, 'Giá nhập là số đồng lớn hơn 0, không dấu chấm, không số lẻ') });
export const receiveManualDto = z.object({
  warehouseId: z.string().uuid(),
  supplier: z.string().trim().min(1).max(200),
  /** W39: NCC trong danh mục (khi có thì tên lấy theo danh mục, công nợ ghi theo NCC). */
  supplierId: z.string().uuid().optional(),
  lines: z.array(z.object({ productCode: z.string().trim().min(1).max(60), qty: qtyStr5, unitCost: z.string().regex(/^\d{1,15}$/, 'Giá nhập là số đồng, không dấu chấm, không số lẻ') })).min(1).max(500),
  note: z.string().trim().max(300).optional(),
});

// ---------------------------------------------------------------- T06 đặt hàng
export const createPurchaseDto = z
  .object({
    orderType: z.enum(['reserve', 'urgent']).default('reserve'),
    /** Đơn Khẩn: Số LSC tham chiếu (bắt buộc). */
    dmsRoNo: z.string().trim().max(60).optional(),
    desiredDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Ngày mong muốn nhận hàng dạng năm-tháng-ngày').optional(),
    lines: z.array(z.object({ productCode: z.string().trim().min(1).max(60), qty: z.number().int().min(1).max(100000), suggestedQty: z.number().int().min(0).optional() })).min(1).max(500),
    note: z.string().trim().max(300).optional(),
  })
  .refine((v) => v.orderType !== 'urgent' || !!v.dmsRoNo, { message: 'Đơn Khẩn phải ghi Số LSC tham chiếu' });
export type CreatePurchase = z.infer<typeof createPurchaseDto>;

// ---------------------------------------------------------------- T09 quỹ, bán quầy
const moneyStr9 = z.string().regex(/^\d{1,15}$/, 'Số tiền là số đồng, không dấu chấm, không số lẻ');
const qtyStr9 = z.string().regex(/^\d{1,9}(\.\d{1,3})?$/, 'Số lượng là số dương, tối đa 3 chữ số lẻ').refine((v) => Number(v) > 0, 'Số lượng phải lớn hơn 0');
export const createCustomerDto = z.object({
  name: z.string().trim().min(1).max(200),
  phone: z.string().trim().max(20).optional(),
  taxCode: z.string().trim().max(20).optional(),
  address: z.string().trim().max(300).optional(),
  idNo: z.string().trim().regex(/^\d{12}$/, { error: 'Số CCCD 12 chữ số.' }).optional(),
  birthDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  gender: z.enum(['Nam', 'Nữ']).optional(),
  // W25: trường tùy chọn (theo app kiot-dvnn của anh). Chỉ cần tên; bán xe cần thêm SĐT. Ô để trống thì bỏ qua.
  subPhone: z.string().trim().max(20).optional(),
  email: z.union([z.literal(''), z.string().trim().email({ error: 'Email không đúng.' }).max(120)]).optional(),
  customerType: z.enum(['Cá nhân', 'Tổ chức']).optional(),
  companyName: z.string().trim().max(200).optional(),
  province: z.string().trim().max(100).optional(),
  ward: z.string().trim().max(100).optional(),
  source: z.string().trim().max(100).optional(),
  note: z.string().trim().max(2000).optional(),
  /** W26: nhóm khách. */
  groupName: z.string().trim().max(60).optional(),
  /** W29: khu vực (thay tỉnh / xã / địa chỉ). */
  area: z.string().trim().max(150).optional(),
  /** W39 (KiotViet): người phụ trách (tài khoản nhân viên), Facebook. Chuỗi rỗng = bỏ. */
  ownerUserId: z.union([z.literal(''), z.string().uuid()]).optional(),
  facebook: z.string().trim().max(200).optional(),
});
/** W25: sửa thông tin khách (bổ sung sau). Ô gửi chuỗi rỗng = xóa ô đó. */
export const updateCustomerDto = createCustomerDto.partial();
export type CustomerIn = z.infer<typeof createCustomerDto>;
/** Mã giao dịch ngân hàng (ghi trên sao kê) để đối chiếu. */
const bankRef = z.string().trim().min(3).max(60);
/** Phiếu xin duyệt đã được quản lý duyệt (W9). */
const approvalId = z.string().uuid().optional();
/** Một dòng thu/chi: chuyển khoản phải ghi mã giao dịch. `deposit` = trừ tiền cọc khách còn lại (W10, không vào két). */
export const payLineDto = z
  .object({ method: z.enum(['cash', 'bank', 'deposit']), amount: moneyStr9, ref: bankRef.optional(), bankAccountId: z.string().uuid().optional() })
  .refine((p) => p.method !== 'bank' || !!p.ref, { message: 'Chuyển khoản phải ghi mã giao dịch ngân hàng.', path: ['ref'] });
export const openShiftDto = z.object({
  openingCash: moneyStr9,
  /** Bắt buộc khi tiền đầu ca khác tiền đếm cuối ca trước (W13): chênh lệch đi đâu. */
  note: z.string().trim().min(3).max(300).optional(),
  /** W14: tiền đầu ca ÍT hơn cuối ca trước → quản lý duyệt (phiếu xin duyệt đã duyệt). */
  approvalId: z.string().uuid().optional(),
});
export const closeShiftDto = z.object({ countedCash: moneyStr9, note: z.string().trim().max(300).optional() });
export const voucherDto = z.object({
  /** W39: supplier_pay = chi trả nợ nhà cung cấp; other_in = thu khác (không gắn công nợ). */
  kind: z.enum(['debt', 'expense', 'deposit_bank', 'deposit_refund', 'supplier_pay', 'other_in']),
  /** W39: loại thu / loại chi trong danh mục (cờ hạch toán KQKD đi theo loại). */
  categoryId: z.string().uuid().optional(),
  /** W39: nhà cung cấp (chi trả NCC). */
  supplierId: z.string().uuid().optional(),
  method: z.enum(['cash', 'bank']).default('cash'),
  amount: moneyStr9,
  customerId: z.string().uuid().optional(),
  /** W32: người nộp / người nhận. */
  partyName: z.string().trim().max(200).optional(),
  note: z.string().trim().max(300).optional(),
  /** Mã giao dịch: bắt buộc khi chuyển khoản và khi nộp tiền vào ngân hàng. */
  bankRef: bankRef.optional(),
  /** W40 (Gemini vòng 14): tài khoản ngân hàng (chuyển khoản / nộp ngân hàng); trống = tài khoản mặc định. */
  bankAccountId: z.string().uuid().optional(),
  approvalId,
});
/** Đối chiếu sao kê ngân hàng: dán các dòng sao kê (ngày, số tiền có dấu, mã/nội dung). */
export const bankReconcileDto = z.object({
  /** W40: sao kê của tài khoản nào (có thì chỉ khớp với dòng của tài khoản đó; dòng cũ chưa gắn tài khoản vẫn khớp). */
  bankAccountId: z.string().uuid().optional(),
  lines: z.array(z.object({ date: z.string().trim().max(30).optional(), amount: z.string().regex(/^-?\d{1,15}$/), text: z.string().trim().max(500) })).min(1).max(2000),
});
/** Sửa hình thức một dòng thu/chi (nhầm tiền mặt ↔ chuyển khoản). */
export const paymentFixDto = z.object({ method: z.enum(['cash', 'bank']), bankRef: bankRef.optional(), reason: z.string().trim().min(3).max(300) });
/** W30: bảng giá (bán buôn, khách quen…). */
const ymdStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const priceBookDto = z.object({
  name: z.string().trim().min(1).max(80),
  active: z.boolean().optional(),
  validFrom: ymdStr.nullable().optional(),
  validTo: ymdStr.nullable().optional(),
  branchIds: z.array(z.string().uuid()).max(50).optional(),
  note: z.string().trim().max(300).nullable().optional(),
  /** W51: nhóm khách tự dùng bảng giá này khi bán. */
  customerGroups: z.array(z.string().trim().min(1).max(60)).max(20).optional(),
  copyPct: z.number().min(-90).max(500).optional(),
});
export const priceBookPricesDto = z.object({
  lines: z.array(z.object({ productCode: z.string().trim().min(1).max(60), price: z.union([moneyStr9, z.literal(''), z.null()]) })).min(1).max(2000),
});
/** W51: đơn vị quy đổi của mã hàng. */
export const itemUnitsDto = z.object({
  units: z.array(z.object({ unit: z.string().trim().min(1).max(20), factor: z.string().regex(/^\d{1,9}(\.\d{1,3})?$/, 'Số quy đổi là số, tối đa 3 chữ số lẻ'), barcode: z.string().trim().max(60).nullable().optional() })).max(10),
});
export const createSaleDto = z.object({
  warehouseId: z.string().uuid(),
  customerId: z.string().uuid().optional(),
  /** W51: `unit` = bán theo đơn vị quy đổi (hộp, thùng…); trống = đơn vị gốc. */
  lines: z.array(z.object({ productCode: z.string().trim().min(1).max(60), qty: qtyStr9, discount: moneyStr9.optional(), unit: z.string().trim().max(20).optional() })).min(1).max(200),
  payments: z.array(payLineDto).max(5).default([]),
  invoiceRequested: z.boolean().optional(),
  approvalId,
  /** W30: bán theo bảng giá (trống = bảng giá chung). */
  priceBookId: z.string().uuid().optional(),
  /** W34: người bán (nhân viên chốt khách); trống = người đang đăng nhập. */
  sellerId: z.string().uuid().optional(),
});
/** Khách trả lại một phần đơn quầy. */
export const saleReturnDto = z.object({
  lines: z.array(z.object({ productCode: z.string().trim().min(1).max(60), qty: qtyStr9 })).min(1).max(200),
  /** `deposit` = giữ làm tiền cọc của khách (W10b). */
  method: z.enum(['cash', 'bank', 'deposit']).default('cash'),
  bankRef: bankRef.optional(),
  /** QA 14/12: tài khoản chuyển trả; trống = tài khoản đã nhận tiền của đơn. */
  bankAccountId: z.string().uuid().optional(),
  reason: z.string().trim().min(3).max(300),
  approvalId,
});

// ---------------------------------------------------------------- T08 bán xe
export const vehiclePayDto = payLineDto;
/** W47: trả góp trên đơn xe. */
export const installmentDto = z.object({
  financeCompanyId: z.string().uuid(),
  amount: z.string().regex(/^[1-9]\d{0,14}$/, 'Số tiền trả góp là số đồng lớn hơn 0, không dấu chấm'),
  contractNo: z.string().trim().max(60).optional(),
});
export type InstallmentIn = z.infer<typeof installmentDto>;
/** W47: đổi trả thẳng ↔ trả góp trên đơn chưa giao. */
export const setInstallmentDto = z.object({ installment: installmentDto.nullable() });
export const financeCompanyDto = z.object({
  name: z.string().trim().min(2).max(120),
  phone: z.string().trim().max(30).optional(),
  note: z.string().trim().max(300).optional(),
  active: z.boolean().default(true),
});
/** W47: phiếu tiền đơn vị trả góp chuyển về, chia vào từng xe. Tổng các dòng phải bằng số tiền về. */
export const financeReceiptDto = z.object({
  financeCompanyId: z.string().uuid(),
  amount: z.string().regex(/^[1-9]\d{0,14}$/, 'Số tiền là số đồng lớn hơn 0, không dấu chấm'),
  bankRef: z.string().trim().min(6).max(60),
  bankAccountId: z.string().uuid().optional(),
  receivedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  note: z.string().trim().max(300).optional(),
  lines: z
    .array(z.object({ vehicleSaleId: z.string().uuid(), amount: z.string().regex(/^[1-9]\d{0,14}$/, 'Số tiền từng xe lớn hơn 0') }))
    .min(1)
    .max(100),
});
export type FinanceReceiptIn = z.infer<typeof financeReceiptDto>;
export const vehicleAttachmentDto = z.object({ ref: z.string().regex(/^photo:[0-9a-f-]{36}$/), name: z.string().trim().min(1).max(120) });
export const createVehicleSaleDto = z.object({
  customerId: z.string().uuid(),
  /** Mã xe trong danh mục (giá theo bảng giá). */
  productCode: z.string().trim().min(1).max(60),
  model: z.string().trim().min(1).max(60),
  color: z.string().trim().max(60).optional(),
  /** Như DMS: Thuê pin / Mua pin (chữ DMS, bản tạm). */
  batteryService: z.string().trim().min(1).max(60),
  /** Xe MAX bán kèm pin: mã pin để lấy giá. */
  batteryProductCode: z.string().trim().min(1).max(60).optional(),
  /** Ngày lấy giá YYYY-MM-DD, mặc định hôm nay. */
  priceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  discount: moneyStr9.optional(),
  /** W25: mã chương trình giảm giá của VinFast (chính sách claim DC) áp cho đơn: giảm cho khách đúng số tiền chương trình. */
  vfProgramCode: z.string().trim().min(1).max(60).optional(),
  /** Hẹn khách trả đủ / nhận xe. */
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  vin: z.string().trim().min(5).max(30).optional(),
  payments: z.array(vehiclePayDto).max(5).default([]),
  /** W24: hàng bán kèm (accessory: có giá) và quà tặng (gift: 0đ, mã phải đánh dấu quà). */
  extras: z
    .array(z.object({ kind: z.enum(['accessory', 'gift']), productCode: z.string().trim().min(1).max(60), qty: qtyPos, discount: moneyStr9.optional() }))
    .max(30)
    .default([]),
  /** W24: tài liệu chương trình VinFast (ảnh / PDF đã tải lên). */
  attachments: z.array(vehicleAttachmentDto).max(10).default([]),
  approvalId,
  /** W30: hàng bán kèm theo bảng giá (giá xe luôn theo giá VinFast). */
  priceBookId: z.string().uuid().optional(),
  /** W34: người bán (nhân viên chốt khách); trống = người đang đăng nhập. */
  sellerId: z.string().uuid().optional(),
  /** W47: trả góp: đơn vị trả góp + số tiền đơn vị đó trả cho đại lý. Không có = trả thẳng. */
  installment: installmentDto.optional(),
});
export const handoverDto = z.object({
  checklist: z.array(z.string().trim().min(1).max(100)).min(1).max(50),
  photos: z.array(z.string().trim().min(1).max(500)).max(20).default([]),
  /** Chữ ký khách (đường dẫn ảnh hoặc data URL ngắn). */
  signature: z.string().trim().min(1).max(200_000),
  approvalId,
});

// ---------------------------------------------------------------- T10 xưởng (W1)
export const PAY_TYPES = ['customer', 'warranty', 'internal'] as const;
export type PayType = (typeof PAY_TYPES)[number];
/** Chữ "Phân loại TT" khi chép sang DMS (BẢN TẠM, đối chiếu file 02). */
export const PAY_TYPE_LABEL: Record<PayType, string> = { customer: 'Khách hàng', warranty: 'Bảo hành', internal: 'Nội bộ' };
export const roLineDto = z.object({
  lineType: z.enum(['labor', 'part']),
  productCode: z.string().trim().min(1).max(60),
  qty: qtyStr9,
  payType: z.enum(PAY_TYPES).default('customer'),
  /** Công việc chưa có giá trong danh mục: gõ giá. */
  unitPrice: moneyStr9.optional(),
  discount: moneyStr9.optional(),
});
export const createRoDto = z.object({
  vin: z.string().trim().min(5).max(30),
  plateNo: z.string().trim().max(20).optional(),
  customerId: z.string().uuid(),
  odometer: z.number().int().min(0).max(10_000_000).optional(),
  serviceType: z.string().trim().max(60).optional(),
  templateCode: z.string().trim().max(40).optional(),
  promisedAt: z.string().datetime({ offset: true }).optional(),
  note: z.string().trim().max(500).optional(),
  lines: z.array(roLineDto).max(100).default([]),
  approvalId,
});
/** W29: màn Sửa chữa, bảo hành gộp (như Bán hàng): lập lệnh, xuất phụ tùng, (xong thì) thu tiền đóng lệnh trong một lần bấm. */
export const roQuickDto = createRoDto.omit({ templateCode: true, promisedAt: true }).extend({
  kind: z.enum(['repair', 'warranty']),
  /** true = xe xong, thu tiền, đóng lệnh; false = lưu lệnh đang sửa. */
  finish: z.boolean().default(false),
  payments: z.array(payLineDto).max(8).default([]),
});
export const roLinesDto = z.object({ lines: z.array(roLineDto).max(100), approvalId, baseVersion: z.string().max(40).optional() });
export const roIssueDto = z.object({
  warehouseId: z.string().uuid(),
  lines: z.array(z.object({ productCode: z.string().trim().min(1).max(60), qty: qtyStr9 })).min(1).max(100),
});
export const roCloseDto = z.object({ payments: z.array(payLineDto).max(5).default([]), approvalId });
export const serviceTemplateDto = z.object({
  code: z.string().trim().min(1).max(40),
  name: z.string().trim().min(1).max(200),
  lines: z.array(roLineDto.pick({ lineType: true, productCode: true, qty: true, payType: true })).min(1).max(50),
});

// ---------------------------------------------------------------- T07 dữ liệu đầu kỳ
export const OPENING_KINDS = ['parts', 'customers', 'vehicles', 'cash'] as const;
export type OpeningKind = (typeof OPENING_KINDS)[number];
export const openingCashDto = z.object({ cash: moneyStr9, bank: moneyStr9 });
export const openingVehiclesDto = z.object({
  warehouseId: z.string().uuid(),
  /** Giá vốn gõ tay cho xe không tìm được giá trên đơn giao hàng DMS. */
  costs: z.array(z.object({ vin: z.string().trim().min(5).max(30), cost: moneyStr9 })).max(2000).default([]),
});
export const goLiveDto = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) });
export const openingCancelDto = z.object({ reason: z.string().trim().min(3).max(300) });

// ---------------------------------------------------------------- T11 bảo hành (W1)
export const wtyPartDto = z.object({
  lineId: z.string().uuid(),
  newSerial: z.string().trim().min(1).max(60).optional(),
  oldSerial: z.string().trim().min(1).max(60),
  faultCode: z.string().trim().min(1).max(40),
  photos: z.array(z.string().trim().min(1).max(500)).min(1).max(20),
});
export const wtyPolicyDto = z.object({
  /** Mã xe (đầu mã) áp dụng, ví dụ EH9M. */
  modelPrefix: z.string().trim().min(1).max(60),
  months: z.number().int().min(1).max(240),
  maxKm: z.number().int().min(1).max(10_000_000).optional(),
});
export const wtyDecisionDto = z.object({
  roId: z.string().uuid(),
  dmsWcNo: z.string().trim().min(1).max(60),
  bearer: z.enum(['customer', 'dealer']),
  amount: moneyStr9,
  note: z.string().trim().max(300).optional(),
});

// ---------------------------------------------------------------- T12B: claim VinFast (DC, GSM)
const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Ngày dạng năm-tháng-ngày');

/** Chính sách hỗ trợ bán xe theo thông báo VinFast (gốc PM). `modelPrefix` trống = mọi mẫu. */
export const claimPolicyDto = z.object({
  code: z.string().trim().min(1).max(60),
  name: z.string().trim().min(1).max(200),
  modelPrefix: z.string().trim().max(60).optional(),
  amount: moneyStr9,
  validFrom: ymd,
  validTo: ymd.optional(),
  /** Có cần chứng từ tri ân khách (ảnh/giấy khách ký) trong hồ sơ không. */
  needsThanks: z.boolean().default(true),
  note: z.string().trim().max(300).optional(),
  /** W43: phiếu chủ đại lý đã duyệt (thêm / đổi tiền, mẫu xe, ngày). */
  approvalId: z.string().uuid().optional(),
});

export const claimBatchCreateDto = z.object({
  /** Đơn đã xuất hóa đơn tới hết ngày này (mặc định hôm nay). */
  upTo: ymd.optional(),
  note: z.string().trim().max(300).optional(),
});

export const claimBatchLinesDto = z.object({
  lines: z
    .array(
      z.object({
        vehicleSaleId: z.string().uuid(),
        included: z.boolean().optional(),
        invoiceNo: z.string().trim().min(1).max(40).optional(),
      }),
    )
    .min(1)
    .max(500),
});

export const claimBatchSentDto = z.object({
  /** Mã đề nghị DMS nếu đã thấy (không bắt buộc: file thứ Hai tự gắn). */
  dmsDcNo: z.string().trim().min(1).max(60).optional(),
});

export const claimBatchReopenDto = z.object({ reason: z.string().trim().min(3).max(300) });

// ---------------------------------------------------------------- T13: sổ công nợ VinFast, đối soát
export const VF_AR_ACCOUNTS = ['ar_vf_dc', 'ar_vf_warranty', 'ar_vf_gsm', 'ar_vf_other'] as const;

/**
 * Tiền với VinFast. in: VinFast trả tiền (Nợ ngân hàng / Có khoản VinFast nợ). out: đại lý trả VinFast (Nợ phải trả VF / Có ngân hàng).
 * offset: VinFast bù trừ khoản họ nợ vào tiền đại lý phải trả (Nợ phải trả VF / Có khoản VinFast nợ).
 * Mỗi dòng gắn một khoản (Mã DMS hoặc số chứng từ PM) để sổ theo dõi còn lại bao nhiêu.
 */
export const vfPaymentDto = z.object({
  kind: z.enum(['in', 'out', 'offset']),
  method: z.enum(['bank', 'cash']).default('bank'),
  txnDate: ymd.optional(),
  bankRef: z.string().trim().max(100).optional(),
  note: z.string().trim().max(300).optional(),
  /** Phiếu xin duyệt đã được duyệt (trả tiền VinFast cần quản lý / chủ đại lý duyệt). */
  approvalId: z.string().uuid().optional(),
  lines: z
    .array(
      z.object({
        account: z.enum(['ap_vf', ...VF_AR_ACCOUNTS]),
        ref: z.string().trim().min(1).max(100),
        amount: moneyStr9,
      }),
    )
    .min(1)
    .max(200),
});

export const vfReconDto = z.object({
  period: z.string().regex(/^(0?[1-9]|1[0-2])\/\d{4}$/, 'Kỳ dạng tháng/năm, ví dụ 11/2026'),
  group: z.enum(['vehicle', 'parts', 'other']),
  text: z.string().min(1).max(2_000_000),
});

// ---------------------------------------------------------------- T16: web bán hàng (bản đầu)
/** Câu khách tick trên web trước khi gửi (bảo vệ dữ liệu cá nhân). TẠM: anh / luật sư duyệt lại câu chữ. */
export const SHOP_CONSENT_TEXT = 'Tôi đồng ý để cửa hàng dùng họ tên, số điện thoại này để liên hệ tư vấn về xe. Thông tin không chia sẻ cho bên khác.';

export const shopLeadDto = z.object({
  branchId: z.string().uuid(),
  kind: z.enum(['consult', 'test_ride', 'hold']),
  name: z.string().trim().min(2).max(80),
  phone: z.string().trim().min(9).max(20),
  productCode: z.string().trim().max(60).optional(),
  preferredAt: z.string().datetime({ offset: true }).optional(),
  note: z.string().trim().max(500).optional(),
  consent: z.literal(true, { message: 'Cần đồng ý cho cửa hàng liên hệ' }),
  /** Ô ẩn chống máy gửi tự động: người thật để trống. */
  website: z.string().max(0).optional(),
});

export const shopListingDto = z.object({
  productCode: z.string().trim().min(1).max(60),
  title: z.string().trim().min(1).max(120),
  description: z.string().trim().max(2000).optional(),
  imageUrl: z.string().url().startsWith('https://').max(500).optional(),
  published: z.boolean(),
  sortOrder: z.number().int().min(0).max(9999).default(0),
});

export const leadUpdateDto = z.object({
  status: z.enum(['contacted', 'appointment', 'won', 'lost']),
  appointmentAt: z.string().datetime({ offset: true }).optional(),
  reason: z.string().trim().max(300).optional(),
  vehicleSaleId: z.string().uuid().optional(),
});

/** W26: tài khoản ngân hàng của cửa hàng (Kế toán → Tài khoản ngân hàng). */
export const bankAccountDto = z.object({
  bankName: z.string().trim().min(2).max(100),
  accountNo: z.string().trim().regex(/^[0-9A-Za-z.\- ]{4,30}$/, { error: 'Số tài khoản 4–30 chữ số.' }),
  accountName: z.string().trim().min(2).max(120),
  /** Trống = dùng cho mọi chi nhánh. */
  branchId: z.string().uuid().optional(),
  isDefault: z.boolean().default(false),
  active: z.boolean().default(true),
});

// ---------------------------------------------------------------- W33 phân quyền nhân viên
/** W43: `extra` = quyền tick riêng cho nhân viên ở chi nhánh đó, ngoài quyền của vai trò. */
const roleAssign = z.array(z.object({ branchId: z.string().uuid(), roleId: z.string().uuid(), extra: z.array(z.string().max(60)).max(200).optional() })).max(100);
export const staffCreateDto = z.object({
  username: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9._-]{3,40}$/, 'Tên đăng nhập 3–40 ký tự: chữ không dấu, số, dấu chấm, gạch.'),
  fullName: z.string().trim().min(2).max(120),
  /** Mật khẩu tạm do người tạo tự gõ; nhân viên phải đổi khi đăng nhập lần đầu. */
  tempPassword: z.string().min(8).max(200),
  roles: roleAssign.min(1),
  /** W38: hồ sơ như KiotViet. */
  profile: z.lazy(() => staffProfileDto).optional(),
});
const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Ngày dạng YYYY-MM-DD');
/** W38: hồ sơ nhân viên (trống = bỏ trống). */
export const staffProfileDto = z.object({
  fullName: z.string().trim().min(2).max(120).optional(),
  phone: z.string().trim().regex(/^(\+?84|0)\d{9,10}$/, 'Số điện thoại 10–11 số').or(z.literal('')).optional(),
  email: z.string().trim().email('Email chưa đúng').max(120).or(z.literal('')).optional(),
  birthDate: dateStr.or(z.literal('')).optional(),
  gender: z.enum(['male', 'female', '']).optional(),
  address: z.string().trim().max(300).optional(),
  title: z.string().trim().max(80).optional(),
  startDate: dateStr.or(z.literal('')).optional(),
  note: z.string().trim().max(500).optional(),
});
export const staffRolesDto = z.object({ roles: roleAssign });
export const staffActiveDto = z.object({ active: z.boolean() });
export const staffPasswordDto = z.object({ tempPassword: z.string().min(8).max(200) });
export const roleSaveDto = z.object({ name: z.string().trim().min(2).max(80), description: z.string().trim().max(300).optional(), permissions: z.array(z.string().max(60)).max(200) });

// ---------------------------------------------------------------- W41 Cài đặt: phạm vi người dùng, thiết bị, khóa sổ
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Giờ dạng HH:MM');
export const accessWindowDto = z.object({ day: z.number().int().min(0).max(6), from: hhmm, to: hhmm }).refine((w) => w.from !== w.to, 'Giờ bắt đầu và kết thúc phải khác nhau');
export const staffScopeDto = z.object({
  viewOthersTrans: z.boolean(),
  viewOthersCustomers: z.boolean(),
  /** null / [] = toàn thời gian. */
  accessHours: z.array(accessWindowDto).max(50).nullable(),
});
export type StaffScopeIn = z.infer<typeof staffScopeDto>;
export const sessionRevokeDto = z.object({ sessionId: z.string().uuid().optional() });
/** W51 (anh dặn): tạo / sửa chi nhánh trong app (trước chỉ tạo bằng lệnh cua-hang khi cài). Mã đại lý giống lệnh cua-hang. */
export const branchDto = z.object({
  dealerCode: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{4,12}$/, 'Mã đại lý DMS 4–12 chữ, số (VD N64703)'),
  name: z.string().trim().min(2, 'Tên chi nhánh ít nhất 2 ký tự').max(120),
  hasWorkshop: z.boolean(),
  cashHandoverMethod: z.enum(['cash', 'bank']).optional(),
});
export type BranchIn = z.infer<typeof branchDto>;
export const branchActiveDto = z.object({ active: z.boolean() });
export const bookLockDto = z.object({ lockedUntil: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(), reason: z.string().trim().max(300).optional() });

// ---------------------------------------------------------------- W39 nhà cung cấp, loại thu chi (theo cấu trúc KiotViet)
const optText = (n: number) => z.string().trim().max(n).optional();
export const supplierDto = z.object({
  code: z.string().trim().max(30).regex(/^[A-Za-z0-9._-]*$/, 'Mã NCC: chữ không dấu, số').optional(),
  name: z.string().trim().min(2, 'Tên NCC ít nhất 2 ký tự').max(200),
  phone: z.string().trim().regex(/^(\+?84|0)\d{9,10}$/, 'Số điện thoại 10–11 số').or(z.literal('')).optional(),
  email: z.string().trim().email('Email chưa đúng').max(120).or(z.literal('')).optional(),
  address: optText(300),
  province: optText(100),
  ward: optText(100),
  groupName: optText(80),
  companyName: optText(200),
  taxCode: z.string().trim().regex(/^[0-9-]*$/, 'Mã số thuế chỉ có số').max(20).optional(),
  idNo: z.string().trim().regex(/^(\d{12})?$/, 'Số CCCD 12 chữ số').optional(),
  note: optText(1000),
  active: z.boolean().optional(),
});
export type SupplierIn = z.infer<typeof supplierDto>;
export const cashCategoryDto = z.object({ direction: z.enum(['in', 'out']), name: z.string().trim().min(2).max(80), affectPnl: z.boolean().default(true) });

/** W45: hủy phiếu nhập hàng / phiếu xuất (đảo chứng từ), bắt buộc ghi lý do. */
export const cancelStockDocDto = z.object({ reason: z.string().trim().min(3, 'Ghi lý do hủy (ít nhất 3 chữ)').max(300) });

/** W51 (tiêu chí 2.11): chọn đơn để xuất file cho phần mềm hóa đơn điện tử. */
export const einvoiceExportDto = z.object({
  items: z.array(z.object({ kind: z.enum(['goods', 'workshop', 'return']), id: z.string().uuid() })).min(1).max(500),
});
export type EinvoiceExportIn = z.infer<typeof einvoiceExportDto>;
