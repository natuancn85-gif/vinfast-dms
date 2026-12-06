import { vi } from '@vin/shared';
import { useEffect, useState, type ReactNode } from 'react';
import { ALL_ITEMS } from './menu';
import { Link, match, usePath } from './lib/router';
import { useSession } from './lib/session';
import { BranchPicker } from './screens/BranchPicker';
import { ChangePassword } from './screens/ChangePassword';
import { Agent } from './screens/Agent';
import { AlertDetail } from './screens/AlertDetail';
import { Alerts } from './screens/Alerts';
import { Approvals, MyWork } from './screens/Approvals';
import { DmsToday } from './screens/DmsToday';
import { MorningReport } from './screens/Morning';
import { Home } from './screens/Home';
import { Login } from './screens/Login';
import { NotAllowed, NotFound, Placeholder } from './screens/Placeholder';

/** Màn hình đã làm: đường dẫn → (tham số) → màn hình. Màn hình bản sau tự thêm vào đây. */
export const ROUTES: { pattern: string; perm?: string; render: (p: Record<string, string>) => ReactNode }[] = [
  { pattern: '/', render: () => <Home /> },
  { pattern: '/password', render: () => <ChangePassword /> },
  { pattern: '/dms', perm: 'dms.import', render: () => <DmsToday /> },
  { pattern: '/alerts', perm: 'alerts.view', render: () => <Alerts /> },
  { pattern: '/alerts/:id', perm: 'alerts.view', render: (p) => <AlertDetail id={p.id!} /> },
  { pattern: '/my-work', perm: 'docs.view', render: () => <MyWork /> },
  { pattern: '/approvals', perm: 'approve.manager', render: () => <Approvals /> },
  { pattern: '/morning', perm: 'money.view', render: () => <MorningReport /> },
  { pattern: '/agent', perm: 'agent.use', render: () => <Agent /> },
];

function useOnline() {
  const [on, setOn] = useState(navigator.onLine);
  useEffect(() => {
    const up = () => setOn(true);
    const down = () => setOn(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
    };
  }, []);
  return on;
}

function Screen({ path }: { path: string }) {
  const { can } = useSession();
  for (const r of ROUTES) {
    const p = match(r.pattern, path);
    if (p) return r.perm && !can(r.perm) ? <NotAllowed /> : <>{r.render(p)}</>;
  }
  const item = ALL_ITEMS.find((i) => match(i.path, path));
  if (item) return can(item.perm) ? <Placeholder title={item.label} /> : <NotAllowed />;
  return <NotFound />;
}

export function App() {
  const s = useSession();
  const path = usePath();
  const online = useOnline();
  if (s.loading) return <p className="center muted">{vi.common.loading}</p>;
  if (!s.user) return <Login />;
  if (s.mustChangePassword) return <ChangePassword forced />;
  if (!s.branch) return <BranchPicker />;
  return (
    <div className="shell">
      <header className="topbar">
        <Link to="/" className="brand">
          {vi.common.appName}
        </Link>
        {s.branches.length > 1 ? (
          <select className="input branch-select" aria-label={vi.branch.current} value={s.branch.branchId} onChange={(e) => s.selectBranch(e.target.value)}>
            {s.branches.map((b) => (
              <option key={b.branchId} value={b.branchId}>
                {b.name}
              </option>
            ))}
          </select>
        ) : (
          <span className="branch-name">{s.branch.name}</span>
        )}
        <span className="spacer" />
        <Link to="/password" className="small">
          {s.user.username}
        </Link>
        <button type="button" className="btn btn-ghost" onClick={s.logout}>
          {vi.auth.logout}
        </button>
      </header>
      {!online && <div className="offline">{vi.common.offline}</div>}
      <main>
        <Screen path={path} />
      </main>
    </div>
  );
}
