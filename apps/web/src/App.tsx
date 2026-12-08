import { Staff, StaffRoles } from './screens/Staff';
import { BookLock, History } from './screens/Settings';
import { CommissionReport, Commissions } from './screens/Commissions';
import { vi } from '@vin/shared';
import { useEffect, useState, type ReactNode } from 'react';
import { ALL_ITEMS, MENU } from './menu';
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
import { Receiving, ReceivingNew } from './screens/Receiving';
import { TransferEditor, Transfers } from './screens/Transfers';
import { Cash } from './screens/Cash';
import { OnlineLeads } from './screens/OnlineLeads';
import { Pos } from './screens/Pos';
import { NewVehicleSale, VehicleSaleDetail, VehicleSales } from './screens/VehicleSales';
import { RepairOrder, Workshop, WorkshopJobs } from './screens/Workshop';
import { WorkshopDesk } from './screens/WorkshopDesk';
import { Warranty, WarrantyClaim } from './screens/Warranty';
import { ClaimBatch, Claims } from './screens/Claims';
import { DailyReport, Money, MoneyVoucher } from './screens/Money';
import { Suppliers } from './screens/Suppliers';
import { VfLedger } from './screens/VfLedger';
import { Purchasing, PurchasingNew, Stock } from './screens/Stock';
import { ShopListings } from './screens/ShopListings';
import { Home } from './screens/Home';
import { Dashboard } from './screens/Dashboard';
import { Customers } from './screens/Customers';
import { Invoices } from './screens/Invoices';
import { BankAccounts } from './screens/BankAccounts';
import { Login } from './screens/Login';
import { NotAllowed, NotFound, Placeholder } from './screens/Placeholder';
import { Opening } from './screens/Opening';
import { Products } from './screens/Products';
import { Pricing, VfPrograms } from './screens/Pricing';
import { StockIssueNew, StockIssues } from './screens/StockIssues';

/** Màn hình đã làm: đường dẫn → (tham số) → màn hình. Màn hình bản sau tự thêm vào đây. */
export const ROUTES: {
  pattern: string;
  perm?: string;
  render: (p: Record<string, string>) => ReactNode;
}[] = [
  { pattern: '/', render: () => <Home /> },
  { pattern: '/dashboard', perm: 'money.view', render: () => <Dashboard /> },
  { pattern: '/invoices', perm: 'sales.manage', render: () => <Invoices /> },
  { pattern: '/customers', perm: 'sales.manage', render: () => <Customers /> },
  { pattern: '/staff', perm: 'users.manage', render: () => <Staff /> },
  { pattern: '/staff/roles', perm: 'users.manage', render: () => <StaffRoles /> },
  // W41: Nhật ký đổi quyền gộp vào Lịch sử thao tác (Cài đặt).
  { pattern: '/staff/log', perm: 'audit.view', render: () => <History /> },
  { pattern: '/settings/history', perm: 'audit.view', render: () => <History /> },
  { pattern: '/settings/book-lock', perm: 'docs.view', render: () => <BookLock /> },
  { pattern: '/commissions', perm: 'money.view', render: () => <Commissions /> },
  { pattern: '/commissions/report', perm: 'money.view', render: () => <CommissionReport /> },
  { pattern: '/customers/:id', perm: 'sales.manage', render: (p) => <Customers openId={p.id} /> },
  { pattern: '/bank-accounts', perm: 'money.view', render: () => <BankAccounts /> },
  { pattern: '/password', render: () => <ChangePassword /> },
  { pattern: '/dms', perm: 'dms.import', render: () => <DmsToday /> },
  { pattern: '/alerts', perm: 'alerts.view', render: () => <Alerts /> },
  {
    pattern: '/alerts/:id',
    perm: 'alerts.view',
    render: (p) => <AlertDetail id={p.id!} />,
  },
  { pattern: '/my-work', perm: 'docs.view', render: () => <MyWork /> },
  {
    pattern: '/approvals',
    perm: 'approve.manager',
    render: () => <Approvals />,
  },
  { pattern: '/morning', perm: 'money.view', render: () => <MorningReport /> },
  { pattern: '/agent', perm: 'agent.use', render: () => <Agent /> },
  {
    pattern: '/receiving',
    perm: 'stock.transfer',
    render: () => <Receiving />,
  },
  { pattern: '/receiving/new', perm: 'stock.transfer', render: () => <ReceivingNew /> },
  {
    pattern: '/transfers',
    perm: 'stock.transfer',
    render: () => <Transfers />,
  },
  { pattern: '/transfers/new', perm: 'stock.transfer', render: () => <TransferEditor /> },
  { pattern: '/transfers/:id', perm: 'stock.transfer', render: (p) => <TransferEditor id={p.id!} /> },
  { pattern: '/counts', perm: 'stock.count', render: () => <Counts /> },
  { pattern: '/counts/new', perm: 'stock.count', render: () => <Counts mode="new" /> },
  {
    pattern: '/counts/:id',
    perm: 'stock.count',
    render: (p) => <CountSession id={p.id!} />,
  },
  { pattern: '/queue', render: () => <QueueScreen /> },
  {
    pattern: '/sales/vehicles',
    perm: 'sales.manage',
    render: () => <VehicleSales />,
  },
  {
    pattern: '/sales/vehicles/new',
    perm: 'sales.manage',
    render: () => <NewVehicleSale />,
  },
  {
    pattern: '/sales/vehicles/:id',
    perm: 'sales.manage',
    render: (p) => <VehicleSaleDetail id={p.id!} />,
  },
  { pattern: '/pos', perm: 'sales.manage', render: () => <Pos /> },
  { pattern: '/cash', perm: 'cash.collect', render: () => <Cash /> },
  {
    pattern: '/online-leads',
    perm: 'sales.manage',
    render: () => <OnlineLeads />,
  },
  {
    pattern: '/workshop',
    perm: 'workshop.ro.manage',
    render: () => <Workshop />,
  },
  {
    pattern: '/workshop/new',
    perm: 'workshop.ro.manage',
    render: () => <WorkshopDesk />,
  },
  {
    // W32: nút "+ Sửa chữa", "+ Bảo hành" ở danh sách mở sẵn đúng loại.
    pattern: '/workshop/new/:kind',
    perm: 'workshop.ro.manage',
    render: (p) => <WorkshopDesk key={p.kind} initialKind={p.kind === 'bao-hanh' ? 'warranty' : 'repair'} />,
  },
  {
    pattern: '/workshop/tech',
    perm: 'workshop.tech',
    render: () => <WorkshopJobs mode="tech" />,
  },
  {
    pattern: '/workshop/parts',
    perm: 'workshop.parts.issue',
    render: () => <WorkshopJobs mode="parts" />,
  },
  {
    pattern: '/workshop/:id',
    perm: 'docs.view',
    render: (p) => <RepairOrder id={p.id!} />,
  },
  {
    pattern: '/shop-listings',
    perm: 'catalog.manage',
    render: () => <ShopListings />,
  },
  { pattern: '/catalog', perm: 'stock.view', render: () => <Products /> },
  { pattern: '/pricing', perm: 'price.manage', render: () => <Pricing /> },
  { pattern: '/vf-programs', perm: 'claims.manage', render: () => <VfPrograms /> },
  { pattern: '/stock-out/internal', perm: 'stock.transfer', render: () => <StockIssues kind="internal" /> },
  { pattern: '/stock-out/scrap', perm: 'stock.transfer', render: () => <StockIssues kind="scrap" /> },
  { pattern: '/stock-out/internal/new', perm: 'stock.transfer', render: () => <StockIssueNew kind="internal" /> },
  { pattern: '/stock-out/scrap/new', perm: 'stock.transfer', render: () => <StockIssueNew kind="scrap" /> },
  { pattern: '/stock', perm: 'stock.view', render: () => <Stock /> },
  { pattern: '/purchasing', perm: 'stock.view', render: () => <Purchasing /> },
  { pattern: '/suppliers', perm: 'docs.view', render: () => <Suppliers /> },
  { pattern: '/purchasing/new', perm: 'purchase.manage', render: () => <PurchasingNew /> },
  { pattern: '/claims', perm: 'claims.manage', render: () => <Claims /> },
  {
    pattern: '/claims/:id',
    perm: 'claims.manage',
    render: (p) => <ClaimBatch id={p.id!} />,
  },
  { pattern: '/vf-ledger', perm: 'money.view', render: () => <VfLedger /> },
  { pattern: '/money', perm: 'money.view', render: () => <Money /> },
  { pattern: '/money/thu', perm: 'cash.collect', render: () => <MoneyVoucher dir="thu" /> },
  { pattern: '/money/chi', perm: 'cash.collect', render: () => <MoneyVoucher dir="chi" /> },
  {
    pattern: '/reports/daily',
    perm: 'money.view',
    render: () => <DailyReport />,
  },
  {
    pattern: '/warranty',
    perm: 'workshop.ro.manage',
    render: () => <Warranty />,
  },
  { pattern: '/opening', perm: 'org.manage', render: () => <Opening /> },
  {
    pattern: '/warranty/:roId',
    perm: 'workshop.ro.manage',
    render: (p) => <WarrantyClaim roId={p.roId!} />,
  },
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

/** Mục menu ứng với đường dẫn đang mở: mục có đường dẫn dài nhất khớp đầu. */
function activeItem(path: string) {
  let best: (typeof ALL_ITEMS)[number] | null = null;
  for (const i of ALL_ITEMS) {
    if ((path === i.path || path.startsWith(`${i.path}/`)) && (!best || i.path.length > best.path.length)) best = i;
  }
  // "/sales/vehicles/<id>" là chi tiết đơn, không phải "Bán xe" mới.
  // Chi tiết đơn xe, danh sách cũ, bán quầy cũ: thuộc mục Hóa đơn / Bán hàng.
  if (path.startsWith('/sales/vehicles') && !path.startsWith('/sales/vehicles/new')) return ALL_ITEMS.find((i) => i.path === '/invoices') ?? best;
  // W29: lệnh sửa chữa, thợ, xuất phụ tùng, bảo hành cũ: thuộc mục "Sửa chữa, bảo hành".
  if (/^\/(workshop|warranty)(\/|$)/.test(path)) return ALL_ITEMS.find((i) => i.path === '/workshop') ?? best;
  if (path === '/pos') return ALL_ITEMS.find((i) => i.path === '/sales/vehicles/new') ?? best;
  return best;
}

function pageTitle(path: string) {
  if (path === '/') return 'Trang đầu';
  return activeItem(path)?.label ?? '';
}

/**
 * W34 (anh dặn): menu ngang trên cùng kiểu KiotViet. Thanh xanh có các nhóm; rê chuột hoặc bấm vào nhóm thì xổ ra mục con.
 * Màn nhỏ (điện thoại): nút ☰ mở danh sách nhóm xếp dọc.
 */
function TopNav({ path, open, onPick }: { path: string; open: boolean; onPick: () => void }) {
  const { can } = useSession();
  const active = activeItem(path);
  const [drop, setDrop] = useState<string | null>(null);
  useEffect(() => setDrop(null), [path]);
  useEffect(() => {
    if (!drop) return;
    const close = (e: MouseEvent) => !(e.target as HTMLElement).closest('.w-menu__group') && setDrop(null);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setDrop(null);
    document.addEventListener('click', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('click', close);
      document.removeEventListener('keydown', esc);
    };
  }, [drop]);
  return (
    <nav className={`w-menu${open ? ' open' : ''}`} aria-label="Menu">
      {MENU.map((g) => {
        const items = g.items.filter((i) => can(i.perm));
        if (!items.length) return null;
        const here = items.some((i) => i.path === active?.path);
        return (
          <div key={g.label} className={`w-menu__group${drop === g.label ? ' show' : ''}`} onMouseLeave={() => drop === g.label && setDrop(null)}>
            <button
              type="button"
              className={`w-menu__head${here ? ' active' : ''}`}
              aria-expanded={drop === g.label}
              aria-haspopup="true"
              onClick={() => setDrop((d) => (d === g.label ? null : g.label))}
            >
              <span aria-hidden>{g.icon}</span>
              {g.label}
              <span className="w-menu__caret" aria-hidden>
                ▾
              </span>
            </button>
            <div className="w-menu__drop" role="menu">
              {items.map((i) => (
                <Link
                  key={i.path}
                  to={i.path}
                  role="menuitem"
                  onClick={() => {
                    setDrop(null);
                    onPick();
                  }}
                  className={`w-menu__item${active?.path === i.path ? ' active' : ''}`}
                >
                  {i.label}
                </Link>
              ))}
            </div>
          </div>
        );
      })}
    </nav>
  );
}

export function App() {
  const s = useSession();
  const path = usePath();
  const online = useOnline();
  const queue = useQueue();
  const [navOpen, setNavOpen] = useState(false);
  if (s.loading) return <p className="center muted">{vi.common.loading}</p>;
  if (!s.user) return <Login />;
  if (s.mustChangePassword) return <ChangePassword forced />;
  if (!s.branch) return <BranchPicker />;
  return (
    <div className="shell w-app w-app--top">
      <div className="w-head">
        <header className="topbar">
          <button type="button" className="btn btn-ghost nav-toggle" aria-label="Mở menu" aria-expanded={navOpen} onClick={() => setNavOpen((o) => !o)}>
            ☰
          </button>
          <Link to="/" className="w-brand" onClick={() => setNavOpen(false)}>
            <span className="w-logo-mark">V</span>
            <span>{vi.common.appName}</span>
          </Link>
          <span className="topbar-title">{pageTitle(path)}</span>
          <span className="spacer" />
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
          <Link to="/password" className="small">
            {s.user.username}
          </Link>
          <button type="button" className="btn btn-ghost" onClick={() => s.logout()}>
            {vi.auth.logout}
          </button>
        </header>
        <TopNav path={path} open={navOpen} onPick={() => setNavOpen(false)} />
      </div>
      <div className="w-body">
        {!online && <div className="offline">{vi.common.offline}</div>}
        {queue.length > 0 && (
          <Link to="/queue" className="offline queue-bar">
            {queue.length} lệnh chờ gửi
            {queue.some((c) => c.error) ? ' (có lệnh bị từ chối, bấm để xem)' : ''}
          </Link>
        )}
        <main>
          <Screen path={path} />
        </main>
      </div>
    </div>
  );
}
