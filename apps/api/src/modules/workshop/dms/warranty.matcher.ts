/** File ĐXBH (thứ Hai) và LSC (sáng): cập nhật cảnh báo bảo hành theo từng lệnh (WTY_NO_CLAIM, APV_WTY_DIFF...). */
import type { DmsMatchResult, DmsUpsertedEvent } from '../../../common/dms-events.js';
import { syncWarrantyAlerts } from '../services/warranty.service.js';

export async function matchWarranty(e: DmsUpsertedEvent): Promise<DmsMatchResult> {
  if (e.branchId) await syncWarrantyAlerts(e.tx, e.branchId, e.now);
  return { linked: 0, alerts: [] };
}
