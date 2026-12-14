/**
 * W45 (anh dặn: "làm lại giao diện hợp với điện thoại hơn, theo màu giao diện web").
 * Điện thoại (≤ 760px): thanh dưới 5 nút như ứng dụng (Tổng quan, Bán xe, Tìm xe/phụ tùng, Kho, Thêm), màu xanh VinFast
 * của thanh menu web (W48), mục đang mở chữ trắng đậm có vạch. "Thêm" mở bảng mọi nhóm menu + đổi mật khẩu, đăng xuất. Máy tính không hiện (CSS).
 */
import { LayoutGrid } from 'lucide-react';
import { useEffect, useState } from 'react';
import { MENU, type MenuGroup, type MenuItem } from '../menu';
import { Link, navigate } from '../lib/router';
import { useSession } from '../lib/session';

// Icon dùng chung bộ Lucide của menu (W48); "Thêm" là ô lưới.
const SHORT: Record<string, string> = { 'Tìm xe': 'Tìm xe, PT' };

/** Các nhóm đặt ở thanh dưới (nếu người này được xem). W49 (anh dặn sau khi thử iPhone): Sửa chữa → Tìm xe, phụ tùng. */
export const TAB_GROUPS = ['Tổng quan', 'Bán xe', 'Tìm xe', 'Kho'];

export function MobileNav({ path, active }: { path: string; active: MenuItem | null }) {
  const { can, user, logout } = useSession();
  const [more, setMore] = useState(false);
  useEffect(() => setMore(false), [path]);
  useEffect(() => {
    document.body.classList.toggle('modal-open', more);
    return () => document.body.classList.remove('modal-open');
  }, [more]);
  const groups = MENU.map((g): MenuGroup => ({ ...g, items: g.items.filter((i) => can(i.perm)) })).filter((g) => g.items.length);
  const here = groups.find((g) => g.items.some((i) => i.path === active?.path))?.label ?? (path === '/' ? 'Tổng quan' : null);
  const tabs = groups.filter((g) => TAB_GROUPS.includes(g.label));
  const inTabs = tabs.some((g) => g.label === here);
  return (
    <>
      {more && (
        <div className="m-sheet" role="dialog" aria-label="Tất cả chức năng">
          <div className="m-sheet__body">
            {groups.map((g) => (
              <section key={g.label} className="m-sheet__group">
                <h2>{g.label}</h2>
                <div className="m-sheet__items">
                  {g.items.map((i) => (
                    <Link key={g.label + i.path} to={i.path} className={`m-sheet__item${i.path === active?.path ? ' on' : ''}`} onClick={() => setMore(false)}>
                      {i.label}
                    </Link>
                  ))}
                </div>
              </section>
            ))}
            <section className="m-sheet__group">
              <h2>Tài khoản{user ? `: ${user.username}` : ''}</h2>
              <div className="m-sheet__items">
                <Link to="/password" className="m-sheet__item" onClick={() => setMore(false)}>
                  Đổi mật khẩu
                </Link>
                <button type="button" className="m-sheet__item m-sheet__out" onClick={() => void logout()}>
                  Đăng xuất
                </button>
              </div>
            </section>
          </div>
        </div>
      )}
      <nav className="m-tabs" aria-label="Menu điện thoại">
        {tabs.map((g) => (
          <button
            key={g.label}
            type="button"
            className={`m-tab${!more && here === g.label ? ' on' : ''}`}
            aria-current={!more && here === g.label ? 'page' : undefined}
            onClick={() => {
              setMore(false);
              navigate(g.items[0]!.path);
            }}
          >
            <g.icon size={24} strokeWidth={1.75} aria-hidden />
            <span>{SHORT[g.label] ?? g.label}</span>
          </button>
        ))}
        <button type="button" className={`m-tab${more || (here && !inTabs) ? ' on' : ''}`} aria-expanded={more} onClick={() => setMore((m) => !m)}>
          <LayoutGrid size={24} strokeWidth={1.75} aria-hidden />
          <span>Thêm</span>
        </button>
      </nav>
    </>
  );
}
