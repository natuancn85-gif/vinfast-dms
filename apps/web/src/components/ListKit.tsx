/**
 * W31 — Khuôn chung mọi mục (anh dặn, theo KiotViet): cột lọc bên trái, ô tìm ở trên, nút "+ Thêm" góc trên phải,
 * bảng có dòng tổng, chân bảng chọn số dòng và chuyển trang. Màn nào cũng dùng các mảnh ở đây cho giống nhau.
 */
import { Search, SlidersHorizontal } from 'lucide-react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { periodRange } from '../screens/Dashboard';
import { Button, Input, Select } from './ui';

export const PERIODS = [
  ['today', 'Hôm nay'],
  ['7d', '7 ngày qua'],
  ['month', 'Tháng này'],
  ['lastMonth', 'Tháng trước'],
  ['all', 'Toàn thời gian'],
] as const;
export type PeriodKey = (typeof PERIODS)[number][0];
export interface TimeValue {
  mode: 'preset' | 'custom';
  period: PeriodKey;
  from: string;
  to: string;
}
export const timeDefault = (period: PeriodKey = 'month'): TimeValue => ({ mode: 'preset', period, from: '', to: '' });
/** Khoảng ngày (YYYY-MM-DD, giờ Việt Nam) của bộ lọc thời gian; rỗng = mọi ngày. */
export function timeRange(t: TimeValue): { from?: string; to?: string } {
  if (t.mode === 'custom') return { ...(t.from ? { from: t.from } : {}), ...(t.to ? { to: t.to } : {}) };
  return t.period === 'all' ? {} : periodRange(t.period);
}
const vnDay = (iso: string) => new Date(new Date(iso).getTime() + 7 * 3600_000).toISOString().slice(0, 10);
/** Ngày (ISO) có nằm trong bộ lọc thời gian không. */
export function inTime(iso: string | null | undefined, t: TimeValue): boolean {
  const r = timeRange(t);
  if (!r.from && !r.to) return true;
  if (!iso) return false;
  const d = vnDay(iso);
  return (!r.from || d >= r.from) && (!r.to || d <= r.to);
}

/** W45: cột lọc bên trái; điện thoại gập lại sau nút "Bộ lọc" để danh sách hiện ngay (máy tính luôn mở, nút ẩn bằng CSS). */
export function FilterPane({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="btn btn-secondary inv-filter-toggle" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {open ? 'Ẩn bộ lọc ▴' : 'Bộ lọc ▾'}
      </button>
      <aside className={`card inv-filter${open ? ' open' : ''}`}>{children}</aside>
    </>
  );
}

/** Khung trang danh sách: lọc trái, tìm + nút trên, bảng dưới. */
export function ListLayout({ filters, search, actions, children }: { filters: ReactNode; search: ReactNode; actions?: ReactNode; children: ReactNode }) {
  // W45: điện thoại gập cột lọc lại sau nút "Bộ lọc", để danh sách hiện ngay (máy tính luôn mở, nút ẩn bằng CSS).
  return (
    <div className="inv-layout">
      <FilterPane>{filters}</FilterPane>
      <div>
        <div className="row list-top">
          {search}
          {actions}
        </div>
        {children}
      </div>
    </div>
  );
}

export function SearchBar({ label, placeholder, value, onChange, adv, onAdv }: { label: string; placeholder: string; value: string; onChange: (v: string) => void; adv?: boolean; onAdv?: () => void }) {
  return (
    <div className="inv-search">
      <Search size={18} strokeWidth={1.75} aria-hidden />
      <input aria-label={label} placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} />
      {onAdv && (
        <button type="button" aria-label="Tìm theo điều kiện" title="Tìm theo điều kiện" className={adv ? 'on' : ''} onClick={onAdv}>
          <SlidersHorizontal size={18} strokeWidth={1.75} aria-hidden />
        </button>
      )}
    </div>
  );
}

export function FilterGroup({ title, link, children }: { title: string; link?: ReactNode; children: ReactNode }) {
  return (
    <div>
      <h3 className="fg-head">
        <span>{title}</span>
        {link}
      </h3>
      {children}
    </div>
  );
}

/** Ô đánh dấu nhiều lựa chọn (Trạng thái, Kho, Chi nhánh…). */
export function CheckList<T extends string>({ options, value, onChange }: { options: readonly (readonly [T, string])[]; value: T[]; onChange: (v: T[]) => void }) {
  return (
    <div className="radio-list">
      {options.map(([k, l]) => (
        <label key={k}>
          <input type="checkbox" checked={value.includes(k)} onChange={(e) => onChange(e.target.checked ? [...value, k] : value.filter((x) => x !== k))} /> {l}
        </label>
      ))}
    </div>
  );
}

/** Chọn một (radio) dạng nút nhỏ như KiotViet: Tất cả / Có / Không. */
export function ChipPick<T extends string>({ options, value, onChange }: { options: readonly (readonly [T, string])[]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="chips">
      {options.map(([k, l]) => (
        <button key={k || 'all'} type="button" className={`chip${value === k ? ' on' : ''}`} onClick={() => onChange(k)}>
          {l}
        </button>
      ))}
    </div>
  );
}

let timeSeq = 0;
/** Thời gian: chọn nhanh (Tháng này…) hoặc Tùy chỉnh từ ngày đến ngày. */
export function TimeFilter({ value, onChange }: { value: TimeValue; onChange: (v: TimeValue) => void }) {
  const [name] = useState(() => `tg-${++timeSeq}`);
  return (
    <>
      <label className="inv-time">
        <input type="radio" name={name} checked={value.mode === 'preset'} onChange={() => onChange({ ...value, mode: 'preset' })} />
        <Select aria-label="Khoảng thời gian" value={value.period} onChange={(e) => onChange({ ...value, mode: 'preset', period: e.target.value as PeriodKey })}>
          {PERIODS.map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
        </Select>
      </label>
      <label className="inv-time">
        <input type="radio" name={name} checked={value.mode === 'custom'} onChange={() => onChange({ ...value, mode: 'custom' })} />
        <span>Tùy chỉnh</span>
      </label>
      {value.mode === 'custom' && (
        <div className="row">
          <Input type="date" aria-label="Từ ngày" value={value.from} onChange={(e) => onChange({ ...value, from: e.target.value })} />
          <Input type="date" aria-label="Đến ngày" value={value.to} onChange={(e) => onChange({ ...value, to: e.target.value })} />
        </div>
      )}
    </>
  );
}

/** Chia trang: trả về các dòng của trang đang xem và chân bảng (Hiển thị 15 dòng, ‹ Trang 1 / n ›). */
export function usePager<T>(rows: T[], unit: string, resetKey = '') {
  const [size, setSize] = useState(15);
  const [page, setPage] = useState(0);
  useEffect(() => setPage(0), [resetKey, size]);
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const cur = Math.min(page, pages - 1);
  const view = useMemo(() => rows.slice(cur * size, cur * size + size), [rows, cur, size]);
  const pager = (
    <div className="inv-pager">
      <span>Hiển thị</span>
      <Select aria-label="Số dòng" value={String(size)} onChange={(e) => setSize(Number(e.target.value))} style={{ width: 'auto' }}>
        {[15, 20, 50, 100].map((n) => (
          <option key={n} value={n}>
            {n} dòng
          </option>
        ))}
      </Select>
      <span style={{ flex: 1 }} />
      <Button kind="ghost" disabled={cur === 0} onClick={() => setPage(cur - 1)}>
        ‹
      </Button>
      <span>
        Trang {cur + 1} / {pages} · {rows.length} {unit}
      </span>
      <Button kind="ghost" disabled={cur + 1 >= pages} onClick={() => setPage(cur + 1)}>
        ›
      </Button>
    </div>
  );
  return { view, pager };
}

/** Bỏ dấu tiếng Việt để tìm "kim boi" ra "Kim Bôi". */
export const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();
/** Tìm theo mọi trường: mỗi từ gõ vào phải có trong một trường nào đó. */
export function matchText(q: string, fields: (string | null | undefined)[]): boolean {
  const words = fold(q).trim().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = fold(fields.filter(Boolean).join(' '));
  return words.every((w) => hay.includes(w));
}
