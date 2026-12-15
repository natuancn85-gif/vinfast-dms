/**
 * W49 (anh dặn, như KiotViet): "Lưu tạm" đơn bán xe / phụ tùng đang làm dở để mở lại sau.
 * Lưu trên máy đang dùng (localStorage), theo chi nhánh; giữ 3 ngày, tối đa 20 đơn mỗi người. Chưa ghi chứng từ, chưa trừ kho.
 * Kiểm tra 14/12 (QA lỗi 5): đơn lưu tạm gắn người lưu, chỉ người đó thấy (máy dùng chung: người khác không mở được đơn có SĐT, CCCD
 * khách mà vai trò của họ không được xem). Đơn cũ không ghi người lưu: không hiện cho ai, tự hết hạn sau 3 ngày.
 */
export interface SaleDraft<T = unknown> {
  id: string;
  at: string;
  branchId: string;
  /** Người lưu (mã người dùng). */
  userId?: string;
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
  // QA 14/12 vòng 4 (lỗi 7): tối đa 20 đơn MỖI NGƯỜI (máy dùng chung). Trước: cắt chung 20 đơn mới nhất của cả máy → người lưu nhiều
  // làm mất đơn lưu tạm của người khác mà không báo.
  const per = new Map<string, number>();
  const kept = list.filter((d) => {
    const n = (per.get(d.userId ?? '') ?? 0) + 1;
    per.set(d.userId ?? '', n);
    return n <= MAX;
  });
  try {
    localStorage.setItem(KEY, JSON.stringify(kept.slice(0, MAX * 10)));
  } catch {
    /* hết chỗ / chế độ riêng tư: bỏ qua */
  }
}

export function listDrafts(branchId: string | null | undefined, userId: string | null | undefined): SaleDraft[] {
  if (!userId) return [];
  return readAll().filter((d) => d.branchId === (branchId ?? '') && d.userId === userId);
}

export function saveDraft<T>(d: Omit<SaleDraft<T>, 'id' | 'at'> & { id?: string }): SaleDraft<T> {
  const full: SaleDraft<T> = { ...d, id: d.id ?? crypto.randomUUID(), at: new Date().toISOString() };
  // Đơn của người khác cùng mã (không thể xảy ra ngoài cố ý) không bị đè.
  writeAll([full, ...readAll().filter((x) => x.id !== full.id || x.userId !== full.userId)]);
  return full;
}

export function removeDraft(id: string, userId?: string | null) {
  writeAll(readAll().filter((x) => x.id !== id || (userId !== undefined && x.userId !== userId)));
}
