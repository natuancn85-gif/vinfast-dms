/** Một cảnh báo: việc cần làm, ghi chú, giao người, tạm ẩn, đánh dấu đã xử lý (có lý do). */
import { useState } from 'react';
import { Button, ErrorBox, Field, Input, Loading, Notice, Page, Select, Textarea } from '../components/ui';
import { api } from '../lib/api';
import { fmtDateTime } from '../lib/format';
import { navigate } from '../lib/router';
import { useSession } from '../lib/session';
import type { AlertRow } from '../components/AlertList';
import { useApi } from '../lib/use-api';

interface View {
  alert: AlertRow & { resolvedAt: string | null; resolvedBy: string | null; snoozedUntil: string | null; manual: boolean; owners: string[]; areaName: string };
  notes: { id: string; text: string | null; kind: string; assignee: string | null; until: string | null; by: string | null; createdAt: string }[];
}
const NOTE_KIND: Record<string, string> = { assign: 'Giao việc', snooze: 'Tạm ẩn', resolve: 'Đã xử lý' };

interface Person {
  id: string;
  username: string;
  fullName: string;
  roles: string[];
}

export function AlertDetail({ id }: { id: string }) {
  const { can } = useSession();
  const v = useApi<View>(`/alerts/${id}`);
  const people = useApi<Person[]>(can('alerts.resolve') ? '/alerts/assignees' : null);
  const [text, setText] = useState('');
  const [who, setWho] = useState('');
  const [days, setDays] = useState('3');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const act = async (path: string, body: unknown, done: string) => {
    setBusy(true);
    setErr(null);
    setInfo(null);
    try {
      const r = await api<{ willReopen?: boolean }>(`/alerts/${id}/${path}`, { body });
      setText('');
      setInfo(r?.willReopen ? `${done} Lưu ý: cảnh báo này tự kiểm lại, còn lệch thì sẽ mở lại.` : done);
      v.reload();
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };

  if (v.loading && !v.data) return <Loading />;
  if (!v.data) return <ErrorBox error={v.error} onRetry={v.reload} />;
  const a = v.data.alert;
  const open = !a.resolvedAt;
  return (
    <Page
      title={a.title}
      actions={
        <Button kind="ghost" onClick={() => navigate('/alerts')}>
          Bảng lệch
        </Button>
      }
    >
      <div className={`box ${a.severity === 'red' ? 'box-error' : 'box-warn'}`}>
        <span>
          {a.severity === 'red' ? 'Đỏ' : 'Vàng'} · {a.areaName} · mở {fmtDateTime(a.openedAt)}
          {a.ageDays > 0 && ` (${a.ageDays} ngày)`}
          {a.assignee && ` · giao ${a.assignee}`}
          {a.snoozedUntil && new Date(a.snoozedUntil) > new Date() && ` · tạm ẩn tới ${fmtDateTime(a.snoozedUntil)}`}
        </span>
      </div>
      <p>{a.message}</p>
      {a.todo && (
        <p>
          <strong>Việc cần làm:</strong> {a.todo}
        </p>
      )}
      {!open && <Notice tone="ok">Đã xử lý lúc {fmtDateTime(a.resolvedAt)}{a.resolvedBy ? ` bởi ${a.resolvedBy}` : ''}.</Notice>}

      <h2>Ghi chú</h2>
      {v.data.notes.length ? (
        <ul className="notes">
          {v.data.notes.map((n) => (
            <li key={n.id}>
              <span className="muted small">
                {fmtDateTime(n.createdAt)} · {n.by ?? 'hệ thống'}
              </span>
              <div>
                {NOTE_KIND[n.kind] ? <strong>{NOTE_KIND[n.kind]}{n.assignee ? ` cho ${n.assignee}` : ''}{n.until ? ` tới ${fmtDateTime(n.until)}` : ''}{n.text ? ': ' : ''}</strong> : null}
                {n.text}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">Chưa có ghi chú.</p>
      )}

      {open && (
        <div className="card stack">
          <Field label="Nội dung / lý do">
            <Textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} />
          </Field>
          <ErrorBox error={err} />
          {info && <Notice tone="ok">{info}</Notice>}
          <div className="row">
            <Button busy={busy} disabled={text.trim().length < 3} onClick={() => act('note', { text }, 'Đã ghi chú.')}>
              Ghi chú
            </Button>
            {can('alerts.resolve') && (
              <Button kind="secondary" busy={busy} disabled={text.trim().length < 3} onClick={() => act('resolve', { text }, 'Đã đánh dấu xử lý.')}>
                Đã xử lý
              </Button>
            )}
          </div>
          {can('alerts.resolve') && (
            <>
              <div className="row">
                <Select value={who} onChange={(e) => setWho(e.target.value)} aria-label="Giao cho">
                  <option value="">Giao cho…</option>
                  {people.data?.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.fullName} ({p.roles.join(', ')})
                    </option>
                  ))}
                </Select>
                <Button kind="secondary" busy={busy} disabled={!who} onClick={() => act('assign', { userId: who, text: text.trim() || undefined }, 'Đã giao việc.')}>
                  Giao
                </Button>
              </div>
              <div className="row">
                <Input type="number" min={1} max={7} value={days} onChange={(e) => setDays(e.target.value)} aria-label="Số ngày tạm ẩn" style={{ width: 90 }} />
                <Button kind="secondary" busy={busy} disabled={text.trim().length < 3} onClick={() => act('snooze', { days: Number(days), text }, 'Đã tạm ẩn.')}>
                  Tạm ẩn (ngày)
                </Button>
              </div>
            </>
          )}
        </div>
      )}
    </Page>
  );
}
