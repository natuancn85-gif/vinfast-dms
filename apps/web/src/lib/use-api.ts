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
  const run = useCallback(
    async (body: TBody): Promise<TRes | null> => {
      if (opts.idempotent && !keyRef.current) keyRef.current = crypto.randomUUID();
      setBusy(true);
      setError(null);
      try {
        const r = await api<TRes>(typeof path === 'function' ? path(body) : path, { method: 'POST', body, idempotencyKey: keyRef.current ?? undefined });
        keyRef.current = null;
        return r;
      } catch (e) {
        const err = e instanceof ApiError ? e : new ApiError('UNKNOWN', String(e), 0);
        // Lỗi nghiệp vụ (4xx): lần sau là lệnh mới. Lỗi mạng: giữ khóa để gửi lại an toàn.
        if (err.status >= 400 && err.status < 500) keyRef.current = null;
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
