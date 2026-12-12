/** Trang đầu: các việc người này được làm ở chi nhánh đang chọn (theo quyền). */
import { MENU } from '../menu';
import { Link } from '../lib/router';
import { useSession } from '../lib/session';
import { Page } from '../components/ui';
import { Dashboard } from './Dashboard';

export function Home() {
  const { can, branch } = useSession();
  // W26: người xem được tiền vào thẳng Tổng quan bán hàng.
  if (can('dashboard.view')) return <Dashboard />;
  return (
    <Page title={branch ? branch.name : ''}>
      {MENU.map((g) => {
        const items = g.items.filter((i) => can(i.perm));
        if (!items.length) return null;
        return (
          <div key={g.label} className="tile-group">
            <h2>{g.label}</h2>
            <div className="tiles">
              {items.map((i) => (
                <Link key={i.path} to={i.path} className={`tile${i.ready ? '' : ' tile-soon'}`}>
                  {i.label}
                  {!i.ready && <span className="small muted"> (sắp có)</span>}
                </Link>
              ))}
            </div>
          </div>
        );
      })}
    </Page>
  );
}
