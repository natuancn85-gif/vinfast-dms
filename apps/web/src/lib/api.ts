/**
 * Gọi API /api/v1. Tự gắn: Authorization (token đăng nhập), X-Branch-Id (chi nhánh đang chọn),
 * Idempotency-Key (lệnh tạo chứng từ: bấm hai lần, gửi lại khi rớt mạng vẫn chỉ ra một chứng từ).
 */
/** Việc cần quản lý duyệt (máy chủ trả kèm lỗi 403): gửi nguyên cho POST /approvals/requests. */
export interface ApprovalNeed {
  kind: string;
  amount: string | null;
  summary: string;
  /** Ai phải duyệt (W10): vượt ngưỡng quản lý thì chủ đại lý. */
  level?: 'manager' | 'owner';
}

export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
    readonly approval?: ApprovalNeed,
    /** Lỗi từng dòng (ví dụ dán bảng giá): máy chủ trả kèm `errors`. */
    readonly rowErrors?: { line: number; productCode?: string; message: string }[],
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

const BRANCH_KEY = 'vin.branch';
/**
 * W51 vòng 5 (tiêu chí 1.20): token 15 phút chỉ giữ trong bộ nhớ của trang, không ghi localStorage (mã độc chèn vào trang không lấy
 * được token để dùng nơi khác sau khi đóng trang). Tải lại trang / mở tab mới: lấy token mới bằng cookie làm mới HttpOnly.
 */
let memToken: string | null = null;
try {
  localStorage.removeItem('vin.token'); // bản cũ (trước vòng 5) có ghi ở đây: xóa đi
} catch {
  /* trình duyệt chặn bộ nhớ */
}

export const store = {
  get token() {
    return memToken;
  },
  set token(v: string | null) {
    memToken = v || null;
  },
  get branchId() {
    return localStorage.getItem(BRANCH_KEY);
  },
  set branchId(v: string | null) {
    if (v) localStorage.setItem(BRANCH_KEY, v);
    else localStorage.removeItem(BRANCH_KEY);
  },
};

/** Khi API trả 401 (hết phiên): màn hình gốc nghe để quay về đăng nhập. */
export const onUnauthorized = new EventTarget();

/**
 * W51 (tiêu chí 1.4): token đăng nhập sống 15 phút; hết hạn thì lấy token mới bằng mã làm mới trong cookie HttpOnly
 * (trang không đọc được). Nhiều lệnh cùng hết hạn một lúc chỉ làm mới một lần.
 */
let refreshing: Promise<boolean> | null = null;
const refreshOnce = () =>
  fetch('/api/v1/auth/refresh', { method: 'POST', credentials: 'same-origin', headers: { Accept: 'application/json' } })
    .then(async (r) => {
      if (!r.ok) return false;
      const j = (await r.json()) as { token?: string };
      if (!j.token) return false;
      store.token = j.token;
      return true;
    })
    .catch(() => false);
export function refreshToken(): Promise<boolean> {
  // Hai tab cùng làm mới một lúc bằng cùng cookie: tab chậm bị từ chối, thử lại một lần với cookie mới tab kia vừa nhận.
  refreshing ??= refreshOnce()
    .then(async (ok) => ok || (await new Promise((r) => setTimeout(r, 400)), await refreshOnce()))
    .finally(() => setTimeout(() => (refreshing = null), 0));
  return refreshing;
}

export interface ApiOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  /** Đặt cho lệnh tạo chứng từ. Gửi lại cùng một khóa khi thử lại. */
  idempotencyKey?: string;
  query?: Record<string, string | number | boolean | undefined | null>;
  signal?: AbortSignal;
  /** Nhận file (xlsx, pdf) thay vì JSON. */
  blob?: boolean;
  /** Gửi theo chi nhánh khác chi nhánh đang chọn (hàng đợi gửi lại lệnh tạo lúc trước). */
  branchId?: string;
  /** W43: không hỏi lại (màn đã tự hỏi, hoặc hàng đợi gửi lại). */
  noConfirm?: boolean;
  /** W51: đã làm mới token một lần cho lệnh này. */
  retried?: boolean;
}

/**
 * W43 (anh dặn): xóa, hủy, sửa thông tin đều hỏi lại trước khi gửi; thông tin trước / sau được ghi vào Lịch sử thao tác.
 * Không hỏi khi lưu tự động (đếm kiểm kho, phiếu chuyển tạm) và khi chạy test.
 */
const NO_ASK = [/\/inventory\/counts\/[^/]+\/entries$/, /^\/inventory\/transfers\/[^/]+$/, /^\/auth\//, /^\/settings\/history/];
export function confirmText(method: string, path: string): string | null {
  if (NO_ASK.some((r) => r.test(path))) return null;
  if (method === 'DELETE') return 'XÓA thông tin này?\n\nKhông lấy lại được. Thông tin trước khi xóa được ghi vào Lịch sử thao tác.';
  if (/\/(cancel|void|revoke|remove|cancel-draft)(\/|$)/.test(path)) return 'Xác nhận HỦY?\n\nThao tác này không hoàn tác được. Thông tin trước khi hủy được ghi vào Lịch sử thao tác.';
  if (method === 'PUT' || method === 'PATCH') return 'Lưu thay đổi?\n\nThông tin trước và sau khi sửa được ghi vào Lịch sử thao tác.';
  return null;
}
export const CANCELLED_BY_USER = 'CANCELLED_BY_USER';

export const newKey = (): string => crypto.randomUUID();

export function apiUrl(path: string, query?: ApiOptions['query']): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(query ?? {})) if (v !== undefined && v !== null && v !== '') q.set(k, String(v));
  const qs = q.toString();
  return `/api/v1${path.startsWith('/') ? path : `/${path}`}${qs ? `?${qs}` : ''}`;
}

// eslint-disable-next-line complexity -- nợ kỹ thuật W51 (docs/no-ky-thuat.md)
export async function api<T = unknown>(path: string, opts: ApiOptions = {}): Promise<T> {
  const method = opts.method ?? (opts.body !== undefined ? 'POST' : 'GET');
  const ask = !opts.noConfirm && import.meta.env.MODE !== 'test' ? confirmText(method, path.split('?')[0]!) : null;
  if (ask && typeof window !== 'undefined' && !window.confirm(ask)) throw new ApiError(CANCELLED_BY_USER, 'Đã không thực hiện.', 0);
  const headers: Record<string, string> = { Accept: 'application/json' };
  const token = store.token;
  if (token) headers.Authorization = `Bearer ${token}`;
  const branch = opts.branchId ?? store.branchId;
  if (branch) headers['X-Branch-Id'] = branch;
  if (opts.idempotencyKey) headers['Idempotency-Key'] = opts.idempotencyKey;
  let body: BodyInit | undefined;
  if (opts.body instanceof FormData) body = opts.body;
  else if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(opts.body);
  }
  let res: Response;
  try {
    res = await fetch(apiUrl(path, opts.query), { method: opts.method ?? (body ? 'POST' : 'GET'), headers, body, signal: opts.signal });
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    throw new ApiError('NETWORK', 'Mất kết nối tới máy chủ. Kiểm tra mạng rồi thử lại.', 0);
  }
  if (res.status === 401 && token && !opts.retried && !path.startsWith('/auth/')) {
    // Token hết hạn: làm mới rồi gửi lại đúng lệnh đó (cùng Idempotency-Key, không ra chứng từ thứ hai).
    if (await refreshToken()) return api<T>(path, { ...opts, noConfirm: true, retried: true });
  }
  if (res.status === 401 && token) onUnauthorized.dispatchEvent(new Event('401'));
  if (!res.ok) {
    let code = 'HTTP_' + res.status;
    let message = 'Có lỗi xảy ra, thử lại sau.';
    let approval: ApprovalNeed | undefined;
    let rowErrors: ApiError['rowErrors'];
    try {
      const j = (await res.json()) as { code?: string; message?: string | string[]; approval?: ApprovalNeed; errors?: unknown };
      if (j.code) code = j.code;
      if (j.approval) approval = j.approval;
      if (Array.isArray(j.errors)) rowErrors = j.errors as NonNullable<ApiError['rowErrors']>;
      if (typeof j.message === 'string') message = j.message;
      else if (Array.isArray(j.message)) message = j.message.join('; ');
    } catch {
      /* không phải JSON */
    }
    throw new ApiError(code, message, res.status, approval, rowErrors);
  }
  if (opts.blob) return (await res.blob()) as T;
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

/** Tải file về máy (Excel, PDF) qua API có đăng nhập. */
export async function download(path: string, fileName: string, query?: ApiOptions['query'], method: 'GET' | 'POST' = 'GET') {
  const b = await api<Blob>(path, { query, blob: true, method });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(b);
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}
