/** Khối giao diện cơ bản dùng chung. Nút to (bấm được trên điện thoại), chữ tiếng Việt từ vi.ts. */
import { vi } from '@vin/shared';
import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from 'react';
import type { ApiError } from '../lib/api';
import { Link } from '../lib/router';
import { moneyShort } from '../lib/format';
import { Icon, type IconName } from './Icon';

export function Page({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className="page">
      <header className="page-head">
        <h1>{title}</h1>
        {actions && <div className="page-actions">{actions}</div>}
      </header>
      {children}
    </section>
  );
}

/**
 * Cẩm nang UI: mỗi màn hình một nút chính (đặc, `primary`). Nút phụ dùng `secondary` (viền) hoặc `ghost` (chữ).
 * `danger` là nút chữ màu đỏ, không đặc, để không lấn nút chính.
 */
export function Button({ kind = 'primary', busy, children, ...rest }: { kind?: 'primary' | 'secondary' | 'danger' | 'ghost'; busy?: boolean } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" className={`btn btn-${kind}`} disabled={busy || rest.disabled} aria-busy={busy || undefined} {...rest}>
      {busy ? vi.common.loading : children}
    </button>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  );
}

export const Input = (p: InputHTMLAttributes<HTMLInputElement>) => <input className="input" {...p} />;
export const Textarea = (p: TextareaHTMLAttributes<HTMLTextAreaElement>) => <textarea className="input" {...p} />;
export const Select = (p: SelectHTMLAttributes<HTMLSelectElement>) => <select className="input" {...p} />;

export function ErrorBox({ error, onRetry }: { error: ApiError | Error | string | null | undefined; onRetry?: () => void }) {
  if (!error) return null;
  const msg = typeof error === 'string' ? error : error.message;
  return (
    <div className="box box-error" role="alert">
      <span>{msg}</span>
      {onRetry && (
        <Button kind="ghost" onClick={onRetry}>
          {vi.common.retry}
        </Button>
      )}
    </div>
  );
}

export const Notice = ({ children, tone = 'info' }: { children: ReactNode; tone?: 'info' | 'ok' | 'warn' }) => <div className={`box box-${tone}`}>{children}</div>;

export const Loading = () => <p className="muted">{vi.common.loading}</p>;

export const Empty = ({ children }: { children?: ReactNode }) => <p className="muted">{children ?? vi.common.empty}</p>;

export interface Column<T> {
  key: string;
  label: string;
  render: (row: T) => ReactNode;
  align?: 'right';
}

/** Bảng: máy tính hiện bảng, điện thoại hiện thẻ (CSS). */
export function DataTable<T>({ rows, columns, rowKey, onRow }: { rows: T[]; columns: Column<T>[]; rowKey: (r: T) => string; onRow?: (r: T) => void }) {
  if (!rows.length) return <Empty />;
  return (
    <table className="table">
      <thead>
        <tr>
          {columns.map((c) => (
            <th key={c.key} className={c.align === 'right' ? 'num' : undefined}>
              {c.label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={rowKey(r)} onClick={onRow ? () => onRow(r) : undefined} className={onRow ? 'clickable' : undefined}>
            {columns.map((c) => (
              <td key={c.key} data-label={c.label} className={c.align === 'right' ? 'num' : undefined}>
                {c.render(r)}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Số hero: câu trả lời của màn hình, to nhất, nằm trên cùng. Tiền tự làm tròn, đơn vị viết nhỏ hơn số. */
export function Hero({ label, money, value, unit, sub }: { label: ReactNode; money?: string; value?: ReactNode; unit?: string; sub?: ReactNode }) {
  const m = money !== undefined ? moneyShort(money) : null;
  return (
    <div className="hero">
      <span className="hero-label">{label}</span>
      <span className="hero-num">
        {m ? m.num : value}
        {(m?.unit ?? unit) && <span className="unit">{m ? m.unit : unit}</span>}
      </span>
      {sub && <span className="hero-sub">{sub}</span>}
    </div>
  );
}

/** Dòng danh sách theo mẫu: icon · tiêu đề + dòng phụ · giá trị hoặc ›. Có `to` thì cả dòng bấm được. */
export function ListRow({ icon, title, sub, value, to }: { icon?: IconName; title: ReactNode; sub?: ReactNode; value?: ReactNode; to?: string }) {
  const body = (
    <>
      {icon && (
        <span className="list-row__icon">
          <Icon name={icon} />
        </span>
      )}
      <span className="list-row__text">
        <span>{title}</span>
        {sub && <span className="list-row__sub">{sub}</span>}
      </span>
      {value !== undefined && <span className="list-row__value">{value}</span>}
      {to && (
        <span className="list-row__go">
          <Icon name="chevron" size={18} />
        </span>
      )}
    </>
  );
  return to ? (
    <Link to={to} className="list-row">
      {body}
    </Link>
  ) : (
    <div className="list-row">{body}</div>
  );
}

/** Phần ít dùng thu gọn sau "›" (thứ bậc 1 – vài – ẩn). */
export function More({ title, children, open }: { title: ReactNode; children: ReactNode; open?: boolean }) {
  return (
    <details className="more" open={open}>
      <summary>
        {title}
        <Icon name="chevron" size={18} />
      </summary>
      {children}
    </details>
  );
}
