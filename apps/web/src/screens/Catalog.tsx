/**
 * Danh mục hàng, bảng giá (W7, API T03): tìm mã, thêm mã tay (hàng ngoài, phụ kiện, công việc xưởng), sửa tên / đơn vị / thuế / ngừng bán,
 * đặt giá bán lẻ mới (thêm dòng, không sửa giá cũ; chung mọi chi nhánh hoặc riêng chi nhánh đang chọn), xem lịch sử giá.
 * Mã VinFast (xe, pin, phụ tùng) tự vào danh mục khi thả file DMS; ở đây chủ yếu đặt giá và thêm mã ngoài VinFast.
 */
import { useState } from 'react';
import { ITEM_KIND_LABEL, ITEM_KINDS, type ItemKind } from '@vin/shared';
import { Button, DataTable, Empty, ErrorBox, Field, Input, Loading, Notice, Page, Select } from '../components/ui';
import { api } from '../lib/api';
import { fmtDateTime, fmtMoney } from '../lib/format';
import { useApi } from '../lib/use-api';

export interface CatalogRow {
  id: string;
  kind: ItemKind;
  productCode: string;
  name: string;
  uom: string | null;
  vatRate: number | null;
  active: boolean;
  source?: string;
  retailPrice: string | null;
}
interface PriceRow {
  id: string;
  kind: 'retail' | 'wholesale';
  price: string;
  effectiveFrom: string;
  branchOnly: boolean;
  source: string;
  note: string | null;
}

/** Mã thêm tay: không thêm xe, pin (theo số khung / serial, lấy từ file DMS). */
export const MANUAL_KINDS = ITEM_KINDS.filter((k) => k !== 'vehicle' && k !== 'battery');
const digits = (s: string) => s.replace(/\D/g, '');

function NewItem({ onSaved, onCancel }: { onSaved: (it: CatalogRow) => void; onCancel: () => void }) {
  const [d, setD] = useState({ kind: 'external' as ItemKind, productCode: '', name: '', uom: 'Cái', vat: '10', price: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      const it = await api<CatalogRow>('/catalog/items', { method: 'POST', body: { kind: d.kind, productCode: d.productCode.trim(), name: d.name.trim(), uom: d.uom.trim() || undefined, vatRate: d.vat === '' ? undefined : Number(d.vat) } });
      if (d.price) await api(`/catalog/items/${it.id}/prices`, { method: 'POST', body: { kind: 'retail', price: d.price, branchOnly: false } });
      onSaved({ ...it, retailPrice: d.price || null });
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="card stack">
      <h2>Thêm mã</h2>
      <div className="row">
        <Field label="Loại">
          <Select aria-label="Loại mã mới" value={d.kind} onChange={(e) => setD({ ...d, kind: e.target.value as ItemKind })}>
            {MANUAL_KINDS.map((k) => (
              <option key={k} value={k}>
                {ITEM_KIND_LABEL[k]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Mã hàng" hint="Chữ không dấu, số, . _ - /">
          <Input value={d.productCode} maxLength={60} onChange={(e) => setD({ ...d, productCode: e.target.value.toUpperCase() })} />
        </Field>
      </div>
      <Field label="Tên hàng">
        <Input value={d.name} maxLength={200} onChange={(e) => setD({ ...d, name: e.target.value })} />
      </Field>
      <div className="row">
        <Field label="Đơn vị">
          <Input value={d.uom} maxLength={20} onChange={(e) => setD({ ...d, uom: e.target.value })} style={{ width: 100 }} />
        </Field>
        <Field label="Thuế VAT (%)">
          <Input inputMode="numeric" value={d.vat} onChange={(e) => setD({ ...d, vat: digits(e.target.value).slice(0, 3) })} style={{ width: 90 }} />
        </Field>
        <Field label="Giá bán lẻ (đ)">
          <Input inputMode="numeric" value={d.price} onChange={(e) => setD({ ...d, price: digits(e.target.value) })} />
        </Field>
      </div>
      <ErrorBox error={err} />
      <div className="row">
        <Button busy={busy} disabled={!d.productCode.trim() || !d.name.trim()} onClick={save}>
          Lưu mã
        </Button>
        <Button kind="ghost" onClick={onCancel}>
          Thôi
        </Button>
      </div>
    </div>
  );
}

function EditItem({ item, onSaved, onClose }: { item: CatalogRow; onSaved: (msg: string) => void; onClose: () => void }) {
  const hist = useApi<PriceRow[]>(`/catalog/items/${item.id}/prices`);
  const [d, setD] = useState({ name: item.name, uom: item.uom ?? '', vat: item.vatRate == null ? '' : String(item.vatRate), active: item.active });
  const [price, setPrice] = useState('');
  const [branchOnly, setBranchOnly] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<'info' | 'price' | null>(null);
  const [err, setErr] = useState<Error | null>(null);
  const saveInfo = async () => {
    setBusy('info');
    setErr(null);
    try {
      await api(`/catalog/items/${item.id}`, { method: 'PATCH', body: { name: d.name.trim(), uom: d.uom.trim() || undefined, vatRate: d.vat === '' ? null : Number(d.vat), active: d.active } });
      onSaved(`Đã lưu ${item.productCode}.`);
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(null);
    }
  };
  const savePrice = async () => {
    setBusy('price');
    setErr(null);
    try {
      await api(`/catalog/items/${item.id}/prices`, { method: 'POST', body: { kind: 'retail', price, branchOnly, note: note.trim() || undefined } });
      onSaved(`Đã đặt giá mới cho ${item.productCode}: ${fmtMoney(price)}.`);
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="card stack" data-testid="catalog-edit">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h2>
          {item.productCode} · {ITEM_KIND_LABEL[item.kind]}
        </h2>
        <Button kind="ghost" onClick={onClose}>
          Đóng
        </Button>
      </div>
      <Field label="Tên hàng">
        <Input value={d.name} maxLength={200} onChange={(e) => setD({ ...d, name: e.target.value })} />
      </Field>
      <div className="row">
        <Field label="Đơn vị">
          <Input value={d.uom} maxLength={20} onChange={(e) => setD({ ...d, uom: e.target.value })} style={{ width: 100 }} />
        </Field>
        <Field label="Thuế VAT (%)" hint="Trống = theo mặc định">
          <Input inputMode="numeric" value={d.vat} onChange={(e) => setD({ ...d, vat: digits(e.target.value).slice(0, 3) })} style={{ width: 90 }} />
        </Field>
        <label className="row">
          <input type="checkbox" checked={d.active} onChange={(e) => setD({ ...d, active: e.target.checked })} /> Đang bán
        </label>
      </div>
      <div className="row">
        <Button kind="secondary" busy={busy === 'info'} disabled={!d.name.trim() || !!busy} onClick={saveInfo}>
          Lưu thông tin
        </Button>
      </div>
      <h3>Giá bán lẻ</h3>
      <p className="muted">Đang bán: {item.retailPrice ? fmtMoney(item.retailPrice) : 'chưa có giá'}. Giá mới có hiệu lực ngay, giá cũ vẫn giữ trong lịch sử.</p>
      <div className="row">
        <Field label="Giá mới (đ)">
          <Input inputMode="numeric" value={price} onChange={(e) => setPrice(digits(e.target.value))} />
        </Field>
        <Field label="Ghi chú">
          <Input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
      <label className="row">
        <input type="checkbox" checked={branchOnly} onChange={(e) => setBranchOnly(e.target.checked)} /> Chỉ chi nhánh đang chọn (bỏ trống = mọi chi nhánh)
      </label>
      <div className="row">
        <Button busy={busy === 'price'} disabled={!price || !!busy} onClick={savePrice}>
          Đặt giá mới
        </Button>
      </div>
      <ErrorBox error={err ?? hist.error} />
      {hist.data && hist.data.length > 0 && (
        <DataTable
          rows={hist.data}
          rowKey={(r) => r.id}
          columns={[
            { key: 't', label: 'Từ lúc', render: (r) => fmtDateTime(r.effectiveFrom) },
            { key: 'k', label: 'Loại', render: (r) => (r.kind === 'retail' ? 'Bán lẻ' : 'Bán buôn') },
            { key: 'p', label: 'Giá', align: 'right', render: (r) => fmtMoney(r.price) },
            { key: 'b', label: 'Áp dụng', render: (r) => (r.branchOnly ? 'Chi nhánh này' : 'Mọi chi nhánh') },
            { key: 's', label: 'Nguồn', render: (r) => (r.source === 'dms' ? 'File DMS' : r.note ?? 'Gõ tay') },
          ]}
        />
      )}
    </div>
  );
}

export function Catalog() {
  const [q, setQ] = useState('');
  const [kind, setKind] = useState('');
  const [all, setAll] = useState(false);
  const [search, setSearch] = useState({ q: '', kind: '', all: false });
  const r = useApi<CatalogRow[]>('/catalog/items', { q: search.q || undefined, kind: search.kind || undefined, all: search.all ? 1 : undefined, limit: 200 });
  const [adding, setAdding] = useState(false);
  const [edit, setEdit] = useState<CatalogRow | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const done = (m: string) => {
    setMsg(m);
    setEdit(null);
    setAdding(false);
    r.reload();
  };
  return (
    <Page
      title="Danh mục hàng, bảng giá"
      actions={
        !adding && (
          <Button kind="secondary" onClick={() => (setMsg(null), setEdit(null), setAdding(true))}>
            + Thêm mã
          </Button>
        )
      }
    >
      <Notice>Mã xe, pin, phụ tùng VinFast tự vào danh mục khi thả file DMS. Thêm tay ở đây: hàng ngoài, phụ kiện ngoài, công việc xưởng.</Notice>
      {msg && <Notice tone="ok">{msg}</Notice>}
      {adding && <NewItem onCancel={() => setAdding(false)} onSaved={(it) => done(`Đã thêm ${it.productCode}.`)} />}
      {edit && <EditItem key={edit.id} item={edit} onClose={() => setEdit(null)} onSaved={done} />}
      <form
        className="card row"
        onSubmit={(e) => {
          e.preventDefault();
          setSearch({ q: q.trim(), kind, all });
        }}
      >
        <Input aria-label="Tìm mã hàng" placeholder="Mã, tên hoặc mã vạch" value={q} onChange={(e) => setQ(e.target.value)} style={{ flex: 1 }} />
        <Select aria-label="Loại hàng" value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="">Mọi loại</option>
          {ITEM_KINDS.map((k) => (
            <option key={k} value={k}>
              {ITEM_KIND_LABEL[k]}
            </option>
          ))}
        </Select>
        <label className="row">
          <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> Cả mã ngừng bán
        </label>
        <Button type="submit">Tìm</Button>
      </form>
      <ErrorBox error={r.error} onRetry={r.reload} />
      {r.loading && !r.data && <Loading />}
      {r.data && !r.data.length && <Empty>Không có mã nào khớp.</Empty>}
      {r.data && r.data.length > 0 && (
        <DataTable
          rows={r.data}
          rowKey={(it) => it.id}
          onRow={(it) => (setMsg(null), setAdding(false), setEdit(it))}
          columns={[
            { key: 'c', label: 'Mã', render: (it) => it.productCode },
            { key: 'n', label: 'Tên', render: (it) => (it.active ? it.name : `${it.name} (ngừng bán)`) },
            { key: 'k', label: 'Loại', render: (it) => ITEM_KIND_LABEL[it.kind] },
            { key: 'u', label: 'Đơn vị', render: (it) => it.uom ?? '' },
            { key: 'v', label: 'VAT', align: 'right', render: (it) => (it.vatRate == null ? '' : `${it.vatRate}%`) },
            { key: 'p', label: 'Giá bán lẻ', align: 'right', render: (it) => (it.retailPrice ? fmtMoney(it.retailPrice) : 'chưa có') },
            { key: 'e', label: '', render: (it) => <Button kind="ghost" onClick={() => (setMsg(null), setAdding(false), setEdit(it))}>Sửa</Button> },
          ]}
        />
      )}
    </Page>
  );
}
