/** Lệnh của trợ lý chờ duyệt: người duyệt phải khác người xin (máy chủ kiểm). */
import { useState } from 'react';
import { api } from '../lib/api';
import { fmtDateTime } from '../lib/format';
import type { AgentCommand } from '../lib/types';
import { Button, ErrorBox, Input } from './ui';

export function CommandCard({ cmd, title, onDone }: { cmd: AgentCommand; title: string; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const [reason, setReason] = useState('');
  const go = async (path: 'approve' | 'reject') => {
    setBusy(true);
    setErr(null);
    try {
      await api(`/agent/commands/${cmd.id}/${path}`, { body: path === 'reject' ? { reason } : {} });
      onDone();
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="card approval">
      <div className="row">
        <span className="badge badge-store">Trợ lý{cmd.source === 'ai' ? ' (AI)' : ''}</span>
        <span className="muted small">{fmtDateTime(cmd.createdAt)}</span>
      </div>
      <strong>{title}</strong>
      <code className="small">{JSON.stringify(cmd.params)}</code>
      {cmd.prompt && <span className="muted small">Câu hỏi: {cmd.prompt}</span>}
      {cmd.status === 'pending' ? (
        <>
          {/* W17: lệnh đã duyệt nhưng chạy dở (lỗi mạng / máy chủ): chỉ duyệt lại, không từ chối (chứng từ có thể đã ghi). */}
          {cmd.decidedBy && cmd.error && <span className="error small">{cmd.error}</span>}
          {!cmd.decidedBy && <Input placeholder="Lý do (khi từ chối)" value={reason} onChange={(e) => setReason(e.target.value)} />}
          <ErrorBox error={err} />
          <div className="row">
            <Button busy={busy} onClick={() => go('approve')}>
              {cmd.decidedBy ? 'Duyệt lại và chạy' : 'Duyệt và chạy'}
            </Button>
            {!cmd.decidedBy && (
              <Button kind="secondary" busy={busy} disabled={reason.trim().length < 3} onClick={() => go('reject')}>
                Từ chối
              </Button>
            )}
          </div>
        </>
      ) : (
        <span className={cmd.status === 'failed' ? 'error' : 'muted'}>
          {{ executed: 'Đã chạy', rejected: `Đã từ chối: ${cmd.reason ?? ''}`, failed: `Lỗi: ${cmd.error ?? ''}`, pending: '' }[cmd.status]}
        </span>
      )}
    </div>
  );
}
