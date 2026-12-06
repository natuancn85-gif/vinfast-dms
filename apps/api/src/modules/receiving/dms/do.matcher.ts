/** File Đơn giao hàng sáng: bổ sung giá vốn xe nhận tạm, cập nhật cảnh báo DO chưa nhận / DMS chưa xác nhận. */
import type { DmsMatchResult, DmsUpsertedEvent } from '../../../common/dms-events.js';
import type { PostingEngine } from '../../ledger/index.js';
import { resolveStubs, syncReceivingAlerts } from '../services/receiving.service.js';

export function doMatcher(engine: PostingEngine) {
  return async (e: DmsUpsertedEvent): Promise<DmsMatchResult> => {
    if (!e.branchId) return { linked: 0, alerts: [] };
    const linked = await resolveStubs(e.tx, engine, e.branchId, e.now);
    await syncReceivingAlerts(e.tx, e.branchId, e.now);
    return { linked, alerts: [] };
  };
}
