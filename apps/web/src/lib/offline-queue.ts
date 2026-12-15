/**
 * Hàng đợi lệnh khi mất mạng (05 mục 4: "hoạt động khi mạng chập chờn — hàng đợi + idempotency").
 * Lệnh ghi bị lỗi mạng được lưu vào máy (localStorage) cùng Idempotency-Key, tự gửi lại khi có mạng.
 * Máy chủ nhận trùng khóa thì trả kết quả cũ, nên gửi lại bao nhiêu lần cũng chỉ ra một chứng từ.
 * Lỗi nghiệp vụ khi gửi lại (4xx) thì giữ lại trong mục "Lỗi" để người làm xem, không tự bỏ.
 * Mỗi lệnh ghi người tạo: chỉ gửi khi chính người đó đang đăng nhập (máy dùng chung không gửi lệnh của A dưới tên B).
 * W19: lệnh không ghi người tạo không bao giờ tự gửi; người khác đăng nhập thấy thông báo còn lệnh chưa gửi của ai (Queue, đầu trang).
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
  /** Mã người tạo lệnh. Lệnh cũ (trước W9) không có: gửi theo người đang đăng nhập như trước. */
  owner?: string;
  ownerName?: string;
  /** Số lần gửi lại gặp lỗi máy chủ (5xx). Quá 3 lần thì vào mục "Lỗi", không chặn các lệnh phía sau. */
  tries?: number;
}

let current: { id: string; username: string } | null = null;
/** Màn hình gốc gọi khi đăng nhập / đăng xuất. Đăng nhập lại đúng người thì gửi tiếp lệnh của người đó. */
export function setQueueUser(u: { id: string; username: string } | null) {
  current = u;
  if (u && load().some((c) => !c.error && c.owner === u.id)) void flushQueue();
}
export const queueUser = () => current;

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
    const result = await api<T>(cmd.path, opts);
    // W23: gửi thẳng được thì bỏ bản cũ cùng khóa còn trong hàng đợi (không để bản cũ gửi sau đè bản mới).
    if (load().some((x) => x.key === cmd.key && !x.error)) save(load().filter((x) => x.key !== cmd.key || x.error));
    return { queued: false, result };
  } catch (e) {
    if (e instanceof ApiError && (e.code === 'NETWORK' || e.status >= 500)) {
      const q = load().filter((x) => x.key !== cmd.key);
      q.push({ key: cmd.key, method: cmd.method ?? 'POST', path: cmd.path, body: cmd.body, label: cmd.label, branchId: cmd.branchId, at: new Date().toISOString(), owner: current?.id, ownerName: current?.username });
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
    for (const snap of load()) {
      // W23: đọc lại bản mới nhất của lệnh này (có thể vừa bị thay khi đang gửi lệnh trước).
      const c = load().find((x) => x.key === snap.key);
      if (!c || c.error) continue;
      if (!current || (c.owner && c.owner !== current.id)) continue;
      // W19: lệnh cũ không ghi người tạo: không tự gửi dưới tên người đang đăng nhập — để ở mục "Lỗi" cho người xem quyết.
      if (!c.owner) {
        save(load().map((x) => (x.key === c.key ? { ...x, error: 'Lệnh cũ không ghi người tạo: không tự gửi. Người tạo kiểm tra rồi gửi lại hoặc bỏ.' } : x)));
        continue;
      }
      try {
        // Lệnh gửi theo chi nhánh lúc tạo, không theo chi nhánh đang chọn.
        await api(c.path, { method: c.method, body: c.body, idempotencyKey: c.key, branchId: c.branchId, noConfirm: true });
        // W23: chỉ bỏ đúng bản vừa gửi. Trong lúc gửi mà có bản mới hơn cùng khóa thì giữ bản mới để gửi tiếp.
        save(load().filter((x) => !(x.key === c.key && x.at === c.at && JSON.stringify(x.body) === JSON.stringify(c.body))));
        sent++;
      } catch (e) {
        // Mất mạng thật: dừng, chờ có mạng.
        if (e instanceof ApiError && e.code === 'NETWORK') break;
        // Kiểm tra 13/12 (vòng 2, lỗi 7): lỗi máy chủ (5xx) của MỘT lệnh không chặn cả hàng đợi. Thử lại tối đa 3 lần (mỗi lần
        // gửi hàng đợi một lần), quá thì đưa vào mục "Lỗi" cho người làm xem; các lệnh phía sau vẫn được gửi.
        if (e instanceof ApiError && e.status >= 500) {
          const tries = (c.tries ?? 0) + 1;
          save(load().map((x) => (x.key === c.key ? { ...x, tries, ...(tries >= 3 ? { error: `Máy chủ báo lỗi ${tries} lần liên tiếp: ${e.message}` } : {}) } : x)));
          continue;
        }
        // W20: hết phiên đăng nhập / phải đổi mật khẩu: KHÔNG đánh lỗi lệnh — giữ chờ, đăng nhập lại thì gửi tiếp.
        if (e instanceof ApiError && (e.status === 401 || e.code === 'PASSWORD_CHANGE_REQUIRED')) break;
        save(load().map((x) => (x.key === c.key ? { ...x, error: e instanceof Error ? e.message : String(e) } : x)));
      }
    }
  } finally {
    flushing = false;
  }
  return { sent, left: load().length };
}

/** W20: lệnh bị máy chủ từ chối (đã sửa nguyên nhân, vd chọn lại ca) → gửi lại cùng khóa (không ghi hai lần). */
export async function retryQueued(key: string) {
  save(load().map((x) => (x.key === key ? { ...x, error: undefined, tries: 0 } : x)));
  return flushQueue();
}

export function dropQueued(key: string) {
  save(load().filter((x) => x.key !== key));
}

/** Gọi một lần lúc mở ứng dụng: có mạng lại thì gửi, và thử lại mỗi 30 giây. */
export function startQueue() {
  window.addEventListener('online', () => void flushQueue());
  setInterval(() => {
    if (navigator.onLine && load().some((c) => !c.error && current && c.owner === current.id)) void flushQueue();
  }, 30_000);
  void flushQueue();
}
