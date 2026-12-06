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
import { Counts, CountSession } from './screens/Counts';
import { QueueScreen, useQueue } from './screens/Queue';
import { Receiving } from './screens/Receiving';
import { Transfers } from './screens/Transfers';
import { Cash } from './screens/Cash';
import { OnlineLeads } from './screens/OnlineLeads';
import { Pos } from './screens/Pos';
import { NewVehicleSale, VehicleSaleDetail, VehicleSales } from './screens/VehicleSales';
import { NewRepairOrder, RepairOrder, Workshop, WorkshopJobs } from './screens/Workshop';
import { Warranty, WarrantyClaim } from './screens/Warranty';
import { ClaimBatch, Claims } from './screens/Claims';
import { DailyReport, Money } from './screens/Money';
import { VfLedger } from './screens/VfLedger';
import { Purchasing, Stock } from './screens/Stock';
import { ShopListings } from './screens/ShopListings';
import { Home } from './screens/Home';
import { Login } from './screens/Login';
import { NotAllowed, NotFound, Placeholder } from './screens/Placeholder';
import { Opening } from './screens/Opening';
import { Catalog } from './screens/Catalog';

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
  { pattern: '/receiving', perm: 'stock.transfer', render: () => <Receiving /> },
  { pattern: '/transfers', perm: 'stock.transfer', render: () => <Transfers /> },
  { pattern: '/counts', perm: 'stock.count', render: () => <Counts /> },
  { pattern: '/counts/:id', perm: 'stock.count', render: (p) => <CountSession id={p.id!} /> },
  { pattern: '/queue', render: () => <QueueScreen /> },
  { pattern: '/sales/vehicles', perm: 'sales.manage', render: () => <VehicleSales /> },
  { pattern: '/sales/vehicles/new', perm: 'sales.manage', render: () => <NewVehicleSale /> },
  { pattern: '/sales/vehicles/:id', perm: 'sales.manage', render: (p) => <VehicleSaleDetail id={p.id!} /> },
  { pattern: '/pos', perm: 'sales.manage', render: () => <Pos /> },
  { pattern: '/cash', perm: 'cash.collect', render: () => <Cash /> },
  { pattern: '/online-leads', perm: 'sales.manage', render: () => <OnlineLeads /> },
  { pattern: '/workshop', perm: 'workshop.ro.manage', render: () => <Workshop /> },
  { pattern: '/workshop/new', perm: 'workshop.ro.manage', render: () => <NewRepairOrder /> },
  { pattern: '/workshop/tech', perm: 'workshop.tech', render: () => <WorkshopJobs mode="tech" /> },
  { pattern: '/workshop/parts', perm: 'workshop.parts.issue', render: () => <WorkshopJobs mode="parts" /> },
  { pattern: '/workshop/:id', perm: 'docs.view', render: (p) => <RepairOrder id={p.id!} /> },
  { pattern: '/shop-listings', perm: 'catalog.manage', render: () => <ShopListings /> },
  { pattern: '/catalog', perm: 'catalog.manage', render: () => <Catalog /> },
  { pattern: '/stock', perm: 'stock.view', render: () => <Stock /> },
  { pattern: '/purchasing', perm: 'stock.view', render: () => <Purchasing /> },
  { pattern: '/claims', perm: 'claims.manage', render: () => <Claims /> },
  { pattern: '/claims/:id', perm: 'claims.manage', render: (p) => <ClaimBatch id={p.id!} /> },
  { pattern: '/vf-ledger', perm: 'money.view', render: () => <VfLedger /> },
  { pattern: '/money', perm: 'money.view', render: () => <Money /> },
  { pattern: '/reports/daily', perm: 'money.view', render: () => <DailyReport /> },
  { pattern: '/warranty', perm: 'workshop.ro.manage', render: () => <Warranty /> },
  { pattern: '/opening', perm: 'org.manage', render: () => <Opening /> },
  { pattern: '/warranty/:roId', perm: 'workshop.ro.manage', render: (p) => <WarrantyClaim roId={p.roId!} /> },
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
  const queue = useQueue();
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
      {queue.length > 0 && (
        <Link to="/queue" className="offline queue-bar">
          {queue.length} lệnh chờ gửi{queue.some((c) => c.error) ? ' (có lệnh bị từ chối, bấm để xem)' : ''}
        </Link>
      )}
      <main>
        <Screen path={path} />
      </main>
    </div>
  );
}
