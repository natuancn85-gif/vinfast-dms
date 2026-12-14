/**
 * W49 (anh dặn, như KiotViet): "Lưu tạm" đơn bán xe / phụ tùng đang làm dở để mở lại sau.
 * Lưu trên máy đang dùng (localStorage), theo chi nhánh; giữ 3 ngày, tối đa 20 đơn. Chưa ghi chứng từ, chưa trừ kho.
 */
export interface SaleDraft<T = unknown> {
  id: string;
  at: string;
  branchId: string;
  title: string;
  total: string;
  count: number;
  data: T;
}

const KEY = 'vin.sale.drafts';
const KEEP_MS = 3 * 24 * 3600 * 1000;
const MAX = 20;

function readAll(): SaleDraft[] {
  try {
    const raw = localStorage.getItem(KEY);
    const list = raw ? (JSON.parse(raw) as SaleDraft[]) : [];
    const now = Date.now();
    return Array.isArray(list) ? list.filter((d) => d && now - Date.parse(d.at) < KEEP_MS) : [];
  } catch {
    return [];
  }
}

function writeAll(list: SaleDraft[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list.slice(0, MAX)));
  } catch {
    /* hết chỗ / chế độ riêng tư: bỏ qua */
  }
}

export function listDrafts(branchId: string | null | undefined): SaleDraft[] {
  return readAll().filter((d) => d.branchId === (branchId ?? ''));
}

export function saveDraft<T>(d: Omit<SaleDraft<T>, 'id' | 'at'> & { id?: string }): SaleDraft<T> {
  const full: SaleDraft<T> = { ...d, id: d.id ?? crypto.randomUUID(), at: new Date().toISOString() };
  writeAll([full, ...readAll().filter((x) => x.id !== full.id)]);
  return full;
}

export function removeDraft(id: string) {
  writeAll(readAll().filter((x) => x.id !== id));
}
