/**
 * Trợ lý (T15C): hỏi bằng câu thường. AI chỉ đọc số liệu qua các lệnh có sẵn; việc ghi chỉ tạo lệnh chờ người khác duyệt.
 * Dữ liệu khách được máy chủ che trước khi gửi AI. Lịch sử hỏi đáp chỉ giữ trên màn hình này.
 */
import { useState } from 'react';
import { CommandCard } from '../components/CommandCard';
import { Button, ErrorBox, Notice, Page, Textarea } from '../components/ui';
import { api, ApiError } from '../lib/api';
import type { AgentCommand, AgentKind } from '../lib/types';
import { useApi } from '../lib/use-api';

interface Turn {
  /** Chữ ký máy chủ trên câu trả lời (gửi lại kèm lịch sử). */
  sig?: string;
  role: 'user' | 'assistant';
  text: string;
  commands?: { id: string; kind: string; status: string }[];
}

const EXAMPLES = ['VinFast còn nợ mình bao nhiêu?', 'Bảng lệch hôm nay có gì đỏ?', 'Có việc gì đang chờ duyệt?'];

export function Agent() {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<ApiError | null>(null);
  const kinds = useApi<AgentKind[]>('/agent/kinds');
  const pending = useApi<AgentCommand[]>('/agent/commands', { status: 'pending' });
  const title = (k: string) => kinds.data?.find((x) => x.kind === k)?.title ?? k;

  const ask = async (question: string) => {
    if (question.trim().length < 2) return;
    setBusy(true);
    setErr(null);
    const history = turns.slice(-20).map(({ role, text, sig }) => ({ role, text, sig }));
    setTurns((t) => [...t, { role: 'user', text: question }]);
    setQ('');
    try {
      const r = await api<{ answer: string; sig?: string; commands: Turn['commands'] }>('/agent/ask', { body: { question, history } });
      setTurns((t) => [...t, { role: 'assistant', text: r.answer, sig: r.sig, commands: r.commands }]);
      if (r.commands?.some((c) => c.status === 'pending')) pending.reload();
    } catch (e) {
      setErr(e instanceof ApiError ? e : new ApiError('UNKNOWN', String(e), 0));
      setTurns((t) => t.slice(0, -1));
      setQ(question);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Page title="Trợ lý">
      <Notice>Trợ lý đọc số liệu cửa hàng để trả lời. Tên, số điện thoại, CCCD khách được che trước khi gửi đi. Việc ghi sổ trợ lý chỉ tạo lệnh, phải có người khác duyệt.</Notice>
      <div className="chat">
        {turns.map((t, i) => (
          <div key={i} className={`bubble bubble-${t.role}`}>
            <div className="pre">{t.text}</div>
            {t.commands?.filter((c) => c.status === 'pending').map((c) => (
              <div key={c.id} className="small muted">
                Đã tạo lệnh chờ duyệt: {title(c.kind)}
              </div>
            ))}
          </div>
        ))}
        {busy && <div className="bubble bubble-assistant muted">Đang tìm số liệu…</div>}
      </div>
      {!turns.length && (
        <div className="chips">
          {EXAMPLES.map((e) => (
            <button key={e} type="button" className="chip" onClick={() => void ask(e)}>
              {e}
            </button>
          ))}
        </div>
      )}
      <ErrorBox error={err?.code === 'AI_NOT_CONFIGURED' ? 'Trợ lý AI chưa được bật trên máy chủ. Nhờ người cài máy chủ đặt khóa dịch vụ Claude.' : err} />
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          void ask(q);
        }}
      >
        <Textarea
          rows={2}
          value={q}
          placeholder="Hỏi trợ lý…"
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              void ask(q);
            }
          }}
        />
        <div className="row">
          <Button type="submit" busy={busy} disabled={q.trim().length < 2}>
            Hỏi
          </Button>
          {turns.length > 0 && (
            <Button kind="ghost" onClick={() => setTurns([])}>
              Hỏi chuyện mới
            </Button>
          )}
        </div>
      </form>
      {!!pending.data?.length && (
        <>
          <h2>Lệnh chờ duyệt</h2>
          <p className="muted small">Người xin lệnh không tự duyệt được.</p>
          <div className="stack">
            {pending.data.map((c) => (
              <CommandCard key={c.id} cmd={c} title={title(c.kind)} onDone={pending.reload} />
            ))}
          </div>
        </>
      )}
    </Page>
  );
}
