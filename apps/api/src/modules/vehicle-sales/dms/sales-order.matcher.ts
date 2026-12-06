/** File Đơn hàng XMĐ & Pin (sáng): ghép đơn PM ↔ DMS, điền Mã đơn hàng, trạng thái, ngày hóa đơn, ngày giao; cảnh báo lệch. */
import type { DmsMatchResult, DmsUpsertedEvent } from '../../../common/dms-events.js';
import { syncVehicleSalesFromDms } from '../services/vehicle-sale.service.js';

export async function matchSalesOrders(e: DmsUpsertedEvent): Promise<DmsMatchResult> {
  if (!e.branchId) return { linked: 0, alerts: [] };
  return { linked: await syncVehicleSalesFromDms(e.tx, e.branchId, e.now), alerts: [] };
}
