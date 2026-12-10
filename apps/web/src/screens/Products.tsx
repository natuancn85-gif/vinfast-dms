/**
 * W28 — Hàng hóa (anh dặn: một trang gồm toàn bộ hàng hóa của mọi kho, có nút bấm từng kho hoặc tất cả các kho; thêm trường
 * và bộ lọc như màn Hàng hóa KiotViet; ô tìm kiếm tìm được mọi thông tin gắn với hàng; có nhóm hàng).
 * Bố cục KiotViet: cột lọc trái (nhóm hàng + Tạo mới, tồn kho, thời gian tạo, nhà cung cấp, thương hiệu, vị trí, loại hàng,
 * hàng quà tặng, trạng thái), trên bảng: nút kho, ô tìm, chọn cột hiện. Bấm một dòng: sửa thông tin, đặt giá ngay dưới dòng.
 */
import { useEffect, useMemo, useState } from 'react';
import { ITEM_KIND_LABEL, type ItemKind } from '@vin/shared';
import { Button, ErrorBox, Input, Loading, Notice, Page, Select } from '../components/ui';
import { api } from '../lib/api';
import { fmtDateTime, fmtMoney, fmtQty } from '../lib/format';
import { SearchBar } from '../components/ListKit';
import { useApi } from '../lib/use-api';
import { useWarehouses } from '../lib/warehouses';
import { NewItem, type CatalogRow } from './Catalog';
import { ItemDetail } from './ItemDetail';
import { KvRow, Modal } from '../components/Modal';

export interface ProductRow extends CatalogRow {
  dmsName: string | null;
  createdAt: string;
  onHand: string;
  cost: string | null;
  byWarehouse: Record<string, number>;
  tracking: string;
  /** W30: giá ở các bảng giá được hỏi (id bảng → giá). */
  bookPrices?: Record<string, string>;
  /** W31: giá nhập cuối. */
  lastCost?: string | null;
}
interface Filters {
  groups: { name: string; n: number }[];
  brands: string[];
  locations: string[];
  suppliers: string[];
  kinds: ItemKind[];
}

/** Cột chọn hiện / ẩn như KiotViet (lưu trên máy). */
const COLS = [
  ['code', 'Mã hàng'],
  ['barcode', 'Mã vạch'],
  ['name', 'Tên hàng'],
  ['group', 'Nhóm hàng'],
  ['kind', 'Loại hàng'],
  ['brand', 'Thương hiệu'],
  ['price', 'Giá bán'],
  ['cost', 'Giá vốn'],
  ['stock', 'Tồn kho'],
  ['byWh', 'Tồn từng kho'],
  ['location', 'Vị trí'],
  ['minmax', 'Định mức tồn'],
  ['supplier', 'Nhà cung cấp'],
  ['status', 'Trạng thái'],
  ['created', 'Thời gian tạo'],
] as const;
type Col = (typeof COLS)[number][0];
const DEFAULT_COLS: Col[] = ['code', 'name', 'group', 'kind', 'price', 'cost', 'stock', 'byWh', 'location', 'supplier'];
const COLS_KEY = 'w28-cot-hang-hoa';

function Radio<T extends string>({ name, value, set, options }: { name: string; value: T; set: (v: T) => void; options: readonly (readonly [T, string])[] }) {
  return (
    <div className="radio-list">
      {options.map(([v, l]) => (
        <label key={v}>
          <input type="radio" name={name} checked={value === v} onChange={() => set(v)} /> {l}
        </label>
      ))}
    </div>
  );
}

function NewGroup({ onDone, onClose }: { onDone: (name: string) => void; onClose: () => void }) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  return (
    <Modal
      title="Thêm nhóm hàng"
      size="sm"
      onClose={onClose}
      footer={
        <>
          <Button kind="secondary" onClick={onClose}>
            Bỏ qua
          </Button>
      <Button
        busy={busy}
        disabled={!name.trim()}
        onClick={async () => {
          setBusy(true);
          setErr(null);
          try {
            await api('/catalog/groups', { body: { name: name.trim() } });
            onDone(name.trim());
          } catch (e) {
            setErr(e as Error);
          } finally {
            setBusy(false);
          }
        }}
      >
        Lưu nhóm
      </Button>
        </>
      }
    >
      <KvRow label="Tên nhóm" req hint="Nhóm hàng dùng chung mọi chi nhánh, để lọc và báo cáo.">
        <Input aria-label="Tên nhóm hàng mới" autoFocus placeholder="Ví dụ: Phụ tùng điện" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
      </KvRow>
      <ErrorBox error={err} />
    </Modal>
  );
}

export function Products() {
  const w = useWarehouses();
  const filters = useApi<Filters>('/catalog/product-filters');
  const [wh, setWh] = useState('');
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  const [group, setGroup] = useState('');
  const [stock, setStock] = useState<'' | 'in' | 'out' | 'below' | 'above'>('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [supplier, setSupplier] = useState('');
  const [brand, setBrand] = useState('');
  const [location, setLocation] = useState('');
  const [kinds, setKinds] = useState<ItemKind[]>([]);
  const [gift, setGift] = useState<'' | '1' | '0'>('');
  const [status, setStatus] = useState<'active' | 'inactive' | 'all'>('active');
  const [size, setSize] = useState(15);
  const [page, setPage] = useState(0);
  const [cols, setCols] = useState<Col[]>(() => {
    try {
      const v = JSON.parse(localStorage.getItem(COLS_KEY) ?? 'null') as Col[] | null;
      return Array.isArray(v) && v.length ? v : DEFAULT_COLS;
    } catch {
      return DEFAULT_COLS;
    }
  });
  const [pickCols, setPickCols] = useState(false);
  const [newGroup, setNewGroup] = useState(false);
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  // Gõ tới đâu tìm tới đó.
  useEffect(() => {
    const t = setTimeout(() => setQ(text.trim()), 350);
    return () => clearTimeout(t);
  }, [text]);
  // W44 vòng 5: trình duyệt chặn / đầy bộ nhớ thì bỏ qua, không làm hỏng màn hình.
  useEffect(() => {
    try {
      localStorage.setItem(COLS_KEY, JSON.stringify(cols));
    } catch {
      /* bỏ qua */
    }
  }, [cols]);
  const query = { q, warehouseId: wh, groupName: group, stock, createdFrom: from, createdTo: to, supplier, brand, location, kinds: kinds.join(','), gift, status, limit: String(size), offset: String(page * size) };
  const clean = Object.fromEntries(Object.entries(query).filter(([, v]) => v)) as Record<string, string>;
  // W31: về trang 1 khi đổi điều kiện lọc.
  const filterKey = JSON.stringify({ ...query, limit: '', offset: '' });
  useEffect(() => setPage(0), [filterKey]);
  const r = useApi<{ rows: ProductRow[]; total: number; totalQty: string; totalValue: string }>('/catalog/products', clean);
  const show = (c: Col) => cols.includes(c);
  const clear = () => {
    setText('');
    setGroup('');
    setStock('');
    setFrom('');
    setTo('');
    setSupplier('');
    setBrand('');
    setLocation('');
    setKinds([]);
    setGift('');
    setStatus('active');
  };
  const whNames = useMemo(() => w.mine.map((x) => x.name), [w.mine]);
  const done = (m: string) => {
    setMsg(m);
    setOpen(null);
    setAdding(false);
    r.reload();
    filters.reload();
  };
  const ncols = cols.length + 1;
  return (
    <Page
      title="Hàng hóa"
      actions={
        <>
          <Button kind="secondary" onClick={() => setNewGroup((x) => !x)}>
            + Nhóm hàng
          </Button>
          <Button onClick={() => (setMsg(null), setOpen(null), setAdding(true))}>+ Thêm hàng</Button>
        </>
      }
    >
      {msg && <Notice tone="ok">{msg}</Notice>}
      {adding && <NewItem onCancel={() => setAdding(false)} onSaved={(it) => done(`Đã thêm ${it.productCode}.`)} />}
      <div className="inv-layout">
        <aside className="card inv-filter">
          <div>
            <h3>
              Nhóm hàng{' '}
              <button type="button" className="link-btn" onClick={() => setNewGroup((x) => !x)}>
                Tạo mới
              </button>
            </h3>
            {newGroup && <NewGroup onClose={() => setNewGroup(false)} onDone={(n) => (setNewGroup(false), setGroup(n), filters.reload(), setMsg(`Đã tạo nhóm hàng ${n}.`))} />}
            <Select aria-label="Lọc nhóm hàng" value={group} onChange={(e) => setGroup(e.target.value)}>
              <option value="">Tất cả nhóm</option>
              <option value="-">Chưa có nhóm</option>
              {(filters.data?.groups ?? []).map((g) => (
                <option key={g.name} value={g.name}>
                  {g.name} ({g.n})
                </option>
              ))}
            </Select>
          </div>
          <div>
            <h3>Tồn kho</h3>
            <Radio
              name="ton"
              value={stock}
              set={setStock}
              options={[
                ['', 'Tất cả'],
                ['in', 'Còn hàng trong kho'],
                ['out', 'Hết hàng trong kho'],
                ['below', 'Dưới định mức tồn'],
                ['above', 'Vượt định mức tồn'],
              ]}
            />
          </div>
          <div>
            <h3>Thời gian tạo</h3>
            <Input type="date" aria-label="Tạo từ ngày" value={from} onChange={(e) => setFrom(e.target.value)} />
            <Input type="date" aria-label="Tạo đến ngày" value={to} onChange={(e) => setTo(e.target.value)} style={{ marginTop: 6 }} />
          </div>
          <div>
            <h3>Nhà cung cấp</h3>
            <Select aria-label="Lọc nhà cung cấp" value={supplier} onChange={(e) => setSupplier(e.target.value)}>
              <option value="">Tất cả</option>
              {(filters.data?.suppliers ?? []).map((s) => (
                <option key={s}>{s}</option>
              ))}
            </Select>
          </div>
          <div>
            <h3>Thương hiệu</h3>
            <Select aria-label="Lọc thương hiệu" value={brand} onChange={(e) => setBrand(e.target.value)}>
              <option value="">Tất cả</option>
              {(filters.data?.brands ?? []).map((s) => (
                <option key={s}>{s}</option>
              ))}
            </Select>
          </div>
          <div>
            <h3>Vị trí</h3>
            <Input aria-label="Lọc vị trí" list="vi-tri" placeholder="Chọn vị trí" value={location} onChange={(e) => setLocation(e.target.value)} />
            <datalist id="vi-tri">
              {(filters.data?.locations ?? []).map((s) => (
                <option key={s} value={s} />
              ))}
            </datalist>
          </div>
          <div>
            <h3>Loại hàng</h3>
            <div className="radio-list">
              {(filters.data?.kinds ?? []).map((k) => (
                <label key={k}>
                  <input type="checkbox" checked={kinds.includes(k)} onChange={(e) => setKinds((ks) => (e.target.checked ? [...ks, k] : ks.filter((x) => x !== k)))} /> {ITEM_KIND_LABEL[k]}
                </label>
              ))}
            </div>
          </div>
          <div>
            <h3>Hàng quà tặng</h3>
            <div className="chips">
              {(
                [
                  ['', 'Tất cả'],
                  ['1', 'Có'],
                  ['0', 'Không'],
                ] as const
              ).map(([v, l]) => (
                <button key={v} type="button" className={`chip${gift === v ? ' on' : ''}`} onClick={() => setGift(v)}>
                  {l}
                </button>
              ))}
            </div>
          </div>
          <div>
            <h3>Trạng thái hàng</h3>
            <Radio
              name="tt"
              value={status}
              set={setStatus}
              options={[
                ['active', 'Đang kinh doanh'],
                ['inactive', 'Ngừng kinh doanh'],
                ['all', 'Tất cả'],
              ]}
            />
          </div>
          <Button kind="ghost" onClick={clear}>
            Bỏ hết lọc
          </Button>
        </aside>

        <div>
          <div className="wh-tabs" role="group" aria-label="Chọn kho">
            <button type="button" className={`wh-tab${wh === '' ? ' on' : ''}`} onClick={() => setWh('')}>
              <strong>Tất cả các kho</strong>
              <span className="small">{whNames.join(', ')}</span>
            </button>
            {w.mine.map((x) => (
              <button key={x.id} type="button" className={`wh-tab${wh === x.id ? ' on' : ''}`} onClick={() => setWh(x.id)}>
                <strong>{x.name}</strong>
                <span className="small">Chỉ hàng trong kho này</span>
              </button>
            ))}
          </div>
          <div className="row" style={{ position: 'relative' }}>
            <SearchBar label="Tìm hàng hóa" placeholder="Tìm theo mã hàng, mã vạch, tên, nhóm, thương hiệu, vị trí, nhà cung cấp, loại xe, màu, số khung, số máy, ghi chú…" value={text} onChange={setText} />
            <Button kind="ghost" onClick={() => setPickCols((x) => !x)}>
              Chọn cột
            </Button>
            {pickCols && (
              <div className="col-picker card">
                {COLS.map(([c, l]) => (
                  <label key={c}>
                    <input type="checkbox" checked={show(c)} onChange={(e) => setCols((cs) => (e.target.checked ? COLS.map(([k]) => k).filter((k) => k === c || cs.includes(k)) : cs.filter((x) => x !== c).length ? cs.filter((x) => x !== c) : cs))} /* W44 vòng 2: giữ ít nhất một cột */ /> {l}
                  </label>
                ))}
              </div>
            )}
          </div>
          <ErrorBox error={r.error ?? filters.error} onRetry={r.reload} />
          {r.loading && !r.data && <Loading />}
          {r.data && (
            <>
              <div className="inv-sum">
                <span>
                  Số mã hàng: <b>{r.data.total}</b>
                </span>
                <span>
                  Tổng tồn: <b>{fmtQty(r.data.totalQty)}</b>
                </span>
                <span>
                  Giá trị tồn (giá vốn): <b>{fmtMoney(r.data.totalValue)}</b>
                </span>
              </div>
              <div className="inv-table card">
                <table className="table">
                  <thead>
                    <tr>
                      {COLS.filter(([c]) => show(c)).map(([c, l]) => (
                        <th key={c} style={['price', 'cost', 'stock'].includes(c) ? { textAlign: 'right' } : undefined}>
                          {l}
                        </th>
                      ))}
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {r.data.rows.length === 0 && (
                      <tr>
                        <td colSpan={ncols} className="muted">
                          Không có hàng nào khớp.
                        </td>
                      </tr>
                    )}
                    {r.data.rows.map((it) => {
                      const low = it.minStock != null && Number(it.onHand) < Number(it.minStock);
                      return [
                        <tr key={it.id} className={open === it.id ? 'is-open' : ''} onClick={() => (setMsg(null), setAdding(false), setOpen(open === it.id ? null : it.id))} style={{ cursor: 'pointer' }}>
                          {show('code') && <td className="mono">{it.productCode}</td>}
                          {show('barcode') && <td className="mono small">{(it.barcodes ?? []).join(', ')}</td>}
                          {show('name') && (
                            <td>
                              {it.name}
                              {it.isGift && <span className="tag kind-do"> quà</span>}
                              {it.dmsName && it.dmsName !== it.name && <div className="small muted">{it.dmsName}</div>}
                            </td>
                          )}
                          {show('group') && <td>{it.groupName ?? ''}</td>}
                          {show('kind') && <td>{ITEM_KIND_LABEL[it.kind]}</td>}
                          {show('brand') && <td>{it.brand ?? ''}</td>}
                          {show('price') && <td style={{ textAlign: 'right' }}>{it.retailPrice ? fmtMoney(it.retailPrice) : <span className="muted">chưa có</span>}</td>}
                          {show('cost') && <td style={{ textAlign: 'right' }}>{it.cost ? fmtMoney(it.cost) : ''}</td>}
                          {show('stock') && (
                            <td style={{ textAlign: 'right' }} className={low ? 'error' : undefined}>
                              <b>{fmtQty(it.onHand)}</b>
                            </td>
                          )}
                          {show('byWh') && (
                            <td className="small">
                              {Object.entries(it.byWarehouse)
                                .map(([k, v]) => `${k}: ${fmtQty(String(v))}`)
                                .join(' · ')}
                            </td>
                          )}
                          {show('location') && <td>{it.location ?? ''}</td>}
                          {show('minmax') && <td className="small">{it.minStock || it.maxStock ? `${it.minStock ? fmtQty(it.minStock) : '–'} → ${it.maxStock ? fmtQty(it.maxStock) : '–'}` : ''}</td>}
                          {show('supplier') && <td>{it.supplier ?? ''}</td>}
                          {show('status') && <td>{it.active ? 'Đang kinh doanh' : 'Ngừng'}</td>}
                          {show('created') && <td className="small">{fmtDateTime(it.createdAt)}</td>}
                          <td className="small muted">{open === it.id ? 'Đóng' : 'Xem'}</td>
                        </tr>,
                        open === it.id && (
                          <tr key={it.id + '-d'} className="inv-detail">
                            <td colSpan={ncols} onClick={(e) => e.stopPropagation()}>
                              <ItemDetail it={it} onClose={() => setOpen(null)} onSaved={done} />
                            </td>
                          </tr>
                        ),
                      ];
                    })}
                  </tbody>
                </table>
                <div className="inv-pager">
                  <span>Hiển thị</span>
                  <Select aria-label="Số dòng" value={String(size)} onChange={(e) => (setSize(Number(e.target.value)), setPage(0))} style={{ width: 'auto' }}>
                    {[15, 20, 50, 100].map((n) => (
                      <option key={n} value={n}>
                        {n} dòng
                      </option>
                    ))}
                  </Select>
                  <span style={{ flex: 1 }} />
                  <Button kind="ghost" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
                    ‹
                  </Button>
                  <span>{r.data.total ? `${page * size + 1} - ${Math.min(r.data.total, page * size + size)} trong ${r.data.total.toLocaleString('vi-VN')} hàng hóa` : '0 hàng hóa'}</span>
                  <Button kind="ghost" disabled={(page + 1) * size >= r.data.total} onClick={() => setPage((p) => p + 1)}>
                    ›
                  </Button>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </Page>
  );
}
