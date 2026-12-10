/** Lệnh đang chờ gửi (mất mạng) và lệnh gửi lại bị máy chủ từ chối. */
import { useEffect, useState } from 'react';
import { Button, Empty, Notice, Page } from '../components/ui';
import { fmtDateTime } from '../lib/format';
import { dropQueued, flushQueue, queued, queueEvents, queueUser, retryQueued, type QueuedCommand } from '../lib/offline-queue';

export function useQueue() {
  const [q, setQ] = useState<QueuedCommand[]>(queued);
  useEffect(() => {
    const on = () => setQ(queued());
    queueEvents.addEventListener('change', on);
    return () => queueEvents.removeEventListener('change', on);
  }, []);
  return q;
}

export function QueueScreen() {
  const q = useQueue();
  const [busy, setBusy] = useState(false);
  return (
    <Page
      title="Lệnh chờ gửi"
      actions={
        <Button
          kind="secondary"
          busy={busy}
          disabled={!q.length}
          onClick={async () => {
            setBusy(true);
            // W44 vòng 5 (Gemini): gửi lỗi giữa chừng không để nút kẹt ở trạng thái đang gửi.
            try {
              await flushQueue();
            } finally {
              setBusy(false);
            }
          }}
        >
          Gửi lại ngay
        </Button>
      }
    >
      {!q.length && <Empty>Không có lệnh nào chờ gửi.</Empty>}
      <div className="stack">
        {q.map((c) => (
          <div key={c.key} className="card stack">
            <strong>{c.label}</strong>
            <span className="muted small">
              Lưu lúc {fmtDateTime(c.at)}
              {c.ownerName && ` · của ${c.ownerName}`}
            </span>
            {c.owner && c.owner !== queueUser()?.id ? (
              <Notice tone="warn">Lệnh của {c.ownerName ?? 'người khác'}: chỉ gửi khi người đó đăng nhập lại trên máy này.</Notice>
            ) : c.error ? (
              <>
                <Notice tone="warn">Máy chủ không nhận: {c.error}</Notice>
                <div className="row">
                  <Button onClick={() => void retryQueued(c.key)}>Gửi lại</Button>
                  <Button kind="danger" onClick={() => dropQueued(c.key)}>
                    Bỏ lệnh này
                  </Button>
                </div>
              </>
            ) : (
              <span className="small">Chờ có mạng để gửi.</span>
            )}
          </div>
        ))}
      </div>
    </Page>
  );
}
