/**
 * Bộ ghép LSC (nghe `dms.work_orders.upserted`): tự gắn Số LSC DMS vào lệnh PM, chép Trạng thái DMS, báo lệch.
 * Không ai gõ Số LSC vào PM (nguyên tắc 5).
 */
import { and, eq, sql } from 'drizzle-orm';
import { branches, dmsWorkOrders, repairOrders } from '@vin/db';
import { reconcileWorkOrders } from '@vin/dms';
import { moneyFromDb } from '@vin/shared';
import type { DmsMatchResult, DmsUpsertedEvent } from '../../../common/dms-events.js';
import { syncAlerts } from '../../alerts/index.js';
import { RO_DMS_ALERT_CODES } from '../alerts/ro-dms.alerts.js';

/** Chưa đặt ngày bật cảnh báo thì chưa báo LSC chỉ có trên DMS (đang dọn lệnh treo cũ — rà soát 06/12). */
const NEVER = new Date(8.64e15);

export async function matchLsc(e: DmsUpsertedEvent): Promise<DmsMatchResult> {
  const { tx, branchId } = e;
  if (!branchId) return { linked: 0, alerts: [] };
  const branch = await tx.query.branches.findFirst({ where: eq(branches.id, branchId) });
  const pm = await tx.select().from(repairOrders).where(and(eq(repairOrders.branchId, branchId), sql`${repairOrders.status} <> 'cancelled'`));
  const dms = await tx.select().from(dmsWorkOrders).where(eq(dmsWorkOrders.branchId, branchId));

  const r = reconcileWorkOrders(
    pm.map((x) => ({ id: x.id, vin: x.vin, openedAt: x.openedAt, closedAt: x.closedAt, dmsRoNo: x.dmsRoNo, total: moneyFromDb(x.totalAmount) })),
    dms.map((x) => ({ roNo: x.dmsRoNo, vin: x.vin, openedAt: x.openedAt, dmsStatus: x.dmsStatus, total: moneyFromDb(x.totalAmount) })),
    { now: e.now, alertsFrom: branch?.dmsAlertsFrom ?? NEVER },
  );
  for (const l of r.links) await tx.update(repairOrders).set({ dmsRoNo: l.roNo }).where(eq(repairOrders.id, l.roId));
  for (const s of r.statuses) await tx.update(repairOrders).set({ dmsStatus: s.dmsStatus }).where(eq(repairOrders.id, s.roId));
  await syncAlerts(tx, { branchId, codes: RO_DMS_ALERT_CODES, current: r.alerts, now: e.now, resolvedBy: 'tự động (file DMS)' });
  return { linked: r.links.length, alerts: r.alerts };
}
