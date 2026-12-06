/**
 * Hàng đợi lệnh khi mất mạng (05 mục 4: "hoạt động khi mạng chập chờn — hàng đợi + idempotency").
 * Lệnh ghi bị lỗi mạng được lưu vào máy (localStorage) cùng Idempotency-Key, tự gửi lại khi có mạng.
 * Máy chủ nhận trùng khóa thì trả kết quả cũ, nên gửi lại bao nhiêu lần cũng chỉ ra một chứng từ.
 * Lỗi nghiệp vụ khi gửi lại (4xx) thì giữ lại trong mục "Lỗi" để người làm xem, không tự bỏ.
 */
import { api, ApiError, type ApiOptions } from './api';

export interface QueuedCommand {
  key: string;
  method: 'POST' | 'PUT';
  path: string;
  body: unknown;
  /** Chữ cho người xem: "Nhận 3 xe", "Nhận DO 6013..." */
  label: string;
  branchId: string;
  at: string;
  error?: string;
}

const KEY = 'vin.queue';
export const queueEvents = new EventTarget();

function load(): QueuedCommand[] {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '[]') as QueuedCommand[];
  } catch {
    return [];
  }
}
function save(q: QueuedCommand[]) {
  localStorage.setItem(KEY, JSON.stringify(q));
  queueEvents.dispatchEvent(new Event('change'));
}

export const queued = () => load();

/**
 * Gửi lệnh ghi. Mất mạng → vào hàng đợi, trả `{ queued: true }`. Lỗi nghiệp vụ → ném ApiError như thường.
 * `key` phải giữ nguyên khi người bấm lại cùng một việc.
 */
export async function sendOrQueue<T>(cmd: { method?: 'POST' | 'PUT'; path: string; body: unknown; key: string; label: string; branchId: string }): Promise<{ queued: false; result: T } | { queued: true }> {
  const opts: ApiOptions = { method: cmd.method ?? 'POST', body: cmd.body, idempotencyKey: cmd.key };
  try {
    return { queued: false, result: await api<T>(cmd.path, opts) };
  } catch (e) {
    if (e instanceof ApiError && (e.code === 'NETWORK' || e.status >= 500)) {
      const q = load().filter((x) => x.key !== cmd.key);
      q.push({ key: cmd.key, method: cmd.method ?? 'POST', path: cmd.path, body: cmd.body, label: cmd.label, branchId: cmd.branchId, at: new Date().toISOString() });
      save(q);
      return { queued: true };
    }
    throw e;
  }
}

let flushing = false;
/** Gửi lại các lệnh đang chờ, theo thứ tự. Dừng ở lệnh đầu tiên còn lỗi mạng. */
export async function flushQueue(): Promise<{ sent: number; left: number }> {
  if (flushing) return { sent: 0, left: load().length };
  flushing = true;
  let sent = 0;
  try {
    for (const c of load()) {
      if (c.error) continue;
      try {
        // Lệnh gửi theo chi nhánh lúc tạo, không theo chi nhánh đang chọn.
        await api(c.path, { method: c.method, body: c.body, idempotencyKey: c.key, branchId: c.branchId });
        save(load().filter((x) => x.key !== c.key));
        sent++;
      } catch (e) {
        if (e instanceof ApiError && (e.code === 'NETWORK' || e.status >= 500)) break;
        save(load().map((x) => (x.key === c.key ? { ...x, error: e instanceof Error ? e.message : String(e) } : x)));
      }
    }
  } finally {
    flushing = false;
  }
  return { sent, left: load().length };
}

export function dropQueued(key: string) {
  save(load().filter((x) => x.key !== key));
}

/** Gọi một lần lúc mở ứng dụng: có mạng lại thì gửi, và thử lại mỗi 30 giây. */
export function startQueue() {
  window.addEventListener('online', () => void flushQueue());
  setInterval(() => {
    if (navigator.onLine && load().some((c) => !c.error)) void flushQueue();
  }, 30_000);
  void flushQueue();
}
