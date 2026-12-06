import { useApi } from './use-api';

export interface Warehouse {
  id: string;
  branchId: string;
  branchName: string;
  dealerCode: string;
  kind: 'main' | 'showroom' | 'scrap' | 'in_transit' | 'consignment';
  name: string;
  mine: boolean;
  locations: { id: string; code: string }[];
}

export const WAREHOUSE_KIND: Record<Warehouse['kind'], string> = { main: 'Kho chính', showroom: 'Trưng bày', scrap: 'Xác', in_transit: 'Đang chuyển', consignment: 'Ký gửi' };

/** Kho cả công ty; `mine` = thuộc chi nhánh đang chọn. Kho "Đang chuyển" không chọn tay được. */
export function useWarehouses() {
  const r = useApi<Warehouse[]>('/inventory/warehouses');
  const all = (r.data ?? []).filter((w) => w.kind !== 'in_transit');
  return { ...r, all, mine: all.filter((w) => w.mine), main: all.find((w) => w.mine && w.kind === 'main') ?? all.find((w) => w.mine) ?? null };
}

export const whLabel = (w: Warehouse) => (w.mine ? w.name : `${w.branchName} · ${w.name}`);
