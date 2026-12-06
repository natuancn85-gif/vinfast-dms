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
