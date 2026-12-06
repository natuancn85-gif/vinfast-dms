/** T12B: file thứ Hai Danh sách đơn hàng claim / Đề nghị thanh toán XMĐ → gắn Mã đề nghị, trạng thái đợt claim; cảnh báo claim. */
import type { DmsMatchResult, DmsUpsertedEvent } from '../../../common/dms-events.js';
import { syncBatchesFromDms, syncClaimAlerts } from '../services/claim-batch.service.js';

export const CLAIM_BATCH_SCREENS = ['claim_orders', 'claim_dc'] as const;

export async function matchClaimBatches(e: DmsUpsertedEvent): Promise<DmsMatchResult> {
  if (!e.branchId) return { linked: 0, alerts: [] };
  const linked = await syncBatchesFromDms(e.tx, e.branchId, e.now);
  const alerts = await syncClaimAlerts(e.tx, e.branchId, e.now);
  return { linked, alerts };
}
