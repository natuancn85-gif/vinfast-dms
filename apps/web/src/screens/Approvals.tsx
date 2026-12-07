/** Hộp duyệt (T14): việc chờ duyệt ở chi nhánh + lệnh trợ lý chờ duyệt. Dùng trên điện thoại. */
import { AlertList } from '../components/AlertList';
import { ApprovalCard } from '../components/ApprovalCard';
import { CommandCard } from '../components/CommandCard';
import { Empty, ErrorBox, Loading, Page } from '../components/ui';
import { useSession } from '../lib/session';
import type { AgentCommand, AgentKind, ApprovalItem } from '../lib/types';
import { useApi } from '../lib/use-api';

export function Approvals() {
  const { can } = useSession();
  const inbox = useApi<ApprovalItem[]>('/approvals');
  const cmds = useApi<AgentCommand[]>(can('agent.use') ? '/agent/commands' : null, { status: 'pending' });
  const kinds = useApi<AgentKind[]>(can('agent.use') ? '/agent/kinds' : null);
  const kindTitle = (k: string) => kinds.data?.find((x) => x.kind === k)?.title ?? k;
  const reload = () => (inbox.reload(), cmds.reload());
  return (
    <Page title="Chờ duyệt">
      <ErrorBox error={inbox.error} onRetry={inbox.reload} />
      {inbox.loading && !inbox.data ? (
        <Loading />
      ) : (
        <div className="stack">
          {inbox.data?.map((i) => <ApprovalCard key={`${i.kind}-${i.id}`} item={i} canDecide onDone={reload} />)}
          {cmds.data?.map((c) => <CommandCard key={c.id} cmd={c} title={kindTitle(c.kind)} onDone={reload} />)}
          {!inbox.data?.length && !cmds.data?.length && <Empty>Không có việc chờ duyệt.</Empty>}
        </div>
      )}
    </Page>
  );
}

/** Việc của tôi (T14): cảnh báo theo vai trò + việc được giao + việc chờ mình duyệt. */
export function MyWork() {
  const w = useApi<{ roles: string[]; alerts: Parameters<typeof AlertList>[0]['alerts']; summary: { red: number; yellow: number }; approvals: ApprovalItem[]; agentCommands?: { id: string; kind: string }[] }>('/my-work');
  return (
    <Page title="Việc của tôi">
      <ErrorBox error={w.error} onRetry={w.reload} />
      {w.loading && !w.data && <Loading />}
      {w.data && (
        <>
          <p>
            <span className="badge sev-red">{w.data.summary.red} đỏ</span> <span className="badge sev-yellow">{w.data.summary.yellow} vàng</span>
            {w.data.approvals.length > 0 && <span className="badge badge-store"> {w.data.approvals.length} chờ duyệt</span>}
          </p>
          {w.data.approvals.length > 0 && (
            <>
              <h2>Chờ tôi duyệt</h2>
              <div className="stack">
                {w.data.approvals.map((i) => (
                  <ApprovalCard key={`${i.kind}-${i.id}`} item={i} canDecide onDone={w.reload} />
                ))}
              </div>
            </>
          )}
          {(w.data.agentCommands?.length ?? 0) > 0 && (
            <p data-testid="mywork-agent">
              Lệnh trợ lý chờ duyệt: {w.data.agentCommands!.length}. <a href="#/approvals">Mở màn Chờ duyệt</a>
            </p>
          )}
          <h2>Cảnh báo của tôi</h2>
          <AlertList alerts={w.data.alerts} />
        </>
      )}
    </Page>
  );
}
