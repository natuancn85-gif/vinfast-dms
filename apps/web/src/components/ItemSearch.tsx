/**
 * W32 — Ô tìm hàng dùng chung cho mọi phiếu (chuyển chi nhánh, đặt phụ tùng, nhập hàng, xuất…), theo trường của Hàng hóa:
 * gõ mã, tên, mã vạch, nhóm, loại xe, màu, vị trí… là ra; mỗi dòng gợi ý hiện tên, mã, ĐVT, nhóm, thông số, vị trí, tồn, giá.
 */
import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { fmtMoney, fmtQty } from '../lib/format';
import type { ProductRow } from '../screens/Products';
import { useSuggestKeys } from './Suggest';
import { Input } from './ui';

/** Thông số ngắn của mã hàng: nhóm · loại xe · màu · thương hiệu. */
export const specOf = (p: Pick<ProductRow, 'groupName' | 'model' | 'color' | 'brand'>) => [p.groupName, p.model, p.color, p.brand].filter(Boolean).join(' · ');

export function ItemSearch({
  label,
  placeholder,
  warehouseId,
  anyItem,
  inStock,
  kinds,
  showPrice,
  disabled,
  onPick,
}: {
  label: string;
  placeholder: string;
  /** Chỉ hàng của kho này (tồn tính theo kho này). */
  warehouseId?: string;
  /** W43: hiện cả mã chưa từng có trong warehouseId (phiếu nhập hàng). */
  anyItem?: boolean;
  /** Chỉ mã còn tồn. */
  inStock?: boolean;
  /** Loại hàng, cách nhau dấu phẩy: part,accessory,battery… */
  kinds?: string;
  showPrice?: boolean;
  disabled?: boolean;
  onPick: (p: ProductRow) => void;
}) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [found, setFound] = useState<ProductRow[]>([]);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (!open || disabled) return;
    let live = true;
    const t = setTimeout(() => {
      const query: Record<string, string> = { q: q.trim(), limit: '30' };
      if (warehouseId) query.warehouseId = warehouseId;
      if (anyItem) query.anyItem = '1';
      if (inStock) query.stock = 'in';
      if (kinds) query.kinds = kinds;
      void api<{ rows: ProductRow[] }>('/catalog/products', { query }).then(
        (r) => live && (setFound(r.rows), setErr(null)),
        (e: Error) => live && setErr(e.message),
      );
    }, 200);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [q, open, warehouseId, anyItem, inStock, kinds, disabled]);
  const choose = (p: ProductRow) => (onPick(p), setQ(''), setOpen(false));
  // W52: ↑ ↓ chọn dòng gợi ý, Enter lấy, Esc đóng.
  const keys = useSuggestKeys(found, open && !disabled, choose, () => setOpen(false));
  return (
    <div className="search-box" style={{ flex: 1 }}>
      <Input aria-label={label} placeholder={placeholder} value={q} disabled={disabled} onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)} onChange={(e) => (setQ(e.target.value), setOpen(true))} onKeyDown={keys.onKeyDown} />
      {open && !disabled && (
        <ul className="search-drop item-drop" role="listbox">
          {found.length === 0 && <li className="muted small">{err ?? (q ? 'Không thấy hàng nào khớp' : inStock ? 'Kho không còn hàng' : 'Chưa có hàng')}</li>}
          {found.map((p, i) => (
            <li key={p.id} {...keys.itemProps(i)}>
              <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => choose(p)}>
                <span className="sd-name">{p.name}</span>
                <span className="sd-code">
                  {p.productCode}
                  {p.uom ? ` · ${p.uom}` : ''}
                  {specOf(p) ? ` · ${specOf(p)}` : ''}
                  {p.location ? ` · vị trí ${p.location}` : ''}
                </span>
                <span className={Number(p.onHand) > 0 ? 'sd-qty' : 'sd-qty sd-out'}>Tồn {fmtQty(p.onHand)}</span>
                {showPrice && <span className="sd-price">{p.retailPrice ? fmtMoney(p.retailPrice) : ''}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
