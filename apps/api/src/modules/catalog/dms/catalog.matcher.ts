/**
 * Nghe file DMS có mã hàng (Quản lý tồn kho hậu mãi, Min/Max, Đơn giao hàng): tự thêm mã mới vào danh mục,
 * cập nhật tên DMS, thêm giá khi DMS đổi giá. Không ai phải gõ mã VinFast vào PM (06 điều 5).
 */
import { and, desc, eq, inArray } from 'drizzle-orm';
import { dmsDeliveryOrderLines, dmsMinmax, dmsPartsStock, itemPrices, items, type Tx } from '@vin/db';
import { moneyFromDb, moneyToDb, type Money } from '@vin/shared';
import type { DmsMatchResult, DmsUpsertedEvent } from '../../../common/dms-events.js';
import { planDmsCatalog, trackingOf, type DmsCatalogRow, type ExistingItem } from '../services/catalog-rules.js';
import { companyOf, type PriceKind } from '../services/catalog.service.js';

export const CATALOG_SCREENS = ['as_parts_stock', 'report_minmax', 'delivery_orders'] as const;

async function rowsOfBatch(tx: Tx, screen: string, batchId: string): Promise<{ kind: PriceKind; rows: DmsCatalogRow[] }> {
  if (screen === 'as_parts_stock') {
    const r = await tx.select().from(dmsPartsStock).where(eq(dmsPartsStock.lastBatchId, batchId));
    return { kind: 'retail', rows: r.map((x) => ({ productCode: x.productCode, productName: x.productName, category: x.category, uom: x.uom, price: moneyFromDb(x.retailPrice) })) };
  }
  if (screen === 'report_minmax') {
    const r = await tx.select().from(dmsMinmax).where(eq(dmsMinmax.lastBatchId, batchId));
    return { kind: 'retail', rows: r.map((x) => ({ productCode: x.productCode, productName: x.productName, category: null, uom: null, price: moneyFromDb(x.retailPrice) })) };
  }
  const r = await tx.select().from(dmsDeliveryOrderLines).where(eq(dmsDeliveryOrderLines.lastBatchId, batchId));
  // W40 (Gemini vòng 12): dòng DO có số khung mà ngành hàng trống → là xe (tạo mã theo số khung, không theo số lượng).
  return { kind: 'wholesale', rows: r.map((x) => ({ productCode: x.productCode, productName: x.productName,
      category: x.category || (x.vin ? 'Xe máy điện' : null), uom: x.uom, price: moneyFromDb(x.wholesalePrice) })) };
}

export async function matchCatalog(e: DmsUpsertedEvent): Promise<DmsMatchResult> {
  if (!e.branchId) return { linked: 0, alerts: [] };
  const { kind, rows } = await rowsOfBatch(e.tx, e.screen, e.batchId);
  if (!rows.length) return { linked: 0, alerts: [] };
  const companyId = await companyOf(e.tx, e.branchId);
  const codes = [...new Set(rows.map((r) => r.productCode))];

  const found = await e.tx.select().from(items).where(and(eq(items.companyId, companyId), inArray(items.productCode, codes)));
  const lastDms = new Map<string, Money | null>();
  if (found.length) {
    const prices = await e.tx
      .select({ itemId: itemPrices.itemId, price: itemPrices.price })
      .from(itemPrices)
      .where(and(inArray(itemPrices.itemId, found.map((f) => f.id)), eq(itemPrices.kind, kind), eq(itemPrices.source, 'dms')))
      .orderBy(desc(itemPrices.effectiveFrom), desc(itemPrices.createdAt));
    for (const p of prices) if (!lastDms.has(p.itemId)) lastDms.set(p.itemId, moneyFromDb(p.price));
  }
  const existing = new Map<string, ExistingItem>(
    found.map((f) => [f.productCode, { id: f.id, name: f.name, dmsName: f.dmsName, uom: f.uom, lastDmsPrice: lastDms.get(f.id) ?? null }]),
  );

  const plan = planDmsCatalog(rows, existing);
  const ids = new Map(found.map((f) => [f.productCode, f.id]));
  for (const c of plan.create) {
    const [it] = await e.tx
      .insert(items)
      .values({ companyId, kind: c.kind, productCode: c.productCode, name: c.name, dmsName: c.name, dmsCategory: c.category, uom: c.uom, tracking: trackingOf(c.kind), source: 'dms' })
      .returning({ id: items.id });
    ids.set(c.productCode, it!.id);
  }
  for (const u of plan.update) {
    await e.tx
      .update(items)
      .set({ dmsName: u.dmsName, ...(u.name ? { name: u.name } : {}), ...(u.uom ? { uom: u.uom } : {}), updatedAt: e.now })
      .where(eq(items.id, u.id));
  }
  if (plan.prices.length) {
    await e.tx.insert(itemPrices).values(
      plan.prices.map((p) => ({
        itemId: p.id ?? ids.get(p.productCode)!,
        kind,
        branchId: null,
        price: moneyToDb(p.price)!,
        effectiveFrom: e.now,
        source: 'dms' as const,
        dmsBatchId: e.batchId,
      })),
    );
  }
  return { linked: 0, alerts: [] };
}
