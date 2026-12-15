/**
 * W30 — Thiết lập giá như KiotViet (anh dặn: "thêm bảng giá, tôi có thể tạo nhiều bảng giá, giá bán buôn bán lẻ…;
 * chương trình giảm giá: tôi có thể tạo ra chương trình theo VinFast").
 * Tab 1 Bảng giá: cột trái chọn bảng giá hiện trên bảng (Bảng giá chung + các bảng tự tạo), nút "+ Thêm bảng giá";
 * bảng mã hàng có giá vốn, giá chung, cột giá từng bảng gõ thẳng trên dòng; "Lưu giá đã sửa" lưu một lần.
 * Giá chung đổi = thêm dòng lịch sử (không sửa giá cũ). Bảng giá khác: mã không có giá trong bảng thì bán theo giá chung.
 * Tab 2 Chương trình giảm giá VinFast: danh sách có tìm, lọc đang chạy / sắp tới / hết hạn, nút "+ Thêm chương trình".
 * W28: bảng giá chung, dán bảng giá từ Excel.
 */
import { useEffect, useMemo, useState } from 'react';
import { ITEM_KIND_LABEL, vnDay, type ItemKind } from '@vin/shared';
import { CheckList, FilterGroup, SearchBar, TimeFilter, inTime, matchText, timeDefault, usePager, FilterPane } from '../components/ListKit';
import { AskApproval } from '../components/AskApproval';
import { MoneyInput, moneyPaste } from '../components/Payments';
import { Button, ErrorBox, Field, Input, Loading, Notice, Page, Select, Textarea } from '../components/ui';
import { api } from '../lib/api';
import { fmtDate, fmtMoney } from '../lib/format';
import { useSession } from '../lib/session';
import { useApi } from '../lib/use-api';
import { KvCol, KvGrid, KvRow, KvSection, Modal } from '../components/Modal';
import { useWarehouses } from '../lib/warehouses';
import { BulkPrices } from './Catalog';
import type { CatalogItem } from './Pos';
import type { ProductRow } from './Products';

const KINDS: ItemKind[] = ['vehicle', 'battery', 'part', 'accessory', 'external'];
const dots = (s: string) => s.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
const BOOKS_KEY = 'w30-bang-gia-hien';

export interface PriceBook {
  id: string;
  name: string;
  active: boolean;
  validFrom: string | null;
  validTo: string | null;
  branchIds: string[];
  customerGroups?: string[];
  branchNames: string;
  note: string | null;
  items: number;
  usable: boolean;
}

export function Pricing() {
  return (
    <Page title="Thiết lập giá">
      <PriceBooks />
    </Page>
  );
}

/** W31 (anh dặn): Chương trình giảm giá VinFast tách thành mục riêng trên menu. */
export function VfPrograms() {
  return (
    <Page title="Chương trình VinFast">
      <Programs />
    </Page>
  );
}

/** Form thêm / sửa bảng giá. */
function BookForm({ book, onDone, onCancel }: { book: PriceBook | null; onDone: (msg: string) => void; onCancel: () => void }) {
  const w = useWarehouses();
  const branches = useMemo(() => {
    const m = new Map<string, string>();
    for (const x of w.all) m.set(x.branchId, x.branchName);
    return [...m];
  }, [w.all]);
  const [f, setF] = useState({ name: book?.name ?? '', validFrom: book?.validFrom ?? '', validTo: book?.validTo ?? '', branchIds: book?.branchIds ?? [], groups: (book?.customerGroups ?? []).join(', '), note: book?.note ?? '', active: book?.active ?? true, copy: book ? 'none' : 'general', pct: '0' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      const body = { name: f.name.trim(), validFrom: f.validFrom || null, validTo: f.validTo || null, branchIds: f.branchIds, customerGroups: [...new Set(f.groups.split(',').map((x) => x.trim()).filter(Boolean))], note: f.note.trim() || null, active: f.active };
      if (book) {
        await api(`/catalog/price-books/${book.id}`, { method: 'PATCH', body });
        onDone(`Đã lưu bảng giá ${body.name}.`);
      } else {
        const r = await api<{ copied: number }>('/catalog/price-books', { body: { ...body, ...(f.copy === 'general' ? { copyPct: Number(f.pct) || 0 } : {}) } });
        onDone(`Đã tạo bảng giá ${body.name}${r.copied ? `, lấy sẵn giá ${r.copied} mã` : ''}.`);
      }
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title={book ? `Sửa bảng giá: ${book.name}` : 'Thêm bảng giá'}
      size="lg"
      note="Bảng giá dùng chung, chọn chi nhánh áp dụng. Giá từng mã gõ ở bảng sau khi lưu."
      onClose={onCancel}
      footer={
        <>
          <Button kind="secondary" onClick={onCancel}>
            Bỏ qua
          </Button>
          <Button busy={busy} disabled={!f.name.trim() || (!!f.validFrom && !!f.validTo && f.validTo < f.validFrom)} onClick={save}>
            Lưu
          </Button>
        </>
      }
    >
      <KvSection title="Thông tin">
        <KvGrid>
          <KvCol>
            <KvRow label="Tên bảng giá" req>
              <Input aria-label="Tên bảng giá" autoFocus maxLength={80} placeholder="VD: Bán buôn, Khách quen, Đại lý con" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
            </KvRow>
            <KvRow label="Nhóm khách tự áp dụng" hint="Khách thuộc nhóm này tự bán theo bảng giá này. Nhiều nhóm cách nhau dấu phẩy; để trống = chỉ chọn tay.">
              <Input aria-label="Nhóm khách tự áp dụng" maxLength={300} placeholder="VD: Khách quen, Đại lý con" value={f.groups} onChange={(e) => setF({ ...f, groups: e.target.value })} />
            </KvRow>
            <KvRow label="Hiệu lực từ">
              <Input type="date" aria-label="Hiệu lực từ" value={f.validFrom} onChange={(e) => setF({ ...f, validFrom: e.target.value })} />
            </KvRow>
            <KvRow label="Đến ngày" hint={f.validFrom && f.validTo && f.validTo < f.validFrom ? <span className="error">Ngày kết thúc trước ngày bắt đầu.</span> : 'Để trống = không hạn.'}>
              <Input type="date" aria-label="Hiệu lực đến" value={f.validTo} onChange={(e) => setF({ ...f, validTo: e.target.value })} />
            </KvRow>
            {book && (
              <KvRow label="Trạng thái">
                <span className="row">
                  <input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> Đang áp dụng
                </span>
              </KvRow>
            )}
          </KvCol>
          <KvCol>
            <KvRow label="Chi nhánh" hint="Không chọn = mọi chi nhánh.">
              <span className="chips">
                {branches.map(([id, name]) => (
                  <button key={id} type="button" className={`chip${f.branchIds.includes(id) ? ' on' : ''}`} onClick={() => setF({ ...f, branchIds: f.branchIds.includes(id) ? f.branchIds.filter((x) => x !== id) : [...f.branchIds, id] })}>
                    {name}
                  </button>
                ))}
              </span>
            </KvRow>
            <KvRow label="Ghi chú">
              <Textarea aria-label="Ghi chú bảng giá" placeholder="Ghi chú" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />
            </KvRow>
          </KvCol>
        </KvGrid>
      </KvSection>
      {!book && (
        <KvSection title="Giá ban đầu">
          <div className="stack">
            <label className="row">
              <input type="radio" name="copy" checked={f.copy === 'general'} onChange={() => setF({ ...f, copy: 'general' })} /> Lấy sẵn giá từ Bảng giá chung
            </label>
            {f.copy === 'general' && (
              <label className="row small">
                cộng / trừ
                <Input aria-label="Phần trăm" inputMode="numeric" value={f.pct} onChange={(e) => setF({ ...f, pct: e.target.value.replace(/[^\d-]/g, '').slice(0, 4) })} style={{ width: 70 }} />% (VD −5 = giảm 5%, làm tròn nghìn đồng)
              </label>
            )}
            <label className="row">
              <input type="radio" name="copy" checked={f.copy === 'none'} onChange={() => setF({ ...f, copy: 'none' })} /> Bảng trống, tự gõ giá
            </label>
          </div>
        </KvSection>
      )}
      <ErrorBox error={err} />
    </Modal>
  );
}

const GENERAL = 'general';
type Cmp = '' | 'lt' | 'eq' | 'gt';
type CmpWith = '' | 'cost' | 'lastCost' | typeof GENERAL;

/** Tải bảng đang xem ra file CSV (mở được bằng Excel). */
function exportCsv(rows: ProductRow[], cols: { id: string; name: string }[], priceOf: (col: string, it: ProductRow) => string | null) {
  const esc = (v: string) => (/[",\n;]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const head = ['Mã hàng', 'Tên hàng', 'Giá vốn', 'Giá nhập cuối', ...cols.map((c) => c.name)];
  const body = rows.map((it) => [it.productCode, it.name, it.cost ?? '', it.lastCost ?? '', ...cols.map((c) => priceOf(c.id, it) ?? '')]);
  const csv = '﻿' + [head, ...body].map((r) => r.map((v) => esc(String(v))).join(',')).join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = `bang-gia-${vnDay(new Date())}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/**
 * W31 — Thiết lập giá đúng như KiotViet (ảnh anh gửi): tiêu đề "n bảng giá"; ô tìm "Theo mã, tên hàng"; nút + Bảng giá, Import, Xuất file.
 * Lọc trái: Bảng giá (chọn nhiều, có "Tạo mới"), Nhóm hàng, Tồn kho, Giá bán (điều kiện + giá so sánh).
 * Bảng: Mã hàng, Tên hàng, Giá vốn, Giá nhập cuối, mỗi bảng giá đã chọn một cột; dòng tìm trên cột (Tìm mã hàng, Tìm tên hàng).
 * Gõ giá vào ô rồi rời ô (hoặc Enter) là lưu ngay, hiện "Cập nhật dữ liệu thành công".
 */
// eslint-disable-next-line complexity -- nợ kỹ thuật W51 (docs/no-ky-thuat.md)
function PriceBooks() {
  const { can } = useSession();
  const books = useApi<PriceBook[]>('/catalog/price-books');
  const [shown, setShown] = useState<string[]>(() => {
    try {
      const v = JSON.parse(localStorage.getItem(BOOKS_KEY) ?? 'null') as string[] | null;
      return v?.length ? v : [GENERAL];
    } catch {
      return [GENERAL];
    }
  });
  useEffect(() => localStorage.setItem(BOOKS_KEY, JSON.stringify(shown)), [shown]);
  const [form, setForm] = useState<PriceBook | 'new' | null>(null);
  const [text, setText] = useState('');
  const [codeF, setCodeF] = useState('');
  const [nameF, setNameF] = useState('');
  const [deb, setDeb] = useState({ q: '', code: '', name: '' });
  const [group, setGroup] = useState('');
  const [kind, setKind] = useState<ItemKind | ''>('');
  const [stock, setStock] = useState<'' | 'in' | 'out'>('');
  const [cmp, setCmp] = useState<Cmp>('');
  const [cmpWith, setCmpWith] = useState<CmpWith>('');
  const [size, setSize] = useState(15);
  const [page, setPage] = useState(0);
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState<Record<string, string>>({});
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [err, setErr] = useState<Error | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [bulk, setBulk] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setDeb({ q: text.trim(), code: codeF.trim(), name: nameF.trim() }), 350);
    return () => clearTimeout(t);
  }, [text, codeF, nameF]);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2500);
    return () => clearTimeout(t);
  }, [toast]);
  const allBooks = [{ id: GENERAL, name: 'Bảng giá chung' }, ...(books.data ?? []).map((b) => ({ id: b.id, name: b.name }))];
  const cols = allBooks.filter((b) => shown.includes(b.id));
  const bookIds = cols.filter((c) => c.id !== GENERAL).map((c) => c.id);
  const groups = useApi<{ id: string; name: string }[]>('/catalog/groups');
  const filtering = !!(cmp && cmpWith);
  const query = Object.fromEntries(
    Object.entries({
      q: deb.q,
      code: deb.code,
      name: deb.name,
      kinds: kind,
      groupName: group,
      stock,
      bookIds: bookIds.join(','),
      limit: String(filtering ? 500 : size),
      offset: String(filtering ? 0 : page * size),
    }).filter(([, v]) => v),
  ) as Record<string, string>;
  useEffect(() => setPage(0), [deb.q, deb.code, deb.name, kind, group, stock, size, cmp, cmpWith]);
  const r = useApi<{ rows: ProductRow[]; total: number }>('/catalog/products', query);
  const priceOf = (col: string, it: ProductRow): string | null => saved[`${col}:${it.id}`] ?? (col === GENERAL ? it.retailPrice : (it.bookPrices?.[col] ?? null));
  // Giá bán (bảng giá đầu tiên đang chọn) so với giá vốn / giá nhập cuối / bảng giá chung.
  const first = cols[0]?.id ?? GENERAL;
  const passCmp = (it: ProductRow) => {
    if (!filtering) return true;
    const sell = Number(priceOf(first, it) ?? NaN);
    const other = Number((cmpWith === GENERAL ? priceOf(GENERAL, it) : it[cmpWith as 'cost' | 'lastCost']) ?? NaN);
    if (Number.isNaN(sell) || Number.isNaN(other)) return false;
    return cmp === 'lt' ? sell < other : cmp === 'gt' ? sell > other : sell === other;
  };
  const all = (r.data?.rows ?? []).filter(passCmp);
  const total = filtering ? all.length : (r.data?.total ?? 0);
  const view = filtering ? all.slice(page * size, page * size + size) : all;
  const pages = Math.max(1, Math.ceil(total / size));
  const save = async (col: string, it: ProductRow) => {
    const k = `${col}:${it.id}`;
    const v = edits[k];
    if (v === undefined || v === (priceOf(col, it) ?? '')) return setEdits(({ [k]: _, ...x }) => x);
    setBusyKey(k);
    setErr(null);
    try {
      if (col === GENERAL) {
        if (!v) throw new Error('Bảng giá chung không để trống giá.');
        await api('/catalog/items/prices/bulk', { body: { kind: 'retail', lines: [{ productCode: it.productCode, price: v }] }, idempotencyKey: crypto.randomUUID() });
      } else {
        await api(`/catalog/price-books/${col}/prices`, { body: { lines: [{ productCode: it.productCode, price: v }] } });
      }
      setSaved((x) => ({ ...x, [k]: v }));
      setEdits(({ [k]: _, ...x }) => x);
      setToast('Cập nhật dữ liệu thành công');
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusyKey(null);
    }
  };
  const cell = (col: string, it: ProductRow) => {
    const k = `${col}:${it.id}`;
    const now = priceOf(col, it);
    const v = edits[k] ?? now ?? '';
    return (
      <input
        className={`pb-cell${busyKey === k ? ' busy' : ''}${col !== GENERAL && !now ? ' empty' : ''}`}
        aria-label={`Giá ${cols.find((c) => c.id === col)?.name ?? ''} ${it.productCode}`}
        inputMode="numeric"
        placeholder={col === GENERAL ? 'Gõ giá' : dots(priceOf(GENERAL, it) ?? '')}
        title={col !== GENERAL && !now ? 'Chưa có giá riêng: bán theo Bảng giá chung' : ''}
        value={v ? dots(v) : ''}
        disabled={!can('pricebook.update')}
        onChange={(e) => setEdits((x) => ({ ...x, [k]: e.target.value.replace(/\D/g, '').slice(0, 12) }))}
        onPaste={moneyPaste((v) => setEdits((x) => ({ ...x, [k]: v.slice(0, 12) })))}
        onBlur={() => void save(col, it)}
        onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
      />
    );
  };
  const addable = allBooks.filter((b) => !shown.includes(b.id));
  return (
    <>
      <div className="row list-top">
        <h2 style={{ margin: 0, minWidth: 140 }}>{allBooks.length} bảng giá</h2>
        <SearchBar label="Tìm hàng để đặt giá" placeholder="Theo mã, tên hàng" value={text} onChange={setText} />
        {can('pricebook.create') && <Button onClick={() => setForm('new')}>+ Bảng giá</Button>}
        {can('pricebook.update') && (
          <Button kind="secondary" onClick={() => setBulk(true)}>
            Import
          </Button>
        )}
        {can('pricebook.export') && (
          <Button kind="secondary" disabled={!view.length} onClick={() => exportCsv(filtering ? all : view, cols, priceOf)}>
            Xuất file
          </Button>
        )}
      </div>
      <div className="inv-layout">
        <FilterPane>
          <FilterGroup
            title="Bảng giá"
            link={
              can('pricebook.create') && (
                <button type="button" className="link-btn small" onClick={() => setForm('new')}>
                  Tạo mới
                </button>
              )
            }
          >
            <div className="pb-chips">
              {cols.map((c) => (
                <span key={c.id} className="pb-chip">
                  <button type="button" className="pb-chip-name" title="Sửa bảng giá" onClick={() => c.id !== GENERAL && can('pricebook.update') && setForm((books.data ?? []).find((b) => b.id === c.id) ?? null)}>
                    {c.name}
                  </button>
                  <button type="button" aria-label={`Bỏ ${c.name}`} onClick={() => setShown(shown.filter((x) => x !== c.id))}>
                    ×
                  </button>
                </span>
              ))}
              {addable.length > 0 && (
                <Select aria-label="Thêm bảng giá vào bảng" value="" onChange={(e) => e.target.value && setShown([...shown, e.target.value])}>
                  <option value="">Chọn bảng giá…</option>
                  {addable.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </Select>
              )}
            </div>
          </FilterGroup>
          <FilterGroup title="Nhóm hàng">
            <Select aria-label="Nhóm hàng" value={group} onChange={(e) => setGroup(e.target.value)}>
              <option value="">Chọn nhóm hàng</option>
              {(groups.data ?? []).map((g) => (
                <option key={g.id}>{g.name}</option>
              ))}
            </Select>
          </FilterGroup>
          <FilterGroup title="Loại hàng">
            <Select aria-label="Loại hàng" value={kind} onChange={(e) => setKind(e.target.value as ItemKind | '')}>
              <option value="">Tất cả</option>
              {KINDS.map((k) => (
                <option key={k} value={k}>
                  {ITEM_KIND_LABEL[k]}
                </option>
              ))}
            </Select>
          </FilterGroup>
          <FilterGroup title="Tồn kho">
            <Select aria-label="Tồn kho" value={stock} onChange={(e) => setStock(e.target.value as typeof stock)}>
              <option value="">Tất cả</option>
              <option value="in">Còn hàng trong kho</option>
              <option value="out">Hết hàng trong kho</option>
            </Select>
          </FilterGroup>
          <FilterGroup title="Giá bán">
            <div className="stack" style={{ gap: 6 }}>
              <Select aria-label="Chọn điều kiện" value={cmp} onChange={(e) => setCmp(e.target.value as Cmp)}>
                <option value="">Chọn điều kiện</option>
                <option value="lt">Nhỏ hơn</option>
                <option value="eq">Bằng</option>
                <option value="gt">Lớn hơn</option>
              </Select>
              <Select aria-label="Chọn giá so sánh" value={cmpWith} onChange={(e) => setCmpWith(e.target.value as CmpWith)}>
                <option value="">Chọn giá so sánh</option>
                <option value="cost">Giá vốn</option>
                <option value="lastCost">Giá nhập cuối</option>
                {first !== GENERAL && <option value={GENERAL}>Bảng giá chung</option>}
              </Select>
              {filtering && <span className="small muted">So giá ở "{cols[0]?.name ?? 'Bảng giá chung'}"</span>}
            </div>
          </FilterGroup>
        </FilterPane>
        <div className="stack">
          {form && <BookForm book={form === 'new' ? null : form} onCancel={() => setForm(null)} onDone={(m) => (setToast(m), setForm(null), books.reload(), r.reload())} />}
          {bulk && <BulkPrices onCancel={() => setBulk(false)} onSaved={(m) => (setToast(m), setBulk(false), setSaved({}), r.reload())} />}
          <ErrorBox error={err ?? r.error ?? books.error} onRetry={r.reload} />
          {r.loading && !r.data && <Loading />}
          {r.data && (
            <div className="inv-table card">
              <table className="table pb-table">
                <thead>
                  <tr>
                    <th>Mã hàng</th>
                    <th>Tên hàng</th>
                    <th className="num">Giá vốn</th>
                    <th className="num">Giá nhập cuối</th>
                    {cols.map((c) => (
                      <th key={c.id} className="num">
                        {c.name}
                      </th>
                    ))}
                  </tr>
                  <tr className="pb-find">
                    <th>
                      <input aria-label="Tìm mã hàng" placeholder="Tìm mã hàng" value={codeF} onChange={(e) => setCodeF(e.target.value)} />
                    </th>
                    <th>
                      <input aria-label="Tìm tên hàng" placeholder="Tìm tên hàng" value={nameF} onChange={(e) => setNameF(e.target.value)} />
                    </th>
                    <th colSpan={2 + cols.length} />
                  </tr>
                </thead>
                <tbody>
                  {view.length === 0 && (
                    <tr>
                      <td colSpan={4 + cols.length} className="muted">
                        Không có hàng nào khớp điều kiện tìm.
                      </td>
                    </tr>
                  )}
                  {view.map((it) => (
                    <tr key={it.id}>
                      <td className="mono">{it.productCode}</td>
                      <td>{it.name}</td>
                      <td className="num">{fmtMoney(it.cost ?? '0')}</td>
                      <td className="num">{fmtMoney(it.lastCost ?? '0')}</td>
                      {cols.map((c) => (
                        <td key={c.id} className="num">
                          {cell(c.id, it)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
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
                <Button kind="ghost" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
                  ‹
                </Button>
                <span>
                  {total ? `${page * size + 1} - ${Math.min(total, page * size + size)} trong ${total.toLocaleString('vi-VN')} hàng hóa` : '0 hàng hóa'}
                </span>
                <Button kind="ghost" disabled={page + 1 >= pages} onClick={() => setPage((p) => p + 1)}>
                  ›
                </Button>
              </div>
            </div>
          )}
          <p className="small muted">Ô giá bảng riêng để trống thì bán theo Bảng giá chung. Đổi giá chung vẫn giữ giá cũ trong lịch sử.</p>
        </div>
      </div>
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </>
  );
}

interface Policy {
  id: string;
  code: string;
  name: string;
  modelPrefix: string | null;
  amount: string;
  validFrom: string;
  validTo: string | null;
  needsThanks: boolean;
  note?: string | null;
}
const emptyPolicy = () => ({ code: '', name: '', modelPrefix: '', amount: '', validFrom: vnDay(new Date()), validTo: '', needsThanks: true, note: '' });

/** Đầu mã chung dài nhất của các mã xe một dòng (Feliz, Evo…): chương trình VinFast áp theo đầu mã. */
const commonPrefix = (codes: string[]) => codes.reduce((p, c) => {
  let i = 0;
  while (i < p.length && i < c.length && p[i] === c[i]) i++;
  return p.slice(0, i);
});

function Programs() {
  const { can } = useSession();
  const r = useApi<Policy[]>('/claim-policies');
  const cars = useApi<CatalogItem[]>('/catalog/items', { kind: 'vehicle', limit: '200' });
  const models = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const c of cars.data ?? []) {
      const k = c.model || c.name.split('_')[0] || c.productCode;
      m.set(k, [...(m.get(k) ?? []), c.productCode]);
    }
    // Hai mẫu cùng đầu mã thì gộp một dòng (một đầu mã áp cho cả hai).
    const byPrefix = new Map<string, { model: string; prefix: string; n: number }>();
    for (const [model, codes] of m) {
      const prefix = commonPrefix(codes);
      if (prefix.length < 3) continue;
      const had = byPrefix.get(prefix);
      byPrefix.set(prefix, had ? { ...had, model: `${had.model} / ${model}`, n: had.n + codes.length } : { model, prefix, n: codes.length });
    }
    return [...byPrefix.values()];
  }, [cars.data]);
  const [text, setText] = useState('');
  const [sts, setSts] = useState<('running' | 'soon' | 'ended')[]>(['running', 'soon']);
  const [mdl, setMdl] = useState<string[]>([]);
  const [time, setTime] = useState(timeDefault('all'));
  const [f, setF] = useState<ReturnType<typeof emptyPolicy> | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const today = vnDay(new Date());
  const stateOf = (p: Policy) => (p.validFrom.slice(0, 10) > today ? 'soon' : p.validTo && p.validTo.slice(0, 10) < today ? 'ended' : 'running');
  const LABEL = { running: 'Đang chạy', soon: 'Sắp tới', ended: 'Hết hạn' } as const;
  const rows = (r.data ?? []).filter(
    (p) =>
      (!sts.length || sts.includes(stateOf(p))) &&
      (!mdl.length || mdl.includes(p.modelPrefix ?? '')) &&
      inTime(p.validFrom, time) &&
      matchText(text, [p.code, p.name, p.modelPrefix, p.note, models.find((m) => m.prefix === p.modelPrefix)?.model]),
  );
  const { view, pager } = usePager(rows, 'chương trình', JSON.stringify([text, sts, mdl, time]));
  const totalAmount = rows.reduce((a, p) => a + BigInt(p.amount || '0'), 0n);
  // W43: thêm / đổi tiền, mẫu xe, ngày → chủ đại lý duyệt (máy chủ trả 403 kèm phiếu xin duyệt).
  const save = async (approvalId?: string) => {
    if (!f) return;
    setBusy(true);
    setErr(null);
    try {
      await api('/claim-policies', { method: 'PUT', noConfirm: !!approvalId, body: { ...f, modelPrefix: f.modelPrefix || undefined, validTo: f.validTo || undefined, note: f.note || undefined, approvalId } });
      setMsg(`Đã lưu chương trình ${f.code}.`);
      setF(null);
      r.reload();
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };
  const modelName = (prefix: string | null) => (prefix ? (models.find((m) => m.prefix === prefix)?.model ?? `Mã xe bắt đầu ${prefix}`) : 'Mọi mẫu xe');
  return (
    <div className="inv-layout">
      <FilterPane>
        <FilterGroup title="Trạng thái">
          <CheckList options={Object.entries(LABEL) as ['running' | 'soon' | 'ended', string][]} value={sts} onChange={setSts} />
        </FilterGroup>
        <FilterGroup title="Mẫu xe">
          <CheckList options={[['', 'Mọi mẫu xe'] as const, ...models.map((m) => [m.prefix, m.model] as const)]} value={mdl} onChange={setMdl} />
        </FilterGroup>
        <FilterGroup title="Ngày bắt đầu">
          <TimeFilter value={time} onChange={setTime} />
        </FilterGroup>
        <Button kind="ghost" onClick={() => (setSts([]), setMdl([]), setText(''), setTime(timeDefault('all')))}>
          Bỏ hết lọc
        </Button>
      </FilterPane>
      <div className="stack">
        {msg && <Notice tone="ok">{msg}</Notice>}
        <div className="row list-top">
          <SearchBar label="Tìm chương trình" placeholder="Theo mã, tên chương trình, mẫu xe, số thông báo…" value={text} onChange={setText} />
          {can('claim.policy') && <Button onClick={() => (setF(emptyPolicy()), setErr(null))}>+ Chương trình VinFast</Button>}
        </div>
        <p className="small muted" style={{ margin: 0 }}>
          Chương trình hiện ra khi bán xe (ô Chương trình giảm giá VinFast), tự lọc theo mẫu xe và ngày hiệu lực; số tiền vào Công nợ VinFast để làm claim.
        </p>
        {f && (
          <Modal
            title={(r.data ?? []).some((p) => p.code === f.code) ? `Sửa chương trình ${f.code}` : 'Thêm chương trình giảm giá VinFast'}
            size="lg"
            note="Chương trình hiện ra khi bán xe đúng mẫu xe và ngày hiệu lực; số tiền vào Công nợ VinFast để làm claim."
            onClose={() => setF(null)}
            footer={
              <>
                <Button kind="secondary" onClick={() => setF(null)}>
                  Bỏ qua
                </Button>
                <Button busy={busy} disabled={!f.code.trim() || !f.name.trim() || !f.amount || (!!f.validTo && f.validTo < f.validFrom)} onClick={() => void save()}>
                  Lưu chương trình
                </Button>
              </>
            }
          >
            <div className="form-grid">
              <Field label="Mã chương trình *" hint="Theo thông báo VinFast.">
                <Input aria-label="Mã chương trình" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} />
              </Field>
              <Field label="Tên chương trình *">
                <Input aria-label="Tên chương trình" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
              </Field>
              <Field label="Áp cho mẫu xe">
                <Select aria-label="Áp cho mẫu xe" value={models.some((m) => m.prefix === f.modelPrefix) || !f.modelPrefix ? f.modelPrefix : '__other'} onChange={(e) => setF({ ...f, modelPrefix: e.target.value === '__other' ? f.modelPrefix || ' ' : e.target.value })}>
                  <option value="">Mọi mẫu xe</option>
                  {models.map((m) => (
                    <option key={m.prefix} value={m.prefix}>
                      {m.model} ({m.n} phiên bản)
                    </option>
                  ))}
                  <option value="__other">Gõ đầu mã xe khác…</option>
                </Select>
              </Field>
              {!!f.modelPrefix && !models.some((m) => m.prefix === f.modelPrefix) && (
                <Field label="Đầu mã xe">
                  <Input aria-label="Đầu mã xe" value={f.modelPrefix.trim()} onChange={(e) => setF({ ...f, modelPrefix: e.target.value.toUpperCase() })} />
                </Field>
              )}
              <Field label="Giảm mỗi xe *">
                <MoneyInput label="Số tiền giảm mỗi xe" value={f.amount} onChange={(v) => setF({ ...f, amount: v })} />
              </Field>
              <Field label="Từ ngày *">
                <Input type="date" aria-label="Từ ngày" value={f.validFrom} onChange={(e) => setF({ ...f, validFrom: e.target.value })} />
              </Field>
              <Field label="Đến ngày" hint={f.validTo && f.validTo < f.validFrom ? 'Ngày kết thúc trước ngày bắt đầu.' : 'Trống = chưa có hạn.'}>
                <Input type="date" aria-label="Đến ngày" value={f.validTo} onChange={(e) => setF({ ...f, validTo: e.target.value })} />
              </Field>
            </div>
            <label className="row">
              <input type="checkbox" checked={f.needsThanks} onChange={(e) => setF({ ...f, needsThanks: e.target.checked })} /> Cần chứng từ tri ân khách trong hồ sơ claim
            </label>
            <Field label="Ghi chú">
              <Textarea aria-label="Ghi chú chương trình" placeholder="Số thông báo VinFast, điều kiện…" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />
            </Field>
            <ErrorBox error={err} />
            <AskApproval error={err} onApproved={(id) => void save(id)} />
          </Modal>
        )}
        <ErrorBox error={r.error} onRetry={r.reload} />
        {r.data && (
          <div className="inv-table card">
            <table className="table">
              <thead>
                <tr>
                  <th>Mã</th>
                  <th>Tên chương trình</th>
                  <th>Mẫu xe</th>
                  <th className="num">Giảm mỗi xe</th>
                  <th>Hiệu lực</th>
                  <th>Trạng thái</th>
                </tr>
              </thead>
              <tbody>
                <tr className="inv-total">
                  <td>{rows.length} chương trình</td>
                  <td colSpan={2} />
                  <td className="num">{fmtMoney(totalAmount.toString())}</td>
                  <td colSpan={2} />
                </tr>
                {view.length === 0 && (
                  <tr>
                    <td colSpan={6} className="muted">
                      Không có chương trình nào khớp. Bấm "+ Chương trình VinFast" để thêm.
                    </td>
                  </tr>
                )}
                {view.map((p) => (
                  <tr key={p.id} className="clickable" onClick={() => can('claim.policy') && setF({ code: p.code, name: p.name, modelPrefix: p.modelPrefix ?? '', amount: p.amount, validFrom: p.validFrom.slice(0, 10), validTo: p.validTo ? p.validTo.slice(0, 10) : '', needsThanks: p.needsThanks, note: p.note ?? '' })}>
                    <td className="mono">{p.code}</td>
                    <td>{p.name}</td>
                    <td>{modelName(p.modelPrefix)}</td>
                    <td className="num">{fmtMoney(p.amount)}</td>
                    <td>
                      {fmtDate(p.validFrom)} – {p.validTo ? fmtDate(p.validTo) : '…'}
                    </td>
                    <td>
                      <span className={`tag ${stateOf(p) === 'running' ? 'tag-ok' : stateOf(p) === 'soon' ? 'tag-warn' : 'tag-muted'}`}>{LABEL[stateOf(p)]}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {pager}
          </div>
        )}
      </div>
    </div>
  );
}
