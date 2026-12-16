import { scrollToTop } from './lib/scroll';
import { isTaskPath, setHomePath } from './lib/task-mode';
import { ErrorBoundary } from './components/ErrorBoundary';
import { vi } from '@vin/shared';
import { Suspense, lazy, useEffect, useState, type ComponentType, type ReactNode } from 'react';
import { ChevronDown, CircleUser, LogOut, Menu as MenuIcon, X } from 'lucide-react';
import { ALL_ITEMS, MENU } from './menu';
import { Link, match, navigate, usePath } from './lib/router';
import { useSession } from './lib/session';
import { BranchPicker } from './screens/BranchPicker';
import { ChangePassword } from './screens/ChangePassword';
import { AlertDetail } from './screens/AlertDetail';
import { Alerts } from './screens/Alerts';
import { Approvals, MyWork } from './screens/Approvals';
import { DmsToday } from './screens/DmsToday';
import { Counts, CountSession } from './screens/Counts';
import { QueueScreen, useQueue } from './screens/Queue';
import { Receiving, ReceivingNew } from './screens/Receiving';
import { TransferEditor, Transfers } from './screens/Transfers';
import { Cash } from './screens/Cash';
import { OnlineLeads } from './screens/OnlineLeads';
import { Pos } from './screens/Pos';
import { NewVehicleSale, VehicleSales } from './screens/VehicleSales';
import { VehicleSaleDetail } from './screens/VehicleSaleDetail';
import { FindCar } from './screens/FindCar';
import { FindPart } from './screens/FindPart';
import { RepairOrder, Workshop, WorkshopJobs } from './screens/Workshop';
import { WorkshopDesk } from './screens/WorkshopDesk';
import { DailyReport, Money, MoneyVoucher } from './screens/Money';
import { Suppliers } from './screens/Suppliers';
import { Purchasing, PurchasingNew, Stock } from './screens/Stock';
import { Home } from './screens/Home';
import { Dashboard } from './screens/Dashboard';
import { Customers } from './screens/Customers';
import { PinSetup, TotpSetup } from './screens/Security';
import { Invoices } from './screens/Invoices';
import { BankAccounts } from './screens/BankAccounts';
import { Login } from './screens/Login';
import { InstallApp } from './components/InstallApp';
import { MobileNav } from './components/MobileNav';
import { startTableLabels } from './lib/table-labels';
import { useStickyTop } from './components/StickyKit';
import { NotAllowed, NotFound, Placeholder } from './screens/Placeholder';
import { Products } from './screens/Products';
import { Pricing, VfPrograms } from './screens/Pricing';
import { StockIssueNew, StockIssues } from './screens/StockIssues';

/** Màn hình đã làm: đường dẫn → (tham số) → màn hình. Màn hình bản sau tự thêm vào đây. */
/**
 * W51 vòng 4 (tiêu chí 5.9): màn ít dùng (cài đặt, nhân viên, claim, công nợ VinFast, in, trợ lý…) tải riêng khi mở,
 * để lần đầu mở app trên điện thoại nhẹ hơn. Màn bán hàng, kho, thu ngân vẫn nằm trong gói chính (mở ngay, chạy được khi mạng chập chờn).
 */
function lazyScreen<M extends Record<string, unknown>, K extends keyof M & string>(load: () => Promise<M>, name: K): M[K] {
  return lazy(() => load().then((m) => ({ default: m[name] as ComponentType<unknown> }))) as unknown as M[K];
}
const Staff = lazyScreen(() => import('./screens/Staff'), 'Staff');
const StaffRoles = lazyScreen(() => import('./screens/Staff'), 'StaffRoles');
const BookLock = lazyScreen(() => import('./screens/Settings'), 'BookLock');
const History = lazyScreen(() => import('./screens/Settings'), 'History');
const Branches = lazyScreen(() => import('./screens/Branches'), 'Branches');
const CommissionReport = lazyScreen(() => import('./screens/Commissions'), 'CommissionReport');
const Commissions = lazyScreen(() => import('./screens/Commissions'), 'Commissions');
const Agent = lazyScreen(() => import('./screens/Agent'), 'Agent');
const MorningReport = lazyScreen(() => import('./screens/Morning'), 'MorningReport');
const Warranty = lazyScreen(() => import('./screens/Warranty'), 'Warranty');
const WarrantyClaim = lazyScreen(() => import('./screens/Warranty'), 'WarrantyClaim');
const ClaimBatch = lazyScreen(() => import('./screens/Claims'), 'ClaimBatch');
const Claims = lazyScreen(() => import('./screens/Claims'), 'Claims');
const VfLedger = lazyScreen(() => import('./screens/VfLedger'), 'VfLedger');
const Installments = lazyScreen(() => import('./screens/Installments'), 'Installments');
const ShopListings = lazyScreen(() => import('./screens/ShopListings'), 'ShopListings');
const PrintInvoice = lazyScreen(() => import('./screens/PrintInvoice'), 'PrintInvoice');
const Einvoice = lazyScreen(() => import('./screens/Einvoice'), 'Einvoice');
const Opening = lazyScreen(() => import('./screens/Opening'), 'Opening');

export const ROUTES: {
  pattern: string;
  perm?: string | string[];
  render: (p: Record<string, string>) => ReactNode;
}[] = [
  { pattern: '/', render: () => <Home /> },
  { pattern: '/dashboard', perm: 'dashboard.view', render: () => <Dashboard /> },
  { pattern: '/invoices', perm: 'invoice.view', render: () => <Invoices /> },
  { pattern: '/invoices/einvoice', perm: 'invoice.update_extra', render: () => <Einvoice /> },
  { pattern: '/print/:kind/:id', perm: 'invoice.view', render: (p) => <PrintInvoice kind={p.kind!} id={p.id!} /> },
  { pattern: '/customers', perm: 'customer.view', render: () => <Customers /> },
  { pattern: '/staff', perm: 'user.view', render: () => <Staff /> },
  { pattern: '/staff/roles', perm: 'user.view', render: () => <StaffRoles /> },
  // W41: Nhật ký đổi quyền gộp vào Lịch sử thao tác (Cài đặt).
  { pattern: '/staff/log', perm: 'audit.view', render: () => <History /> },
  { pattern: '/settings/history', perm: 'audit.view', render: () => <History /> },
  { pattern: '/settings/book-lock', perm: 'book_lock.view', render: () => <BookLock /> },
  { pattern: '/settings/branches', perm: 'branch.update', render: () => <Branches /> },
  { pattern: '/commissions', perm: 'commission.view', render: () => <Commissions /> },
  { pattern: '/commissions/report', perm: 'report.commission', render: () => <CommissionReport /> },
  { pattern: '/customers/:id', perm: 'customer.view', render: (p) => <Customers openId={p.id} /> },
  { pattern: '/bank-accounts', perm: ['report.bank', 'bank_account.update'], render: () => <BankAccounts /> },
  { pattern: '/password', render: () => <ChangePassword /> },
  { pattern: '/dms', perm: 'dms.view', render: () => <DmsToday /> },
  { pattern: '/alerts', perm: 'alert.view', render: () => <Alerts /> },
  {
    pattern: '/alerts/:id',
    perm: 'alert.view',
    render: (p) => <AlertDetail id={p.id!} />,
  },
  { pattern: '/my-work', perm: 'branch.member', render: () => <MyWork /> },
  {
    pattern: '/approvals',
    perm: 'approve.manager',
    render: () => <Approvals />,
  },
  { pattern: '/morning', perm: 'report.morning', render: () => <MorningReport /> },
  { pattern: '/agent', perm: 'agent.use', render: () => <Agent /> },
  {
    pattern: '/receiving',
    perm: 'receipt.view',
    render: () => <Receiving />,
  },
  { pattern: '/receiving/new', perm: 'receipt.create', render: () => <ReceivingNew /> },
  {
    pattern: '/transfers',
    perm: 'transfer.view',
    render: () => <Transfers />,
  },
  { pattern: '/transfers/new', perm: 'transfer.create', render: () => <TransferEditor /> },
  { pattern: '/transfers/:id', perm: 'transfer.view', render: (p) => <TransferEditor id={p.id!} /> },
  { pattern: '/counts', perm: 'count.view', render: () => <Counts key="list" /> },
  { pattern: '/counts/new', perm: 'count.create', render: () => <Counts key="new" mode="new" /> },
  {
    pattern: '/counts/:id',
    perm: 'count.view',
    render: (p) => <CountSession id={p.id!} />,
  },
  { pattern: '/queue', render: () => <QueueScreen /> },
  {
    pattern: '/sales/vehicles',
    perm: 'vehicle_sale.view',
    render: () => <VehicleSales />,
  },
  {
    pattern: '/sales/vehicles/new',
    perm: ['vehicle_sale.create', 'invoice.create'],
    render: () => <NewVehicleSale />,
  },
  {
    pattern: '/sales/vehicles/:id',
    perm: 'vehicle_sale.view',
    render: (p) => <VehicleSaleDetail id={p.id!} />,
  },
  // W46 (anh dặn): menu riêng Tìm xe.
  { pattern: '/find-car', perm: 'vehicle_sale.view', render: () => <FindCar /> },
  { pattern: '/find-part', perm: ['product.view', 'stock.view'], render: () => <FindPart /> },
  { pattern: '/pos', perm: 'invoice.create', render: () => <Pos /> },
  { pattern: '/cash', perm: 'shift.open', render: () => <Cash /> },
  {
    pattern: '/online-leads',
    perm: 'lead.view',
    render: () => <OnlineLeads />,
  },
  {
    pattern: '/workshop',
    perm: 'ro.view',
    render: () => <Workshop />,
  },
  {
    pattern: '/workshop/new',
    perm: 'ro.create',
    render: () => <WorkshopDesk />,
  },
  {
    // W32: nút "+ Sửa chữa", "+ Bảo hành" ở danh sách mở sẵn đúng loại.
    pattern: '/workshop/new/:kind',
    perm: 'ro.create',
    render: (p) => <WorkshopDesk key={p.kind} initialKind={p.kind === 'bao-hanh' ? 'warranty' : 'repair'} />,
  },
  {
    pattern: '/workshop/tech',
    perm: 'ro.tech',
    render: () => <WorkshopJobs mode="tech" />,
  },
  {
    pattern: '/workshop/parts',
    perm: 'ro.parts',
    render: () => <WorkshopJobs mode="parts" />,
  },
  {
    pattern: '/workshop/:id',
    perm: 'ro.view',
    render: (p) => <RepairOrder id={p.id!} />,
  },
  {
    pattern: '/shop-listings',
    perm: 'shop.view',
    render: () => <ShopListings />,
  },
  { pattern: '/catalog', perm: 'product.view', render: () => <Products /> },
  { pattern: '/pricing', perm: 'pricebook.view', render: () => <Pricing /> },
  { pattern: '/vf-programs', perm: 'claim.view', render: () => <VfPrograms /> },
  { pattern: '/stock-out/internal', perm: 'issue.view', render: () => <StockIssues kind="internal" /> },
  { pattern: '/stock-out/scrap', perm: 'issue.view', render: () => <StockIssues kind="scrap" /> },
  { pattern: '/stock-out/internal/new', perm: 'issue.internal', render: () => <StockIssueNew kind="internal" /> },
  { pattern: '/stock-out/scrap/new', perm: 'issue.scrap', render: () => <StockIssueNew kind="scrap" /> },
  { pattern: '/stock', perm: 'stock.view', render: () => <Stock /> },
  { pattern: '/purchasing', perm: 'purchase_order.view', render: () => <Purchasing /> },
  { pattern: '/suppliers', perm: 'supplier.view', render: () => <Suppliers /> },
  { pattern: '/purchasing/new', perm: 'purchase_order.create', render: () => <PurchasingNew /> },
  { pattern: '/claims', perm: 'claim.view', render: () => <Claims /> },
  {
    pattern: '/claims/:id',
    perm: 'claim.view',
    render: (p) => <ClaimBatch id={p.id!} />,
  },
  { pattern: '/vf-ledger', perm: 'vf_ledger.view', render: () => <VfLedger /> },
  { pattern: '/installments', perm: 'finance.view', render: () => <Installments /> },
  { pattern: '/money', perm: 'cashbook.view', render: () => <Money /> },
  { pattern: '/money/thu', perm: 'cashbook.create', render: () => <MoneyVoucher dir="thu" /> },
  { pattern: '/money/chi', perm: 'cashbook.create', render: () => <MoneyVoucher dir="chi" /> },
  {
    pattern: '/reports/daily',
    perm: 'report.daily',
    render: () => <DailyReport />,
  },
  {
    pattern: '/warranty',
    perm: 'ro.view',
    render: () => <Warranty />,
  },
  { pattern: '/opening', perm: 'opening.manage', render: () => <Opening /> },
  {
    pattern: '/warranty/:roId',
    perm: 'ro.view',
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
    if (p) return r.perm && !can(r.perm) ? <NotAllowed /> : <Suspense fallback={<p className="muted">Đang tải…</p>}>{r.render(p)}</Suspense>;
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
  if (path.startsWith('/print/') || path.startsWith('/invoices/')) return ALL_ITEMS.find((i) => i.path === '/invoices') ?? best;
  // W29: lệnh sửa chữa, thợ, xuất phụ tùng, bảo hành cũ: thuộc mục "Sửa chữa, bảo hành".
  if (path.startsWith('/workshop/new')) return ALL_ITEMS.find((i) => i.path === '/workshop/new') ?? best;
  if (/^\/(workshop|warranty)(\/|$)/.test(path)) return ALL_ITEMS.find((i) => i.path === '/workshop') ?? best;
  if (path === '/pos') return ALL_ITEMS.find((i) => i.path === '/sales/vehicles/new') ?? best;
  return best;
}


/**
 * W34 (anh dặn): menu ngang trên cùng kiểu KiotViet. Rê chuột hoặc bấm ▾ thì xổ ra mục con; bấm tên nhóm vào mục đầu (W43).
 * Màn nhỏ (điện thoại): nút menu mở danh sách nhóm xếp dọc.
 * W48 (cẩm nang): thanh trắng, icon nét đều, nhóm đang mở chữ xanh trên nền xanh nhạt — một màu nhấn, không dải màu.
 * Ô xổ đặt `position: fixed` theo vị trí nút (thanh menu cuộn ngang được nên không cắt ô xổ).
 */
function TopNav({ path, open, onPick }: { path: string; open: boolean; onPick: () => void }) {
  const { can } = useSession();
  const active = activeItem(path);
  const [drop, setDrop] = useState<{ label: string; left: number; top: number } | null>(null);
  useEffect(() => setDrop(null), [path]);
  useEffect(() => {
    if (!drop) return;
    const close = (e: MouseEvent) => !(e.target as HTMLElement).closest('.w-menu__group') && setDrop(null);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setDrop(null);
    const off = () => setDrop(null);
    document.addEventListener('click', close);
    document.addEventListener('keydown', esc);
    window.addEventListener('resize', off);
    return () => {
      document.removeEventListener('click', close);
      document.removeEventListener('keydown', esc);
      window.removeEventListener('resize', off);
    };
  }, [drop]);
  const wide = () => window.matchMedia('(min-width: 901px)').matches;
  const show = (label: string, el: HTMLElement) => {
    const r = el.closest('.w-menu__group')!.getBoundingClientRect();
    setDrop({ label, left: Math.min(r.left, window.innerWidth - 276), top: r.bottom + 4 });
  };
  return (
    <nav className={`w-menu${open ? ' open' : ''}`} aria-label="Menu">
      {MENU.map((g) => {
        const items = g.items.filter((i) => can(i.perm));
        if (!items.length) return null;
        const here = items.some((i) => i.path === active?.path);
        const isOpen = drop?.label === g.label;
        const Icon = g.icon;
        return (
          <div
            key={g.label}
            className={`w-menu__group${isOpen ? ' show' : ''}`}
            onMouseEnter={(e) => items.length > 1 && wide() && show(g.label, e.currentTarget)}
            onMouseLeave={() => isOpen && wide() && setDrop(null)}
          >
            <button
              type="button"
              className={`w-menu__head${here ? ' active' : ''}`}
              aria-current={here ? 'page' : undefined}
              onClick={() => {
                setDrop(null);
                onPick();
                navigate(items[0]!.path);
              }}
            >
              <Icon size={18} strokeWidth={1.75} aria-hidden />
              {g.label}
            </button>
            {/* W46: nhóm chỉ một mục (Claim VinFast) thì không có nút ▾, không xổ. */}
            {items.length > 1 && (
              <button
                type="button"
                className={`w-menu__caret${here ? ' active' : ''}`}
                aria-label={`Mở danh sách ${g.label}`}
                aria-expanded={isOpen}
                aria-haspopup="true"
                onClick={(e) => (isOpen ? setDrop(null) : show(g.label, e.currentTarget))}
              >
                <ChevronDown size={16} strokeWidth={2} aria-hidden />
              </button>
            )}
            {items.length > 1 && (
              <div className="w-menu__drop" role="menu" style={isOpen && wide() ? { left: drop.left, top: drop.top } : undefined}>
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
            )}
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
  useEffect(() => startTableLabels(), []);
  // W49: khung app cố định trên điện thoại: sang màn khác thì phần giữa về đầu.
  useEffect(() => scrollToTop(), [path]);
  useEffect(() => {
    if (!isTaskPath(path)) setHomePath(path);
  }, [path]);
  // W52: ô thêm hàng, tiêu đề bảng dính ngay dưới thanh trên (đo chiều cao thanh trên).
  useStickyTop(!s.loading && !!s.user && !!s.branch && !s.mustChangePassword && !s.mustSetupTotp && !s.offerPin);
  if (s.loading) return <p className="center muted">{vi.common.loading}</p>;
  if (!s.user) return <Login />;
  if (s.mustChangePassword) return <ChangePassword forced />;
  if (s.mustSetupTotp) return <TotpSetup forced />;
  if (s.offerPin) return <PinSetup onDone={s.pinOffered} />;
  if (!s.branch) return <BranchPicker />;
  return (
    <div className={`shell w-app w-app--top${isTaskPath(path) ? ' w-app--task' : ''}`}>
      <div className="w-head">
        <header className="topbar">
          <button type="button" className="icon-btn nav-toggle" aria-label="Mở menu" aria-expanded={navOpen} onClick={() => setNavOpen((o) => !o)}>
            {navOpen ? <X size={22} strokeWidth={1.75} aria-hidden /> : <MenuIcon size={22} strokeWidth={1.75} aria-hidden />}
          </button>
          <Link to="/" className="w-brand" onClick={() => setNavOpen(false)}>
            <span className="w-logo-mark" aria-hidden>
              V
            </span>
            <span>{vi.common.appName}</span>
          </Link>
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
          <Link to="/password" className="topbar-user" title="Đổi mật khẩu">
            <CircleUser size={20} strokeWidth={1.75} aria-hidden />
            <span>{s.user.username}</span>
          </Link>
          <button type="button" className="btn btn-ghost topbar-logout" aria-label={vi.auth.logout} onClick={() => s.logout()}>
            <LogOut size={20} strokeWidth={1.75} aria-hidden />
            <span>{vi.auth.logout}</span>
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
        {/* W45: khung mời cài chỉ ở trang đầu, không chiếm chỗ mọi màn. */}
        {(path === '/' || path === '/dashboard') && <InstallApp />}
        <main>
          <ErrorBoundary resetKey={path}>
            <Screen path={path} />
          </ErrorBoundary>
        </main>
      </div>
      <MobileNav path={path} active={activeItem(path)} />
    </div>
  );
}
