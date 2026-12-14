/**
 * W45 (anh dặn: "làm lại giao diện hợp với điện thoại hơn, theo màu giao diện web").
 * Điện thoại (≤ 760px): thanh dưới 5 nút như ứng dụng (Tổng quan, Bán xe, Sửa chữa, Kho, Thêm), cùng màu xanh thanh menu web,
 * vạch vàng dưới mục đang mở. "Thêm" mở bảng mọi nhóm menu + đổi mật khẩu, đăng xuất. Máy tính không hiện (CSS).
 */
import { useEffect, useState, type ReactNode } from 'react';
import { MENU, type MenuGroup, type MenuItem } from '../menu';
import { Link, navigate } from '../lib/router';
import { useSession } from '../lib/session';

const svg = (d: ReactNode) => (
  <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    {d}
  </svg>
);
const ICONS: Record<string, ReactNode> = {
  'Tổng quan': svg(<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" />),
  'Bán xe': svg(
    <>
      <circle cx="6" cy="17" r="3" />
      <circle cx="18" cy="17" r="3" />
      <path d="M9 17h6l-2-7h3l2 4M13 10h-3l-1 3" />
    </>,
  ),
  'Sửa chữa, bảo hành': svg(<path d="M14.7 6.3a4 4 0 0 0-5.4 5.1L3 17.7 6.3 21l6.3-6.3a4 4 0 0 0 5.1-5.4l-2.6 2.6-2.4-.6-.6-2.4z" />),
  Kho: svg(
    <>
      <path d="M3 8l9-5 9 5v12H3z" />
      <path d="M7 20v-8h10v8M7 16h10" />
    </>,
  ),
};
const MORE = svg(
  <>
    <rect x="3" y="3" width="7" height="7" rx="1.5" />
    <rect x="14" y="3" width="7" height="7" rx="1.5" />
    <rect x="3" y="14" width="7" height="7" rx="1.5" />
    <rect x="14" y="14" width="7" height="7" rx="1.5" />
  </>,
);
const SHORT: Record<string, string> = { 'Sửa chữa, bảo hành': 'Sửa chữa' };

/** Các nhóm đặt ở thanh dưới (nếu người này được xem). */
export const TAB_GROUPS = ['Tổng quan', 'Bán xe', 'Sửa chữa, bảo hành', 'Kho'];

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
            {ICONS[g.label]}
            <span>{SHORT[g.label] ?? g.label}</span>
          </button>
        ))}
        <button type="button" className={`m-tab${more || (here && !inTabs) ? ' on' : ''}`} aria-expanded={more} onClick={() => setMore((m) => !m)}>
          {MORE}
          <span>Thêm</span>
        </button>
      </nav>
    </>
  );
}
