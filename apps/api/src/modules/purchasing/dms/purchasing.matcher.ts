/** File POSO / Đơn giao hàng về: tự ghép Số đơn (PO) cho phiếu đặt đã ra file, cập nhật cảnh báo đặt hàng. */
import type { DmsMatchResult, DmsUpsertedEvent } from '../../../common/dms-events.js';
import { syncPurchasing } from '../services/purchasing.service.js';

export const PURCHASING_SCREENS = ['poso', 'delivery_orders'] as const;

export async function matchPurchasing(e: DmsUpsertedEvent): Promise<DmsMatchResult> {
  if (!e.branchId) return { linked: 0, alerts: [] };
  return { linked: await syncPurchasing(e.tx, e.branchId, e.now), alerts: [] };
}
