/** Khối giao diện cơ bản dùng chung. Nút to (bấm được trên điện thoại), chữ tiếng Việt từ vi.ts. */
import { vi } from '@vin/shared';
import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from 'react';
import type { ApiError } from '../lib/api';
import { TaskClose } from './TaskClose';

export function Page({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className="page">
      <header className="page-head">
        <TaskClose />
        <h1>{title}</h1>
        {actions && <div className="page-actions">{actions}</div>}
      </header>
      {children}
    </section>
  );
}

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
  // W43: người dùng bấm "Hủy" ở câu hỏi xác nhận thì không báo lỗi.
  if (!error || (typeof error === 'object' && 'code' in error && error.code === 'CANCELLED_BY_USER')) return null;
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

/** W48 (cẩm nang mục 7): đang tải hiện khung xám đúng hình danh sách sắp hiện, không vòng quay; chữ vẫn có cho máy đọc màn hình. */
export const Loading = () => (
  <div className="skeleton" role="status" aria-live="polite">
    <span className="sr-only">{vi.common.loading}</span>
    <span className="skeleton-line" style={{ width: '40%' }} />
    <span className="skeleton-line" />
    <span className="skeleton-line" />
    <span className="skeleton-line" style={{ width: '70%' }} />
  </div>
);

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
