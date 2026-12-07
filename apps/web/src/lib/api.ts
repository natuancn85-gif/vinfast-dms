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

const TOKEN_KEY = 'vin.token';
const BRANCH_KEY = 'vin.branch';

export const store = {
  get token() {
    return localStorage.getItem(TOKEN_KEY);
  },
  set token(v: string | null) {
    if (v) localStorage.setItem(TOKEN_KEY, v);
    else localStorage.removeItem(TOKEN_KEY);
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
}

export const newKey = (): string => crypto.randomUUID();

export function apiUrl(path: string, query?: ApiOptions['query']): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(query ?? {})) if (v !== undefined && v !== null && v !== '') q.set(k, String(v));
  const qs = q.toString();
  return `/api/v1${path.startsWith('/') ? path : `/${path}`}${qs ? `?${qs}` : ''}`;
}

export async function api<T = unknown>(path: string, opts: ApiOptions = {}): Promise<T> {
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
