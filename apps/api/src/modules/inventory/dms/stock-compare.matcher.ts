/**
 * So tồn với DMS (QT-10): file Kho Xe máy điện → thẻ xe + so xe; file Quản lý tồn kho (hậu mãi) → so phụ tùng.
 * Cảnh báo "chỉ có trên DMS" và so phụ tùng chỉ bật khi chi nhánh đã có ngày bật cảnh báo DMS (sau chuyển đổi tồn đầu kỳ, T17).
 */
import { eq, sql } from 'drizzle-orm';
import { branches, dmsPartsStock, dmsWarehouseScooters, serialUnits } from '@vin/db';
import type { DmsMatchResult, DmsUpsertedEvent } from '../../../common/dms-events.js';
import { syncAlerts } from '../../alerts/index.js';
import { compareParts, compareVehicles, INVENTORY_THRESHOLDS } from '../services/inventory-rules.js';
import { partsOnHand, posNetSince, vehiclesInStock } from '../services/stock.service.js';

export const VEHICLE_ALERTS = ['VEH_DMS_NOT_IN_STOCK', 'VEH_STOCK_NOT_IN_DMS', 'VEH_DEALER_MISMATCH'] as const;
export const PART_ALERTS = ['PART_STOCK_MISMATCH'] as const;

export async function matchWarehouseScooters(e: DmsUpsertedEvent): Promise<DmsMatchResult> {
  if (!e.branchId) return { linked: 0, alerts: [] };
  const [b] = await e.tx.select().from(branches).where(eq(branches.id, e.branchId));
  const rows = await e.tx.select().from(dmsWarehouseScooters).where(eq(dmsWarehouseScooters.lastBatchId, e.batchId));

  // Thẻ xe: thông tin DMS (số máy, pin, màu, mã đại lý). Không ai gõ tay.
  let linked = 0;
  for (const r of rows) {
    const v = {
      productCode: r.productCode,
      model: r.model,
      color: r.color,
      engineNo: r.engineNo,
      dmsDealerCode: r.dmsDealerCode ?? b!.dmsDealerCode,
      dmsStatus: r.dmsStatus,
      dmsSeenAt: e.now,
      updatedAt: e.now,
    };
    await e.tx
      .insert(serialUnits)
      .values({ companyId: b!.companyId, kind: 'vehicle', serial: r.vin, batterySerials: r.batterySerial ? [r.batterySerial] : [], ...v })
      .onConflictDoUpdate({
        target: [serialUnits.companyId, serialUnits.serial],
        set: { ...v, ...(r.batterySerial ? { batterySerials: sql`array(select distinct unnest(${serialUnits.batterySerials} || array[${r.batterySerial}]::text[]))` } : {}) },
      });
    linked++;
  }

  const allBranches = await e.tx.select({ id: branches.id, name: branches.name }).from(branches).where(eq(branches.companyId, b!.companyId));
  const names = new Map(allBranches.map((x) => [x.id, x.name]));
  const dms = await e.tx
    .select({ vin: dmsWarehouseScooters.vin, branchId: dmsWarehouseScooters.branchId, dealerCode: dmsWarehouseScooters.dmsDealerCode })
    .from(dmsWarehouseScooters)
    .innerJoin(branches, eq(branches.id, dmsWarehouseScooters.branchId))
    .where(eq(branches.companyId, b!.companyId));
  const alerts = compareVehicles({
    branchId: e.branchId,
    branchName: (id) => names.get(id) ?? '?',
    pm: await vehiclesInStock(e.tx, b!.companyId),
    dms,
    dmsOnlyAlerts: !!b!.dmsAlertsFrom && b!.dmsAlertsFrom <= e.now,
  });
  await syncAlerts(e.tx, { branchId: e.branchId, codes: VEHICLE_ALERTS, current: alerts, now: e.now, resolvedBy: 'tự động (file Kho Xe máy điện)' });
  return { linked, alerts };
}

export async function matchPartsStock(e: DmsUpsertedEvent): Promise<DmsMatchResult> {
  if (!e.branchId) return { linked: 0, alerts: [] };
  const [b] = await e.tx.select().from(branches).where(eq(branches.id, e.branchId));
  if (!b!.dmsAlertsFrom || b!.dmsAlertsFrom > e.now) return { linked: 0, alerts: [] };
  const dms = await e.tx.select({ code: dmsPartsStock.productCode, qty: dmsPartsStock.stockQty }).from(dmsPartsStock).where(eq(dmsPartsStock.branchId, e.branchId));
  const pos = INVENTORY_THRESHOLDS.posNotOnDms ? await posNetSince(e.tx, e.branchId, b!.dmsAlertsFrom) : new Map();
  const alerts = compareParts(await partsOnHand(e.tx, e.branchId), new Map(dms.map((d) => [d.code, d.qty])), pos);
  await syncAlerts(e.tx, { branchId: e.branchId, codes: PART_ALERTS, current: alerts, now: e.now, resolvedBy: 'tự động (file Quản lý tồn kho)' });
  return { linked: 0, alerts };
}
