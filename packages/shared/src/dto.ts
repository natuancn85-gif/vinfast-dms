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
  barcodes: z.array(z.string().trim().min(1).max(60)).max(10).optional(),
  vatRate: z.number().int().min(0).max(100).optional(),
});
export const updateItemDto = createItemDto
  .pick({ name: true, uom: true, model: true, barcodes: true, vatRate: true })
  .extend({ active: z.boolean().optional(), vatRate: z.number().int().min(0).max(100).nullable().optional() })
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
