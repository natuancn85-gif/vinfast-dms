import { useApi } from './use-api';

export interface Warehouse {
  id: string;
  branchId: string;
  branchName: string;
  dealerCode: string;
  kind: 'main' | 'showroom' | 'gift' | 'scrap' | 'in_transit' | 'consignment';
  name: string;
  mine: boolean;
  locations: { id: string; code: string }[];
}

/** W26: mỗi chi nhánh 3 kho rõ mục đích: Kho xe, Kho phụ tùng (gồm pin, phụ kiện), Kho quà tặng; thêm kho xác, ký gửi. */
export const WAREHOUSE_KIND: Record<Warehouse['kind'], string> = { showroom: 'Kho xe', main: 'Kho phụ tùng', gift: 'Kho quà tặng', scrap: 'Kho xác', in_transit: 'Đang chuyển', consignment: 'Ký gửi' };
export const MAIN_KINDS = ['showroom', 'main', 'gift'] as const;

/** Kho cả công ty; `mine` = thuộc chi nhánh đang chọn. Kho "Đang chuyển" không chọn tay được. */
export function useWarehouses() {
  const r = useApi<Warehouse[]>('/inventory/warehouses');
  const all = (r.data ?? []).filter((w) => w.kind !== 'in_transit');
  const mine = all.filter((w) => w.mine);
  const of = (k: Warehouse['kind']) => mine.find((w) => w.kind === k) ?? null;
  return { ...r, all, mine, main: of('main') ?? mine[0] ?? null, vehicles: of('showroom'), gifts: of('gift'), of };
}

export const whLabel = (w: Warehouse) => (w.mine ? w.name : `${w.branchName} · ${w.name}`);
