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
import { MoneyInput } from '../components/Payments';
import { Button, ErrorBox, Field, Input, Loading, Notice, Page, Select, Textarea } from '../components/ui';
import { api } from '../lib/api';
import { fmtDate, fmtMoney } from '../lib/format';
import { useSession } from '../lib/session';
import { useApi } from '../lib/use-api';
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
  branchNames: string;
  note: string | null;
  items: number;
  usable: boolean;
}

export function Pricing() {
  const [tab, setTab] = useState<'price' | 'promo'>('price');
  return (
    <Page title="Thiết lập giá">
      <div className="wh-tabs" role="tablist">
        <button type="button" className={`wh-tab${tab === 'price' ? ' on' : ''}`} onClick={() => setTab('price')}>
          <strong>Bảng giá</strong>
          <span className="small">Bảng giá chung (bán lẻ) và các bảng giá bán buôn, khách quen…</span>
        </button>
        <button type="button" className={`wh-tab${tab === 'promo' ? ' on' : ''}`} onClick={() => setTab('promo')}>
          <strong>Chương trình giảm giá</strong>
          <span className="small">Chương trình VinFast áp khi bán xe</span>
        </button>
      </div>
      {tab === 'price' ? <PriceBooks /> : <Programs />}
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
  const [f, setF] = useState({ name: book?.name ?? '', validFrom: book?.validFrom ?? '', validTo: book?.validTo ?? '', branchIds: book?.branchIds ?? [], note: book?.note ?? '', active: book?.active ?? true, copy: book ? 'none' : 'general', pct: '0' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      const body = { name: f.name.trim(), validFrom: f.validFrom || null, validTo: f.validTo || null, branchIds: f.branchIds, note: f.note.trim() || null, active: f.active };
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
    <div className="card stack">
      <h2>{book ? `Sửa bảng giá: ${book.name}` : 'Thêm bảng giá'}</h2>
      <div className="form-grid">
        <Field label="Tên bảng giá">
          <Input aria-label="Tên bảng giá" placeholder="VD: Bán buôn, Khách quen, Đại lý con" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        </Field>
        <Field label="Hiệu lực từ ngày">
          <Input type="date" aria-label="Hiệu lực từ" value={f.validFrom} onChange={(e) => setF({ ...f, validFrom: e.target.value })} />
        </Field>
        <Field label="Đến ngày (trống = không hạn)">
          <Input type="date" aria-label="Hiệu lực đến" value={f.validTo} onChange={(e) => setF({ ...f, validTo: e.target.value })} />
        </Field>
      </div>
      <div>
        <span className="field-label">Áp dụng chi nhánh (không chọn = mọi chi nhánh)</span>
        <div className="chips">
          {branches.map(([id, name]) => (
            <button key={id} type="button" className={`chip${f.branchIds.includes(id) ? ' on' : ''}`} onClick={() => setF({ ...f, branchIds: f.branchIds.includes(id) ? f.branchIds.filter((x) => x !== id) : [...f.branchIds, id] })}>
              {name}
            </button>
          ))}
        </div>
      </div>
      {!book && (
        <div className="row">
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
      )}
      {book && (
        <label className="row">
          <input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> Đang áp dụng
        </label>
      )}
      <Textarea aria-label="Ghi chú bảng giá" placeholder="Ghi chú" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />
      <ErrorBox error={err} />
      <div className="row">
        <Button busy={busy} disabled={!f.name.trim()} onClick={save}>
          Lưu
        </Button>
        <Button kind="ghost" onClick={onCancel}>
          Bỏ qua
        </Button>
      </div>
    </div>
  );
}

function PriceBooks() {
  const { can } = useSession();
  const books = useApi<PriceBook[]>('/catalog/price-books');
  const [shown, setShown] = useState<string[]>(() => {
    try {
      return (JSON.parse(localStorage.getItem(BOOKS_KEY) ?? '[]') as string[]) ?? [];
    } catch {
      return [];
    }
  });
  useEffect(() => localStorage.setItem(BOOKS_KEY, JSON.stringify(shown)), [shown]);
  const [form, setForm] = useState<PriceBook | 'new' | null>(null);
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  const [kind, setKind] = useState<ItemKind | ''>('');
  const [group, setGroup] = useState('');
  const [limit, setLimit] = useState(100);
  /** Giá đã gõ: `${cột}:${itemId}`; cột = 'general' hoặc id bảng giá. */
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [branchOnly, setBranchOnly] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [bulk, setBulk] = useState(false);
  const [key, setKey] = useState(() => crypto.randomUUID());
  useEffect(() => {
    const t = setTimeout(() => setQ(text.trim()), 350);
    return () => clearTimeout(t);
  }, [text]);
  const cols = (books.data ?? []).filter((b) => shown.includes(b.id));
  const groups = useApi<{ id: string; name: string }[]>('/catalog/groups');
  const r = useApi<{ rows: ProductRow[]; total: number }>(
    '/catalog/products',
    Object.fromEntries(Object.entries({ q, kinds: kind, groupName: group, limit: String(limit), bookIds: cols.map((c) => c.id).join(',') }).filter(([, v]) => v)) as Record<string, string>,
  );
  const changed = Object.entries(edits).filter(([, v]) => v !== undefined && v !== '');
  const save = async () => {
    const rows = r.data?.rows ?? [];
    const code = (id: string) => rows.find((x) => x.id === id)!.productCode;
    setBusy(true);
    setErr(null);
    try {
      let n = 0;
      const general = changed.filter(([k, v]) => k.startsWith('general:') && v !== '0');
      if (general.length) n += (await api<{ saved: number }>('/catalog/items/prices/bulk', { body: { kind: 'retail', branchOnly, note: note.trim() || undefined, lines: general.map(([k, price]) => ({ productCode: code(k.slice(8)), price })) }, idempotencyKey: key })).saved;
      for (const b of cols) {
        const mine = changed.filter(([k]) => k.startsWith(`${b.id}:`));
        if (mine.length) n += (await api<{ saved: number }>(`/catalog/price-books/${b.id}/prices`, { body: { lines: mine.map(([k, price]) => ({ productCode: code(k.slice(b.id.length + 1)), price: price === 'x' ? '' : price })) } })).saved;
      }
      setMsg(`Đã lưu ${n} giá. Giá chung cũ vẫn giữ trong lịch sử.`);
      setEdits({});
      setKey(crypto.randomUUID());
      r.reload();
      books.reload();
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };
  const cell = (col: string, it: ProductRow, now: string | null) => {
    const k = `${col}:${it.id}`;
    const v = edits[k];
    return (
      <Input
        aria-label={`Giá ${col === 'general' ? 'chung' : (cols.find((c) => c.id === col)?.name ?? '')} ${it.productCode}`}
        inputMode="numeric"
        placeholder={now ? dots(now) : col === 'general' ? 'Gõ giá' : 'theo giá chung'}
        value={v && v !== 'x' ? dots(v) : ''}
        onChange={(e) => setEdits((x) => ({ ...x, [k]: e.target.value.replace(/\D/g, '').slice(0, 12) }))}
        style={{ minWidth: 110 }}
      />
    );
  };
  return (
    <div className="inv-layout">
      <aside className="card inv-filter">
        <div>
          <h3>Bảng giá</h3>
          <div className="radio-list">
            <label>
              <input type="checkbox" checked disabled /> Bảng giá chung (bán lẻ)
            </label>
            {(books.data ?? []).map((b) => (
              <label key={b.id} title={b.note ?? ''}>
                <input type="checkbox" checked={shown.includes(b.id)} onChange={(e) => setShown(e.target.checked ? [...shown, b.id] : shown.filter((x) => x !== b.id))} />
                <span style={{ flex: 1 }}>
                  {b.name}
                  <span className="small muted">
                    {' '}
                    · {b.items} mã{!b.usable ? ' · không dùng hôm nay' : ''}
                  </span>
                </span>
                {can('price.manage') && (
                  <button type="button" className="link-btn small" onClick={() => setForm(b)}>
                    Sửa
                  </button>
                )}
              </label>
            ))}
          </div>
          {can('price.manage') && (
            <Button kind="secondary" onClick={() => setForm('new')} style={{ marginTop: 8 }}>
              + Thêm bảng giá
            </Button>
          )}
        </div>
        <div>
          <h3>Loại hàng</h3>
          <Select aria-label="Loại hàng" value={kind} onChange={(e) => setKind(e.target.value as ItemKind | '')}>
            <option value="">Mọi loại</option>
            {KINDS.map((k) => (
              <option key={k} value={k}>
                {ITEM_KIND_LABEL[k]}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <h3>Nhóm hàng</h3>
          <Select aria-label="Nhóm hàng" value={group} onChange={(e) => setGroup(e.target.value)}>
            <option value="">Mọi nhóm</option>
            {(groups.data ?? []).map((g) => (
              <option key={g.id}>{g.name}</option>
            ))}
          </Select>
        </div>
      </aside>
      <div className="stack">
        {msg && <Notice tone="ok">{msg}</Notice>}
        {form && <BookForm book={form === 'new' ? null : form} onCancel={() => setForm(null)} onDone={(m) => (setMsg(m), setForm(null), books.reload(), r.reload())} />}
        {bulk && <BulkPrices onCancel={() => setBulk(false)} onSaved={(m) => (setMsg(m), setBulk(false), r.reload())} />}
        <div className="row">
          <div className="inv-search">
            <span aria-hidden>⌕</span>
            <input aria-label="Tìm hàng để đặt giá" placeholder="Tìm mã, tên, nhóm, loại xe, màu…" value={text} onChange={(e) => setText(e.target.value)} />
          </div>
          <Button kind="secondary" onClick={() => setBulk(true)}>
            Dán bảng giá từ Excel
          </Button>
        </div>
        <ErrorBox error={r.error ?? books.error} onRetry={r.reload} />
        {r.loading && !r.data && <Loading />}
        {r.data && (
          <div className="inv-table card">
            <table className="table">
              <thead>
                <tr>
                  <th>Mã hàng</th>
                  <th>Tên hàng</th>
                  <th>Loại</th>
                  <th className="num">Giá vốn</th>
                  <th className="num">Giá chung hiện tại</th>
                  <th>Giá chung mới</th>
                  {cols.map((c) => (
                    <th key={c.id}>{c.name}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {r.data.rows.map((it) => (
                  <tr key={it.id} className={Object.keys(edits).some((k) => k.endsWith(it.id)) ? 'is-open' : ''}>
                    <td className="mono">{it.productCode}</td>
                    <td>{it.name}</td>
                    <td>{ITEM_KIND_LABEL[it.kind]}</td>
                    <td className="num">{it.cost ? fmtMoney(it.cost) : ''}</td>
                    <td className="num">{it.retailPrice ? fmtMoney(it.retailPrice) : <span className="muted">chưa có</span>}</td>
                    <td>{cell('general', it, null)}</td>
                    {cols.map((c) => (
                      <td key={c.id}>{cell(c.id, it, (it as ProductRow & { bookPrices?: Record<string, string> }).bookPrices?.[c.id] ?? null)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {r.data && r.data.rows.length < r.data.total && (
          <Button kind="ghost" onClick={() => setLimit((l) => l + 100)}>
            Xem thêm ({r.data.total - r.data.rows.length} mã nữa)
          </Button>
        )}
        {cols.length === 0 && (books.data ?? []).length > 0 && <p className="small muted">Tích bảng giá ở cột trái để hiện thêm cột giá của bảng đó.</p>}
        <div className="card stack sale-pay" style={{ position: 'sticky', bottom: 8 }}>
          <div className="row">
            <strong>{changed.length ? `Đã gõ ${changed.length} giá mới` : 'Gõ giá vào ô trên dòng rồi bấm Lưu'}</strong>
            <Input aria-label="Ghi chú đổi giá" placeholder="Ghi chú đổi giá chung (VD: VinFast tăng giá từ 01/12)" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} style={{ flex: 1 }} />
            <label className="row">
              <input type="checkbox" checked={branchOnly} onChange={(e) => setBranchOnly(e.target.checked)} /> Giá chung chỉ chi nhánh đang chọn
            </label>
            <Button busy={busy} disabled={!changed.length} onClick={save}>
              Lưu giá đã sửa
            </Button>
          </div>
          <ErrorBox error={err} />
        </div>
      </div>
    </div>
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
  const [st, setSt] = useState<'' | 'running' | 'soon' | 'ended'>('running');
  const [f, setF] = useState<ReturnType<typeof emptyPolicy> | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const today = vnDay(new Date());
  const stateOf = (p: Policy) => (p.validFrom.slice(0, 10) > today ? 'soon' : p.validTo && p.validTo.slice(0, 10) < today ? 'ended' : 'running');
  const LABEL = { running: 'Đang chạy', soon: 'Sắp tới', ended: 'Hết hạn' } as const;
  const t = text.trim().toLowerCase();
  const rows = (r.data ?? []).filter((p) => (!st || stateOf(p) === st) && (!t || `${p.code} ${p.name} ${p.modelPrefix ?? ''} ${models.find((m) => m.prefix === p.modelPrefix)?.model ?? ''}`.toLowerCase().includes(t)));
  const save = async () => {
    if (!f) return;
    setBusy(true);
    setErr(null);
    try {
      await api('/claim-policies', { method: 'PUT', body: { ...f, modelPrefix: f.modelPrefix || undefined, validTo: f.validTo || undefined, note: f.note || undefined } });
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
      <aside className="card inv-filter">
        <div>
          <h3>Trạng thái</h3>
          <div className="radio-list">
            {(
              [
                ['running', 'Đang chạy'],
                ['soon', 'Sắp tới'],
                ['ended', 'Hết hạn'],
                ['', 'Tất cả'],
              ] as const
            ).map(([k, l]) => (
              <label key={k}>
                <input type="radio" name="ct-st" checked={st === k} onChange={() => setSt(k)} /> {l}
              </label>
            ))}
          </div>
        </div>
        <Notice>Chương trình ở đây hiện ra khi bán xe (Bán hàng → Chương trình giảm giá VinFast), tự lọc theo mẫu xe và ngày hiệu lực; số tiền vào Công nợ VinFast để làm claim.</Notice>
      </aside>
      <div className="stack">
        {msg && <Notice tone="ok">{msg}</Notice>}
        <div className="row">
          <div className="inv-search">
            <span aria-hidden>⌕</span>
            <input aria-label="Tìm chương trình" placeholder="Tìm mã, tên chương trình, mẫu xe…" value={text} onChange={(e) => setText(e.target.value)} />
          </div>
          {can('claims.manage') && (
            <Button onClick={() => (setF(emptyPolicy()), setErr(null))}>+ Thêm chương trình</Button>
          )}
        </div>
        {f && (
          <div className="card stack">
            <h2>{(r.data ?? []).some((p) => p.code === f.code) ? `Sửa chương trình ${f.code}` : 'Thêm chương trình giảm giá VinFast'}</h2>
            <div className="form-grid">
              <Field label="Mã chương trình (theo thông báo VinFast)">
                <Input aria-label="Mã chương trình" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} />
              </Field>
              <Field label="Tên chương trình">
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
              <Field label="Số tiền giảm mỗi xe">
                <MoneyInput label="Số tiền giảm mỗi xe" value={f.amount} onChange={(v) => setF({ ...f, amount: v })} />
              </Field>
              <Field label="Từ ngày">
                <Input type="date" aria-label="Từ ngày" value={f.validFrom} onChange={(e) => setF({ ...f, validFrom: e.target.value })} />
              </Field>
              <Field label="Đến ngày (trống = chưa có hạn)">
                <Input type="date" aria-label="Đến ngày" value={f.validTo} onChange={(e) => setF({ ...f, validTo: e.target.value })} />
              </Field>
            </div>
            <label className="row">
              <input type="checkbox" checked={f.needsThanks} onChange={(e) => setF({ ...f, needsThanks: e.target.checked })} /> Cần chứng từ tri ân khách trong hồ sơ claim
            </label>
            <Textarea aria-label="Ghi chú chương trình" placeholder="Ghi chú (số thông báo VinFast…)" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />
            <ErrorBox error={err} />
            <div className="row">
              <Button busy={busy} disabled={!f.code.trim() || !f.name.trim() || !f.amount} onClick={save}>
                Lưu chương trình
              </Button>
              <Button kind="ghost" onClick={() => setF(null)}>
                Bỏ qua
              </Button>
            </div>
          </div>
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
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={6} className="muted">
                      Chưa có chương trình nào{st ? ` ${LABEL[st].toLowerCase()}` : ''}. Bấm "+ Thêm chương trình".
                    </td>
                  </tr>
                )}
                {rows.map((p) => (
                  <tr key={p.id} className="clickable" onClick={() => can('claims.manage') && setF({ code: p.code, name: p.name, modelPrefix: p.modelPrefix ?? '', amount: p.amount, validFrom: p.validFrom.slice(0, 10), validTo: p.validTo ? p.validTo.slice(0, 10) : '', needsThanks: p.needsThanks, note: p.note ?? '' })}>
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
          </div>
        )}
      </div>
    </div>
  );
}
