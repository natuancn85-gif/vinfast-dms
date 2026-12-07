/**
 * Xe đăng web (W6, T16): chọn xe trong danh mục để hiện trên trang bán hàng cho khách (/shop), sửa tên, mô tả, ảnh (https), thứ tự, bật/tắt.
 * Giá lấy tự động từ bảng giá bán lẻ; còn xe / đặt trước tính từ kho chính (không lộ số khung, giá vốn).
 */
import { useState } from 'react';
import { Button, DataTable, ErrorBox, Field, Input, Loading, Notice, Page, Select, Textarea } from '../components/ui';
import { api } from '../lib/api';
import { fmtMoney } from '../lib/format';
import { ChipPick, FilterGroup, ListLayout, SearchBar, matchText, usePager } from '../components/ListKit';
import { useApi } from '../lib/use-api';
import type { CatalogItem } from './Pos';

interface Listing {
  id: string;
  productCode: string;
  title: string;
  description: string | null;
  imageUrl: string | null;
  published: boolean;
  sortOrder: number;
}
interface Draft {
  productCode: string;
  title: string;
  description: string;
  imageUrl: string;
  published: boolean;
  sortOrder: string;
}
const toDraft = (l: Listing): Draft => ({ productCode: l.productCode, title: l.title, description: l.description ?? '', imageUrl: l.imageUrl ?? '', published: l.published, sortOrder: String(l.sortOrder) });

function Editor({ draft, price, onSaved, onCancel }: { draft: Draft; price: string | null; onSaved: () => void; onCancel: () => void }) {
  const [d, setD] = useState(draft);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      await api('/shop/listings', {
        method: 'PUT',
        body: { productCode: d.productCode, title: d.title, description: d.description || undefined, imageUrl: d.imageUrl || undefined, published: d.published, sortOrder: Number(d.sortOrder) || 0 },
      });
      onSaved();
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="card stack">
      <h2>{d.productCode}</h2>
      <p className="muted">Giá trên web: {price ? fmtMoney(price) : 'chưa có giá bán lẻ (web hiện "Liên hệ")'}</p>
      <Field label="Tên hiện trên web">
        <Input value={d.title} maxLength={120} onChange={(e) => setD({ ...d, title: e.target.value })} />
      </Field>
      <Field label="Mô tả ngắn">
        <Textarea value={d.description} maxLength={2000} onChange={(e) => setD({ ...d, description: e.target.value })} />
      </Field>
      <Field label="Đường dẫn ảnh (https://…)" hint="Ảnh cửa hàng tự chụp hoặc ảnh được phép dùng.">
        <Input value={d.imageUrl} onChange={(e) => setD({ ...d, imageUrl: e.target.value.trim() })} />
      </Field>
      {d.imageUrl.startsWith('https://') && <img className="thumb" style={{ width: 160, height: 120 }} src={d.imageUrl} alt="Xem trước ảnh" referrerPolicy="no-referrer" />}
      <div className="row">
        <Field label="Thứ tự">
          <Input inputMode="numeric" value={d.sortOrder} onChange={(e) => setD({ ...d, sortOrder: e.target.value.replace(/\D/g, '') })} style={{ width: 90 }} />
        </Field>
        <label className="row">
          <input type="checkbox" checked={d.published} onChange={(e) => setD({ ...d, published: e.target.checked })} /> Hiện trên web
        </label>
      </div>
      <ErrorBox error={err} />
      <div className="row">
        <Button busy={busy} disabled={!d.title.trim() || (!!d.imageUrl && !d.imageUrl.startsWith('https://'))} onClick={save}>
          Lưu
        </Button>
        <Button kind="ghost" onClick={onCancel}>
          Thôi
        </Button>
      </div>
    </div>
  );
}

export function ShopListings() {
  const r = useApi<Listing[]>('/shop/listings');
  const cars = useApi<CatalogItem[]>('/catalog/items', { kind: 'vehicle', limit: 200 });
  const [edit, setEdit] = useState<Draft | null>(null);
  const [add, setAdd] = useState('');
  const [ok, setOk] = useState(false);
  const priceOf = (code: string) => cars.data?.find((c) => c.productCode === code)?.retailPrice ?? null;
  const listed = new Set(r.data?.map((l) => l.productCode));
  const [text, setText] = useState('');
  const [pub, setPub] = useState<'' | 'on' | 'off'>('');
  const [adding, setAdding] = useState(false);
  const rows = (r.data ?? []).filter((l) => (!pub || (pub === 'on') === l.published) && matchText(text, [l.productCode, l.title, l.description]));
  const { view, pager } = usePager(rows, 'xe', JSON.stringify([text, pub]));
  return (
    <Page title="Xe đăng web">
      <ListLayout
        filters={
          <>
            <FilterGroup title="Trạng thái">
              <ChipPick
                options={
                  [
                    ['', 'Tất cả'],
                    ['on', 'Đang hiện'],
                    ['off', 'Đang ẩn'],
                  ] as const
                }
                value={pub}
                onChange={setPub}
              />
            </FilterGroup>
            <a className="btn btn-secondary" href="/shop" target="_blank" rel="noopener">
              Xem trang khách ↗
            </a>
          </>
        }
        search={<SearchBar label="Tìm xe đăng web" placeholder="Theo mã xe, tên trên web, mô tả…" value={text} onChange={setText} />}
        actions={<Button onClick={() => (setAdding((v) => !v), setEdit(null))}>{adding ? 'Đóng' : '+ Đăng xe'}</Button>}
      >
        {ok && <Notice tone="ok">Đã lưu. Trang khách cập nhật ngay.</Notice>}
        <ErrorBox error={r.error ?? cars.error} onRetry={r.reload} />
        {edit && <Editor key={edit.productCode} draft={edit} price={priceOf(edit.productCode)} onSaved={() => (setEdit(null), setOk(true), r.reload())} onCancel={() => setEdit(null)} />}
        {adding && !edit && (
          <div className="card row">
            <Select aria-label="Thêm xe lên web" value={add} onChange={(e) => setAdd(e.target.value)} style={{ flex: 1 }}>
              <option value="">Chọn xe trong danh mục để đăng</option>
              {cars.data
                ?.filter((c) => !listed.has(c.productCode))
                .map((c) => (
                  <option key={c.id} value={c.productCode}>
                    {c.productCode} · {c.name}
                  </option>
                ))}
            </Select>
            <Button
              disabled={!add}
              onClick={() => {
                const c = cars.data?.find((x) => x.productCode === add);
                setOk(false);
                setAdding(false);
                setEdit({ productCode: add, title: c?.name ?? add, description: '', imageUrl: '', published: true, sortOrder: String((r.data?.length ?? 0) + 1) });
                setAdd('');
              }}
            >
              Đăng xe này
            </Button>
          </div>
        )}
        {r.loading && !r.data && <Loading />}
        {r.data && (
          <div className="inv-table card">
            <table className="table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Mã xe</th>
                  <th>Tên trên web</th>
                  <th className="num">Giá</th>
                  <th>Trạng thái</th>
                </tr>
              </thead>
              <tbody>
                <tr className="inv-total">
                  <td colSpan={2}>{rows.length} xe</td>
                  <td colSpan={2} className="small">
                    Đang hiện {rows.filter((l) => l.published).length}
                  </td>
                  <td />
                </tr>
                {view.map((l) => (
                  <tr key={l.id} className="clickable" onClick={() => (setOk(false), setEdit(toDraft(l)))}>
                    <td>{l.sortOrder}</td>
                    <td className="mono">{l.productCode}</td>
                    <td>{l.title}</td>
                    <td className="num">{fmtMoney(priceOf(l.productCode)) || 'Liên hệ'}</td>
                    <td>{l.published ? 'Đang hiện' : 'Đang ẩn'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {pager}
          </div>
        )}
      </ListLayout>
    </Page>
  );
}
