/** Lấy dữ liệu khi mở màn hình; gọi lại bằng reload(). Đổi chi nhánh thì lấy lại. */
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError, store, type ApiOptions } from './api';

export function useApi<T>(path: string | null, query?: ApiOptions['query']) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(!!path);
  const [tick, setTick] = useState(0);
  const q = JSON.stringify(query ?? {});
  const branch = store.branchId;
  const latest = useRef(0);

  useEffect(() => {
    if (!path) return;
    const ac = new AbortController();
    const n = ++latest.current;
    setLoading(true);
    api<T>(path, { query: JSON.parse(q) as ApiOptions['query'], signal: ac.signal })
      .then((d) => {
        if (n === latest.current) {
          setData(d);
          setError(null);
        }
      })
      .catch((e: unknown) => {
        if ((e as Error).name === 'AbortError') return;
        if (n === latest.current) setError(e instanceof ApiError ? e : new ApiError('UNKNOWN', String(e), 0));
      })
      .finally(() => n === latest.current && setLoading(false));
    return () => ac.abort();
  }, [path, q, tick, branch]);

  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { data, error, loading, reload, setData };
}

/** Lệnh ghi: giữ một Idempotency-Key cho tới khi thành công (bấm lại sau lỗi mạng không tạo trùng). */
export function useCommand<TBody, TRes = unknown>(path: string | ((b: TBody) => string), opts: { idempotent?: boolean } = {}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const keyRef = useRef<string | null>(null);
  // Kiểm tra 13/12 (vòng 12, lỗi 1): nội dung của lần gửi ĐẦU dưới khóa đang giữ, để biết người làm đã sửa form sau khi rớt mạng.
  const firstBody = useRef<string | null>(null);
  const run = useCallback(
    async (body: TBody): Promise<TRes | null> => {
      if (opts.idempotent && !keyRef.current) {
        keyRef.current = crypto.randomUUID();
        firstBody.current = JSON.stringify(body ?? null);
      }
      const changed = !!opts.idempotent && firstBody.current !== null && firstBody.current !== JSON.stringify(body ?? null);
      setBusy(true);
      setError(null);
      try {
        const r = await api<TRes>(typeof path === 'function' ? path(body) : path, { method: 'POST', body, idempotencyKey: keyRef.current ?? undefined });
        keyRef.current = null;
        firstBody.current = null;
        // Lần gửi trước (rớt mạng) thật ra đã ghi được; người làm sửa form rồi bấm lại cùng khóa → máy chủ trả chứng từ CŨ.
        // Báo rõ là phần sửa chưa được ghi, không hiện "đã lưu" như bình thường.
        if (changed && r && typeof r === 'object' && (r as { duplicate?: unknown }).duplicate === true) {
          setError(new ApiError('DUPLICATE_CHANGED', 'Lần bấm trước đã ghi được với nội dung cũ. Phần vừa sửa CHƯA được ghi: mở chứng từ vừa ghi để kiểm tra, cần đổi thì hủy hoặc sửa chứng từ đó.', 409));
          return null;
        }
        return r;
      } catch (e) {
        const err = e instanceof ApiError ? e : new ApiError('UNKNOWN', String(e), 0);
        // Lỗi nghiệp vụ (4xx): lần sau là lệnh mới. Lỗi mạng: giữ khóa để gửi lại an toàn.
        if (err.status >= 400 && err.status < 500) {
          keyRef.current = null;
          firstBody.current = null;
        }
        setError(err);
        return null;
      } finally {
        setBusy(false);
      }
    },
    [path, opts.idempotent],
  );
  return { run, busy, error, clearError: () => setError(null) };
}
