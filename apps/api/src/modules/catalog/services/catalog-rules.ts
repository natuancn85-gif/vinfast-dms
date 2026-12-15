/**
 * T03 — luật thuần của danh mục, bảng giá (không đọc DB, dễ test).
 *
 * TỰ ĐẶT (chờ file T03, 01): cách đoán loại hàng từ Ngành hàng DMS; giá mới nhất thắng, cùng thời điểm thì giá riêng
 * chi nhánh thắng giá chung; giá DMS chỉ thêm dòng mới khi DMS đổi giá (giá đặt tay mới hơn vẫn giữ tới lần DMS đổi giá sau).
 */
import { Decimal, moneyEq, type ItemKind, type Money } from '@vin/shared';

export interface PriceRow {
  branchId: string | null;
  price: Money;
  effectiveFrom: Date;
  createdAt: Date;
  source: 'dms' | 'manual';
}

/** Giá có hiệu lực tại `at` cho chi nhánh `branchId` (null = chỉ xét giá chung). */
export function pickPrice<R extends PriceRow>(rows: readonly R[], at: Date, branchId: string | null): R | null {
  let best: R | null = null;
  for (const r of rows) {
    if (r.effectiveFrom > at) continue;
    if (r.branchId !== null && r.branchId !== branchId) continue;
    if (!best || newer(r, best)) best = r;
  }
  return best;
}

/** Hạ giá quá mức này so với giá cao nhất 30 ngày qua thì chỉ chủ đại lý làm được (W13). */
export const PRICE_DROP_OWNER_PCT = 10;

/**
 * Giá tham chiếu để xét hạ giá (W13): giá đang bán và mọi giá đã đặt trong 30 ngày (cùng phạm vi), lấy cao nhất.
 * Hạ giá rồi bán rồi nâng lại (để né duyệt giảm giá) vẫn tính từ giá cao trước đó; hạ dần nhiều lần cũng vậy.
 */
export function priceDropRef<R extends PriceRow>(rows: readonly R[], branchId: string | null, now: Date): Money | null {
  const since = now.getTime() - 30 * 86_400_000;
  let ref: Money | null = pickPrice(rows, now, branchId)?.price ?? null;
  for (const r of rows) {
    if (r.branchId !== null && r.branchId !== branchId) continue;
    if (r.createdAt.getTime() < since || r.effectiveFrom > now) continue;
    if (!ref || r.price.gt(ref)) ref = r.price;
  }
  return ref;
}

/**
 * Kiểm tra 13/12 (vòng 9, lỗi 2): giá CHUNG mới (mọi chi nhánh) mới hơn nên đè luôn giá riêng từng chi nhánh (`pickPrice`: giá mới nhất
 * thắng). Mốc xét hạ giá của giá chung vì vậy = cao nhất giữa mốc giá chung và mốc của từng chi nhánh đang có giá riêng.
 */
export function priceDropRefWide<R extends PriceRow>(rows: readonly R[], now: Date): Money | null {
  let ref = priceDropRef(rows, null, now);
  for (const b of new Set(rows.map((r) => r.branchId))) {
    if (b === null) continue;
    const x = priceDropRef(rows, b, now);
    if (x && (!ref || x.gt(ref))) ref = x;
  }
  return ref;
}

/** Mức hạ (%) so với giá tham chiếu; không hạ thì 0. */
export function dropPct(ref: Money | null, price: Money): number {
  if (!ref || ref.isZero() || price.gte(ref)) return 0;
  return ref.minus(price).div(ref).mul(100).toNumber();
}

function newer(a: PriceRow, b: PriceRow): boolean {
  if (a.effectiveFrom.getTime() !== b.effectiveFrom.getTime()) return a.effectiveFrom > b.effectiveFrom;
  if ((a.branchId !== null) !== (b.branchId !== null)) return a.branchId !== null;
  return a.createdAt > b.createdAt;
}

/** Đoán loại hàng từ Ngành hàng DMS (nguyên chữ). Không rõ → phụ tùng. */
export function kindFromDms(category: string | null | undefined): ItemKind {
  const c = (category ?? '').normalize('NFC').toLowerCase();
  if (/xe máy điện|xmđ/.test(c) && !/phụ tùng|phụ kiện/.test(c)) return 'vehicle';
  if (/^pin\b|\bpin\b/.test(c) && !/phụ tùng|phụ kiện/.test(c)) return 'battery';
  if (/phụ kiện/.test(c)) return 'accessory';
  return 'part';
}

/** Xe theo Số khung, pin theo serial, công việc không có tồn, còn lại theo số lượng. */
export function trackingOf(kind: ItemKind): 'serial' | 'qty' | 'none' {
  if (kind === 'vehicle' || kind === 'battery') return 'serial';
  if (kind === 'labor') return 'none';
  return 'qty';
}

export interface DmsCatalogRow {
  productCode: string;
  productName: string | null;
  category: string | null;
  uom: string | null;
  price: Money | null;
}

export interface ExistingItem {
  id: string;
  name: string;
  dmsName: string | null;
  uom: string | null;
  /** Giá gần nhất lấy từ DMS (cùng loại giá), để biết DMS có đổi giá không. */
  lastDmsPrice: Money | null;
}

export interface CatalogPlan {
  create: { productCode: string; name: string; kind: ItemKind; category: string | null; uom: string | null }[];
  /** Cập nhật tên DMS; đổi cả tên PM nếu PM chưa đặt tên riêng. */
  update: { id: string; dmsName: string; name?: string; uom?: string }[];
  /** Thêm giá mới (DMS đổi giá hoặc mã mới có giá). `id` trống = mã vừa tạo. */
  prices: { productCode: string; id: string | null; price: Money }[];
}

/**
 * Từ các dòng một file DMS và danh mục hiện có → việc cần làm.
 * Giá 0 (hàng khuyến mãi, bảo hành) không phải giá bán: bỏ. Mã lặp trong file: lấy giá lớn nhất (W12, không phụ thuộc thứ tự dòng).
 */
export function planDmsCatalog(rows: readonly DmsCatalogRow[], existing: ReadonlyMap<string, ExistingItem>): CatalogPlan {
  const plan: CatalogPlan = { create: [], update: [], prices: [] };
  const byCode = new Map<string, DmsCatalogRow>();
  for (const raw of rows) {
    const r = raw.price && raw.price.gt(0) ? raw : { ...raw, price: null };
    const prev = byCode.get(r.productCode);
    const price = !prev ? r.price : !r.price ? prev.price : !prev.price ? r.price : r.price.gt(prev.price) ? r.price : prev.price;
    byCode.set(r.productCode, { ...r, price });
  }
  for (const r of byCode.values()) {
    const cur = existing.get(r.productCode);
    const dmsName = r.productName?.trim() || null;
    if (!cur) {
      plan.create.push({ productCode: r.productCode, name: dmsName ?? r.productCode, kind: kindFromDms(r.category), category: r.category, uom: r.uom });
      if (r.price) plan.prices.push({ productCode: r.productCode, id: null, price: r.price });
      continue;
    }
    if (dmsName && dmsName !== cur.dmsName) {
      // Tên đặt tay: mã tạo tay / chuyển từ KiotViet (chưa có tên DMS) hoặc đã đổi khác tên DMS → giữ tên PM, chỉ ghi tên DMS (W13).
      const localName = cur.dmsName === null || cur.name !== cur.dmsName;
      plan.update.push({ id: cur.id, dmsName, ...(localName ? {} : { name: dmsName }), ...(cur.uom ? {} : r.uom ? { uom: r.uom } : {}) });
    }
    if (r.price && !moneyEq(r.price, cur.lastDmsPrice)) plan.prices.push({ productCode: r.productCode, id: cur.id, price: r.price });
  }
  return plan;
}

/**
 * W51 (đơn vị quy đổi): đổi số lượng theo đơn vị bán (thùng, hộp…) về đơn vị gốc: nhân chính xác với hệ số, KHÔNG làm tròn.
 * Kết quả lẻ quá 3 chữ số thập phân (sổ kho giữ 3 chữ số) → null, nơi gọi báo lỗi thay vì làm tròn lén.
 */
export function toBaseQty(qty: Decimal.Value, factor: Decimal.Value): Decimal | null {
  const base = new Decimal(qty).mul(factor);
  return base.decimalPlaces() > 3 ? null : base;
}
