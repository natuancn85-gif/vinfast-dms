/**
 * W52 (anh dặn 16/12/2026): mọi ô tìm khi nhập liệu đều có gợi ý khi gõ.
 * - `useSuggestKeys`: phím ↑ ↓ chọn dòng gợi ý, Enter lấy dòng đang chọn, Esc đóng (dùng cho mọi ô gợi ý: tìm hàng, khách, công việc…).
 * - `SuggestPick`: ô chọn có gõ tìm (thay ô chọn thả xuống dài như nhà cung cấp): gõ mã, tên, SĐT… không dấu cũng ra.
 */
import { useState, type KeyboardEvent, type ReactNode } from 'react';
import { matchText } from './ListKit';
import { Input } from './ui';

/** Phím cho danh sách gợi ý. `active` là dòng đang sáng (−1 = chưa chọn); gắn `onKeyDown` vào ô gõ, `itemProps(i)` vào từng dòng. */
/** `resetKey`: đổi thì sáng lại dòng đầu (mặc định: khi mảng `items` đổi; mảng tính lại mỗi lần vẽ thì truyền chữ đã gõ). */
export function useSuggestKeys<T>(items: T[], open: boolean, pick: (x: T) => void, close: () => void, resetKey?: string) {
  const [active, setActive] = useState(items.length ? 0 : -1);
  // Danh sách mới thì sáng dòng đầu: gõ xong bấm Enter là lấy luôn.
  const sig = resetKey ?? items;
  const [seen, setSeen] = useState<unknown>(sig);
  if (seen !== sig) {
    setSeen(sig);
    setActive(items.length ? 0 : -1);
  }
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (!open) return;
    if (e.key === 'ArrowDown' && items.length) {
      e.preventDefault();
      setActive((i) => (i + 1) % items.length);
    } else if (e.key === 'ArrowUp' && items.length) {
      e.preventDefault();
      setActive((i) => (i <= 0 ? items.length - 1 : i - 1));
    } else if (e.key === 'Enter' && items[active] !== undefined) {
      e.preventDefault();
      pick(items[active]);
    } else if (e.key === 'Escape') close();
  };
  const itemProps = (i: number) => ({
    className: i === active ? 'sd-on' : undefined,
    'aria-selected': i === active,
    role: 'option' as const,
    onMouseEnter: () => setActive(i),
    // Dòng đang chọn bằng phím luôn nằm trong khung nhìn.
    ref: i === active ? (el: HTMLLIElement | null) => el?.scrollIntoView?.({ block: 'nearest' }) : undefined,
  });
  return { active, onKeyDown, itemProps };
}

export interface SuggestOption {
  value: string;
  /** Chữ hiện trong ô khi đã chọn. */
  label: string;
  /** Dòng phụ (mã, SĐT, nợ…). */
  sub?: string;
  /** Chữ thêm để tìm (không hiện). */
  keywords?: string;
}

/** Ô chọn có gõ tìm, gợi ý ngay khi gõ. `extra`: dòng cuối cố định (VD "+ Thêm nhà cung cấp mới"). */
export function SuggestPick({ label, placeholder, value, options, onChange, extra, loading, disabled }: { label: string; placeholder: string; value: string; options: SuggestOption[]; onChange: (value: string) => void; extra?: { label: ReactNode; onPick: () => void }; loading?: boolean; disabled?: boolean }) {
  const chosen = options.find((o) => o.value === value) ?? null;
  const [q, setQ] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const text = q ?? chosen?.label ?? '';
  const found = q ? options.filter((o) => matchText(q, [o.label, o.sub, o.keywords])).slice(0, 50) : options.slice(0, 50);
  const close = () => (setOpen(false), setQ(null));
  const choose = (o: SuggestOption) => (onChange(o.value), close());
  const keys = useSuggestKeys(found, open, choose, close, `${q ?? ''}|${found.length}|${options.length}`);
  return (
    <div className="search-box suggest-pick">
      <Input
        aria-label={label}
        role="combobox"
        aria-expanded={open}
        aria-autocomplete="list"
        placeholder={loading ? 'Đang tải…' : placeholder}
        value={text}
        disabled={disabled}
        onFocus={(e) => (setOpen(true), e.currentTarget.select())}
        onBlur={() => setTimeout(close, 150)}
        onChange={(e) => (setQ(e.target.value), setOpen(true))}
        onKeyDown={keys.onKeyDown}
      />
      {open && !disabled && (
        <ul className="search-drop" role="listbox">
          {found.length === 0 && <li className="muted small">{q ? 'Không thấy kết quả khớp' : 'Chưa có dữ liệu'}</li>}
          {found.map((o, i) => (
            <li key={o.value} {...keys.itemProps(i)}>
              <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => choose(o)}>
                <span className="sd-name">{o.label}</span>
                {o.sub && <span className="sd-code">{o.sub}</span>}
              </button>
            </li>
          ))}
          {extra && (
            <li>
              <button type="button" className="sd-extra" onMouseDown={(e) => e.preventDefault()} onClick={() => (close(), extra.onPick())}>
                <span className="sd-name">{extra.label}</span>
              </button>
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
