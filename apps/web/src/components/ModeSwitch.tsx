/**
 * W49 (anh dặn sau khi thử iPhone): nút chuyển nhanh giữa các việc gần nhau ở góc trên màn
 * (Bán xe / Phụ tùng / Bảo hành; Tìm xe / Tìm phụ tùng). Chỉ hiện việc người này được quyền.
 */
import { navigate } from '../lib/router';
import { useSession } from '../lib/session';

export interface Mode {
  key: string;
  label: string;
  /** Đường dẫn để chuyển sang; không có thì gọi onPick (đổi ngay trong màn). */
  path?: string;
  perm?: string | string[];
}

export function ModeSwitch({ label, modes, current, onPick }: { label: string; modes: Mode[]; current: string; onPick?: (key: string) => void }) {
  const { can } = useSession();
  const shown = modes.filter((m) => !m.perm || can(m.perm));
  if (shown.length < 2) return null;
  return (
    <div className="seg mode-switch" role="group" aria-label={label}>
      {shown.map((m) => (
        <button
          key={m.key}
          type="button"
          className={`seg__btn${m.key === current ? ' on' : ''}`}
          aria-pressed={m.key === current}
          onClick={() => (m.key === current ? undefined : m.path ? navigate(m.path) : onPick?.(m.key))}
        >
          {m.label}
        </button>
      ))}
    </div>
  );
}

export const FIND_MODES: Mode[] = [
  { key: 'car', label: 'Tìm xe', path: '/find-car', perm: 'vehicle_sale.view' },
  { key: 'part', label: 'Tìm phụ tùng', path: '/find-part', perm: ['product.view', 'stock.view'] },
];
