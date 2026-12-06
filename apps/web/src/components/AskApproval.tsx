/**
 * Xin duyệt (W9): lệnh bị chặn vì vượt ngưỡng → nút "Xin quản lý duyệt". Quản lý duyệt trên máy của họ (màn Chờ duyệt);
 * màn này tự hỏi lại mỗi 4 giây, duyệt xong thì gọi `onApproved(id)` để gửi lại lệnh kèm `approvalId`.
 */
import { useEffect, useState } from 'react';
import { api, ApiError, newKey } from '../lib/api';
import { fmtMoney } from '../lib/format';
import { Button, Notice } from './ui';

type Status = 'pending' | 'approved' | 'rejected' | 'used';

export function AskApproval({ error, onApproved }: { error: unknown; onApproved: (approvalId: string) => void }) {
  const need = error instanceof ApiError ? error.approval : undefined;
  const [req, setReq] = useState<{ id: string; status: Status; note?: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => setReq(null), [need?.summary, need?.amount, need?.kind]);

  useEffect(() => {
    if (!req || req.status !== 'pending') return;
    const t = setInterval(async () => {
      try {
        const r = await api<{ id: string; status: Status; decisionNote: string | null }>(`/approvals/requests/${req.id}`);
        if (r.status !== 'pending') {
          setReq({ id: r.id, status: r.status, note: r.decisionNote });
          if (r.status === 'approved') onApproved(r.id);
        }
      } catch {
        /* mất mạng: lần sau hỏi lại */
      }
    }, 4000);
    return () => clearInterval(t);
  }, [req, onApproved]);

  if (!need) return null;
  const ask = async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = await api<{ id: string; status: Status }>('/approvals/requests', { body: need, idempotencyKey: newKey() });
      setReq({ id: r.id, status: r.status });
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const who = need.level === 'owner' ? 'chủ đại lý' : 'quản lý';
  const Who = need.level === 'owner' ? 'Chủ đại lý' : 'Quản lý';
  return (
    <div className="card stack approval-ask">
      <span className="small">
        Cần {who} duyệt: {need.summary}
        {need.amount && ` (${fmtMoney(need.amount)})`}
      </span>
      {!req && (
        <Button busy={busy} onClick={ask}>
          Xin {who} duyệt
        </Button>
      )}
      {req?.status === 'pending' && <Notice>Đã gửi, chờ {who} duyệt trên máy của họ… Duyệt xong phần mềm tự ghi tiếp.</Notice>}
      {req?.status === 'approved' && <Notice tone="ok">{Who} đã duyệt.</Notice>}
      {req?.status === 'rejected' && <Notice tone="warn">{Who} không duyệt{req.note ? `: ${req.note}` : ''}.</Notice>}
      {err && <Notice tone="warn">{err}</Notice>}
    </div>
  );
}
