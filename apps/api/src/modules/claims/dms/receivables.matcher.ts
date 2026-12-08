/** Nghe file DMS thứ Hai (ĐXBH, WCS, DC, GSM): dựng lại bảng tiền VinFast còn nợ và cập nhật cảnh báo. */
import type { DmsMatchResult, DmsUpsertedEvent } from '../../../common/dms-events.js';
import { syncAlerts } from '../../alerts/index.js';
import { loadReceivables } from '../services/receivables.service.js';
import { RECEIVABLE_ALERT_CODES } from '../services/receivables.js';

export const RECEIVABLE_SCREENS = ['warranty_claims', 'wcs', 'claim_dc', 'gsm'] as const;

export async function matchReceivables(e: DmsUpsertedEvent): Promise<DmsMatchResult> {
  if (!e.branchId) return { linked: 0, alerts: [] };
  const r = await loadReceivables(e.tx, e.branchId, e.now);
  await syncAlerts(e.tx, { branchId: e.branchId, codes: RECEIVABLE_ALERT_CODES, current: r.alerts, now: e.now, resolvedBy: 'tự động (file DMS)' });
  return { linked: 0, alerts: r.alerts };
}
