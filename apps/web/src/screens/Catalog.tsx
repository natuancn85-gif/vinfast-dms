/**
 * Danh mục hàng, bảng giá (W7, API T03): tìm mã, thêm mã tay (hàng ngoài, phụ kiện, công việc xưởng), sửa tên / đơn vị / thuế / ngừng bán,
 * đặt giá bán lẻ mới (thêm dòng, không sửa giá cũ; chung mọi chi nhánh hoặc riêng chi nhánh đang chọn), xem lịch sử giá.
 * Mã VinFast (xe, pin, phụ tùng) tự vào danh mục khi thả file DMS; ở đây chủ yếu đặt giá và thêm mã ngoài VinFast.
 */
import { useState } from 'react';
import { ITEM_KIND_LABEL, ITEM_KINDS, parseVnMoney, type ItemKind } from '@vin/shared';
import { PasteTable, type PasteResult } from '../components/PasteTable';
import { Button, DataTable, Empty, ErrorBox, Field, Input, Loading, Notice, Page, Select } from '../components/ui';
import { api, ApiError } from '../lib/api';
import { fmtDateTime, fmtMoney } from '../lib/format';
import { useApi } from '../lib/use-api';
import { useSession } from '../lib/session';
import { KvRow, Modal } from '../components/Modal';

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
  /** W24 */
  model?: string | null;
  color?: string | null;
  isGift?: boolean;
  /** W28 */
  barcodes?: string[];
  groupName?: string | null;
  brand?: string | null;
  location?: string | null;
  /** W35 */
  homeWarehouse?: string | null;
  supplier?: string | null;
  minStock?: string | null;
  maxStock?: string | null;
  note?: string | null;
}

/** Dòng danh sách Hàng hóa (W51 vòng 7: chuyển từ Products.tsx để ItemDetail không vòng import). */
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

/** W28: thông tin thêm như KiotViet: nhóm hàng, thương hiệu, vị trí, nhà cung cấp, định mức tồn, mã vạch, ghi chú. */
export interface Extra {
  groupName: string;
  brand: string;
  location: string;
  homeWarehouse: string;
  supplier: string;
  minStock: string;
  maxStock: string;
  barcodes: string;
  note: string;
}
export const extraOf = (it?: CatalogRow): Extra => ({
  groupName: it?.groupName ?? '',
  brand: it?.brand ?? '',
  location: it?.location ?? '',
  homeWarehouse: it?.homeWarehouse ?? '',
  supplier: it?.supplier ?? '',
  minStock: it?.minStock ? String(Number(it.minStock)) : '',
  maxStock: it?.maxStock ? String(Number(it.maxStock)) : '',
  barcodes: (it?.barcodes ?? []).join(', '),
  note: it?.note ?? '',
});
const extraBody = (e: Extra, patch: boolean) => {
  const t = (s: string) => s.trim() || (patch ? '' : undefined);
  const n = (s: string) => (s.trim() ? s.trim() : patch ? null : undefined);
  return {
    groupName: t(e.groupName),
    brand: t(e.brand),
    location: t(e.location),
    homeWarehouse: t(e.homeWarehouse),
    supplier: t(e.supplier),
    minStock: n(e.minStock),
    maxStock: n(e.maxStock),
    note: t(e.note),
    barcodes: e.barcodes.split(/[,;\s]+/).map((x) => x.trim()).filter(Boolean),
  };
};
function ExtraFields({ v, set }: { v: Extra; set: (v: Extra) => void }) {
  const groups = useApi<{ id: string; name: string }[]>('/catalog/groups');
  return (
    <>
      <div className="row">
        <Field label="Nhóm hàng">
          <Input aria-label="Nhóm hàng" list="nhom-hang" value={v.groupName} maxLength={80} onChange={(e) => set({ ...v, groupName: e.target.value })} placeholder="Chọn hoặc gõ nhóm mới" />
        </Field>
        <datalist id="nhom-hang">
          {(groups.data ?? []).map((g) => (
            <option key={g.id} value={g.name} />
          ))}
        </datalist>
        <Field label="Thương hiệu">
          <Input aria-label="Thương hiệu" value={v.brand} maxLength={80} onChange={(e) => set({ ...v, brand: e.target.value })} />
        </Field>
        <Field label="Kho">
          <WarehousePick value={v.homeWarehouse} onChange={(n) => set({ ...v, homeWarehouse: n })} />
        </Field>
        <Field label="Vị trí (kệ)">
          <LocationPick value={v.location} onChange={(x) => set({ ...v, location: x })} />
        </Field>
      </div>
      <div className="row">
        <Field label="Nhà cung cấp">
          <Input aria-label="Nhà cung cấp" value={v.supplier} maxLength={120} onChange={(e) => set({ ...v, supplier: e.target.value })} />
        </Field>
        <Field label="Định mức tồn ít nhất">
          <Input aria-label="Định mức tồn ít nhất" inputMode="numeric" value={v.minStock} onChange={(e) => set({ ...v, minStock: digits(e.target.value) })} style={{ width: 110 }} />
        </Field>
        <Field label="Định mức tồn nhiều nhất">
          <Input aria-label="Định mức tồn nhiều nhất" inputMode="numeric" value={v.maxStock} onChange={(e) => set({ ...v, maxStock: digits(e.target.value) })} style={{ width: 110 }} />
        </Field>
      </div>
      <div className="row">
        <Field label="Mã vạch" hint="Nhiều mã cách nhau dấu phẩy">
          <Input aria-label="Mã vạch" value={v.barcodes} maxLength={300} onChange={(e) => set({ ...v, barcodes: e.target.value })} />
        </Field>
        <Field label="Ghi chú">
          <Input aria-label="Ghi chú hàng" value={v.note} maxLength={500} onChange={(e) => set({ ...v, note: e.target.value })} />
        </Field>
      </div>
    </>
  );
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

interface WhType {
  kind: string;
  name: string;
  branches: number;
}
const WH_PURPOSE: [string, string][] = [
  ['main', 'Để phụ tùng, phụ kiện, hàng ngoài'],
  ['gift', 'Để quà tặng'],
  ['showroom', 'Để xe'],
  ['consignment', 'Hàng ký gửi'],
  ['scrap', 'Hàng xác, hỏng'],
];

/**
 * W35 (anh dặn): ô chọn Kho (Kho phụ tùng, Kho quà tặng, Kho xe…). Danh sách kho giống nhau ở mọi chi nhánh;
 * chủ thêm kho ở đây thì mọi chi nhánh cùng có kho đó. Tồn, thẻ kho vẫn riêng từng kho của từng chi nhánh.
 */
export function WarehousePick({ value, onChange }: { value: string; onChange: (name: string, kind: string | null) => void }) {
  const { can } = useSession();
  const types = useApi<WhType[]>('/inventory/warehouse-types');
  const [adding, setAdding] = useState(false);
  const [nw, setNw] = useState({ name: '', kind: 'main' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const list = (types.data ?? []).filter((t) => t.kind !== 'in_transit');
  const add = async () => {
    setBusy(true);
    setErr(null);
    try {
      await api('/inventory/warehouses', { method: 'POST', body: { name: nw.name.trim(), kind: nw.kind } });
      types.reload();
      onChange(nw.name.trim(), nw.kind);
      setAdding(false);
      setNw({ name: '', kind: 'main' });
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };
  if (adding)
    return (
      <span className="wh-add">
        <span className="kv-inline">
          <Input aria-label="Tên kho mới" autoFocus placeholder="VD: Kho phụ kiện" value={nw.name} maxLength={60} onChange={(e) => setNw({ ...nw, name: e.target.value })} />
          <Select aria-label="Kho dùng để" value={nw.kind} onChange={(e) => setNw({ ...nw, kind: e.target.value })}>
            {WH_PURPOSE.map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </Select>
        </span>
        <span className="small muted">Kho mới được tạo ở mọi chi nhánh cùng lúc. Tồn từng chi nhánh tính riêng.</span>
        <ErrorBox error={err} />
        <span className="kv-inline">
          <Button busy={busy} disabled={nw.name.trim().length < 2} onClick={add}>
            Tạo kho
          </Button>
          <Button kind="ghost" onClick={() => setAdding(false)}>
            Thôi
          </Button>
        </span>
      </span>
    );
  return (
    <span className="kv-inline">
      <Select
        aria-label="Kho"
        value={value}
        onChange={(e) => {
          if (e.target.value === '+') return setAdding(true);
          onChange(e.target.value, list.find((t) => t.name === e.target.value)?.kind ?? null);
        }}
      >
        <option value="">Theo loại hàng (Kho phụ tùng)</option>
        {list.map((t) => (
          <option key={t.name} value={t.name}>
            {t.name}
          </option>
        ))}
        {can('branch.update') && <option value="+">+ Thêm kho mới (mọi chi nhánh)…</option>}
      </Select>
    </span>
  );
}

/** W35 (anh dặn): ô chọn vị trí kho (kệ) từ các vị trí đã có, hoặc gõ vị trí mới. */
export function LocationPick({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const f = useApi<{ locations: string[] }>('/catalog/product-filters');
  const list = f.data?.locations ?? [];
  const [typing, setTyping] = useState(false);
  if (typing || (value && !list.includes(value) && f.data))
    return (
      <div className="kv-inline">
        <Input aria-label="Vị trí mới" autoFocus value={value} maxLength={80} placeholder="VD: Kệ A1, Tủ kính 2" onChange={(e) => onChange(e.target.value)} />
        <button type="button" className="link-btn" onClick={() => (setTyping(false), onChange(''))}>
          Chọn có sẵn
        </button>
      </div>
    );
  return (
    <Select aria-label="Vị trí" value={value} onChange={(e) => (e.target.value === '+' ? (setTyping(true), onChange('')) : onChange(e.target.value))}>
      <option value="">Chưa xếp vị trí</option>
      {list.map((l) => (
        <option key={l} value={l}>
          {l}
        </option>
      ))}
      <option value="+">+ Thêm vị trí mới…</option>
    </Select>
  );
}

/** W37: `kinds` giới hạn loại hàng được thêm (VD: nhập xe thì chỉ Xe máy điện); mặc định hàng thêm tay. */
export function NewItem({ onSaved, onCancel, kinds = MANUAL_KINDS }: { onSaved: (it: CatalogRow) => void; onCancel: () => void; kinds?: readonly ItemKind[] }) {
  const [d, setD] = useState({ kind: kinds[0] ?? ('external' as ItemKind), productCode: '', name: '', uom: 'Cái', vat: '10', price: '', model: '', color: '' });
  const [ex, setEx] = useState<Extra>(extraOf());
  const groups = useApi<{ id: string; name: string }[]>('/catalog/groups');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      const it = await api<CatalogRow>('/catalog/items', { method: 'POST', body: { kind: d.kind, productCode: d.productCode.trim(), name: d.name.trim(), uom: d.uom.trim() || undefined, vatRate: d.vat === '' ? undefined : Number(d.vat), ...(d.kind === 'vehicle' ? { model: d.model.trim() || undefined, color: d.color.trim() || undefined } : {}), ...extraBody(ex, false) } });
      // Giá bán lẻ mới: chung mọi chi nhánh.
      if (d.price) await api(`/catalog/items/${it.id}/prices`, { method: 'POST', body: { kind: 'retail', price: d.price, branchOnly: false } });
      onSaved({ ...it, retailPrice: d.price || null });
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title="Thêm hàng hóa"
      note="Hàng tạo một lần, dùng chung mọi chi nhánh, mọi thông tin giống nhau. Chỉ tồn kho là riêng từng chi nhánh, đổi khi nhập, xuất, chuyển hàng."
      onClose={onCancel}
      footer={
        <>
          <Button kind="ghost" onClick={onCancel}>
            Bỏ qua
          </Button>
          <Button busy={busy} disabled={!d.productCode.trim() || !d.name.trim()} onClick={save}>
            Lưu
          </Button>
        </>
      }
    >
        <div className="kv-grid">
          <div className="kv-col">
            <KvRow label="Loại">
              <Select aria-label="Loại mã mới" value={d.kind} onChange={(e) => setD({ ...d, kind: e.target.value as ItemKind })}>
                {kinds.map((k) => (
                  <option key={k} value={k}>
                    {ITEM_KIND_LABEL[k]}
                  </option>
                ))}
              </Select>
            </KvRow>
            <KvRow req label="Mã hàng" hint="Chữ không dấu, số, . _ - /">
              <Input aria-label="Mã hàng" value={d.productCode} maxLength={60} onChange={(e) => setD({ ...d, productCode: e.target.value.toUpperCase() })} />
            </KvRow>
            <KvRow req label="Tên hàng">
              <Input aria-label="Tên hàng" value={d.name} maxLength={200} onChange={(e) => setD({ ...d, name: e.target.value })} />
            </KvRow>
            {d.kind === 'vehicle' && (
              <KvRow label="Dòng xe, màu">
                <span className="kv-inline">
                  <Input aria-label="Dòng xe" placeholder="Evo, Feliz…" value={d.model} maxLength={60} onChange={(e) => setD({ ...d, model: e.target.value })} />
                  <Input aria-label="Màu" placeholder="Màu" value={d.color} maxLength={60} onChange={(e) => setD({ ...d, color: e.target.value })} />
                </span>
              </KvRow>
            )}
            <KvRow label="Nhóm hàng">
              <Input aria-label="Nhóm hàng" list="nhom-hang-moi" value={ex.groupName} maxLength={80} onChange={(e) => setEx({ ...ex, groupName: e.target.value })} placeholder="Chọn hoặc gõ nhóm mới" />
              <datalist id="nhom-hang-moi">
                {(groups.data ?? []).map((g) => (
                  <option key={g.id} value={g.name} />
                ))}
              </datalist>
            </KvRow>
            <KvRow label="Thương hiệu">
              <Input aria-label="Thương hiệu" value={ex.brand} maxLength={80} onChange={(e) => setEx({ ...ex, brand: e.target.value })} />
            </KvRow>
            <KvRow label="Kho">
              <WarehousePick value={ex.homeWarehouse} onChange={(n) => setEx({ ...ex, homeWarehouse: n })} />
            </KvRow>
            <KvRow label="Vị trí (kệ)">
              <LocationPick value={ex.location} onChange={(v) => setEx({ ...ex, location: v })} />
            </KvRow>
          </div>
          <div className="kv-col">
            <KvRow label="Giá bán lẻ (đ)">
              <Input aria-label="Giá bán lẻ" inputMode="numeric" value={d.price ? Number(d.price).toLocaleString('vi-VN') : ''} onChange={(e) => setD({ ...d, price: digits(e.target.value) })} />
            </KvRow>
            <KvRow label="Đơn vị tính">
              <Input aria-label="Đơn vị" value={d.uom} maxLength={20} onChange={(e) => setD({ ...d, uom: e.target.value })} />
            </KvRow>
            <KvRow label="Thuế VAT (%)">
              <Input aria-label="Thuế VAT" inputMode="numeric" value={d.vat} onChange={(e) => setD({ ...d, vat: digits(e.target.value).slice(0, 3) })} />
            </KvRow>
            <KvRow label="Nhà cung cấp">
              <Input aria-label="Nhà cung cấp" value={ex.supplier} maxLength={120} onChange={(e) => setEx({ ...ex, supplier: e.target.value })} />
            </KvRow>
            <KvRow label="Định mức tồn">
              <span className="kv-inline">
                <Input aria-label="Định mức tồn ít nhất" inputMode="numeric" placeholder="Ít nhất" value={ex.minStock} onChange={(e) => setEx({ ...ex, minStock: digits(e.target.value) })} />
                <span className="muted">đến</span>
                <Input aria-label="Định mức tồn nhiều nhất" inputMode="numeric" placeholder="Nhiều nhất" value={ex.maxStock} onChange={(e) => setEx({ ...ex, maxStock: digits(e.target.value) })} />
              </span>
            </KvRow>
            <KvRow label="Mã vạch" hint="Nhiều mã cách nhau dấu phẩy">
              <Input aria-label="Mã vạch" value={ex.barcodes} maxLength={300} onChange={(e) => setEx({ ...ex, barcodes: e.target.value })} />
            </KvRow>
          </div>
        </div>
        <KvRow label="Ghi chú">
          <Input aria-label="Ghi chú hàng" value={ex.note} maxLength={500} onChange={(e) => setEx({ ...ex, note: e.target.value })} />
        </KvRow>
        <ErrorBox error={err} />
    </Modal>
  );
}

export function EditItem({ item, onSaved, onClose }: { item: CatalogRow; onSaved: (msg: string) => void; onClose: () => void }) {
  const hist = useApi<PriceRow[]>(`/catalog/items/${item.id}/prices`);
  const [d, setD] = useState({ name: item.name, uom: item.uom ?? '', vat: item.vatRate == null ? '' : String(item.vatRate), active: item.active, model: item.model ?? '', color: item.color ?? '', isGift: !!item.isGift });
  const [ex, setEx] = useState<Extra>(extraOf(item));
  const vehicle = item.kind === 'vehicle';
  const stockable = ['part', 'accessory', 'external'].includes(item.kind);
  const [price, setPrice] = useState('');
  const [branchOnly, setBranchOnly] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<'info' | 'price' | null>(null);
  const [err, setErr] = useState<Error | null>(null);
  const saveInfo = async () => {
    setBusy('info');
    setErr(null);
    try {
      await api(`/catalog/items/${item.id}`, { method: 'PATCH', body: { name: d.name.trim(), uom: d.uom.trim() || undefined, vatRate: d.vat === '' ? null : Number(d.vat), active: d.active, ...(vehicle ? { model: d.model.trim() || undefined, color: d.color.trim() || undefined } : {}), ...(stockable && ex.homeWarehouse === (item.homeWarehouse ?? '') ? { isGift: d.isGift } : {}), ...extraBody(ex, true) } });
      // W23: đã gõ giá mới mà chưa bấm đặt giá: lưu luôn giá (không đóng khung làm mất giá vừa gõ).
      if (price && price !== '0') {
        await api(`/catalog/items/${item.id}/prices`, { method: 'POST', body: { kind: 'retail', price, branchOnly, note: note.trim() || undefined } });
        onSaved(`Đã lưu ${item.productCode} và đặt giá mới ${fmtMoney(price)}.`);
        return;
      }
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
        {/* W24: hàng làm quà tặng kèm xe (vẫn nhập kho, kiểm kê như thường). */}
        {stockable && (
          <label className="row">
            <input type="checkbox" checked={d.isGift} onChange={(e) => setD({ ...d, isGift: e.target.checked })} /> Quà tặng
          </label>
        )}
      </div>
      {stockable && <UnitsEditor itemId={item.id} code={item.productCode} uom={d.uom} />}
      {/* W24: dòng xe và màu để chọn xe 2 bước khi bán, tránh nhầm. */}
      {vehicle && (
        <div className="row">
          <Field label="Dòng xe" hint="Evo, Evo Lite, Feliz…">
            <Input aria-label="Dòng xe" value={d.model} maxLength={60} onChange={(e) => setD({ ...d, model: e.target.value })} />
          </Field>
          <Field label="Màu">
            <Input aria-label="Màu" value={d.color} maxLength={60} onChange={(e) => setD({ ...d, color: e.target.value })} />
          </Field>
        </div>
      )}
      {item.kind !== 'labor' && <ExtraFields v={ex} set={setEx} />}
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

type PriceKey = 'code' | 'price';
/** Bằng giới hạn của máy chủ (`bulkPriceDto`). */
export const BULK_MAX = 2000;

/** Đọc bảng dán: mỗi dòng mã + giá. Dòng giá đọc không được thì báo, không gửi. */
export function bulkLines(p: PasteResult<PriceKey> | null) {
  const lines: { productCode: string; price: string }[] = [];
  const bad: string[] = [];
  for (const r of p?.rows ?? []) {
    const code = r.cells.code?.trim();
    if (!code) continue;
    const price = parseVnMoney(r.cells.price);
    if (!price || price === '0') bad.push(`dòng ${r.rowNo} (${code})`);
    else lines.push({ productCode: code, price });
  }
  return { lines, bad };
}

/** Dán bảng giá nhiều mã một lần (W11): chép từ Excel 2 cột Mã hàng, Giá. Lỗi một dòng thì không lưu dòng nào. */
export function BulkPrices({ onSaved, onCancel }: { onSaved: (msg: string) => void; onCancel: () => void }) {
  const [paste, setPaste] = useState<PasteResult<PriceKey> | null>(null);
  const [branchOnly, setBranchOnly] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const { lines, bad } = bulkLines(paste);
  // Một bảng dán = một khóa chống gửi trùng: bấm hai lần / mạng chập chờn gửi lại vẫn chỉ lưu một lần. Dán bảng khác thì khóa mới.
  const [key, setKey] = useState(() => crypto.randomUUID());
  const tooMany = lines.length > BULK_MAX;
  const go = async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = await api<{ saved: number }>('/catalog/items/prices/bulk', { body: { kind: 'retail', branchOnly, note: note.trim() || undefined, lines }, idempotencyKey: key });
      onSaved(`Đã đặt giá mới cho ${r.saved} mã.`);
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };
  const rowErrs = err instanceof ApiError ? err.rowErrors : undefined;
  return (
    <div className="card stack" data-testid="catalog-bulk">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h2>Dán bảng giá bán lẻ</h2>
        <Button kind="ghost" onClick={onCancel}>
          Đóng
        </Button>
      </div>
      <PasteTable<PriceKey>
        want={{ code: ['Mã hàng', 'Mã', 'Mã phụ tùng'], price: ['Giá', 'Giá bán', 'Giá bán lẻ', 'Đơn giá'] }}
        required={['code', 'price']}
        onParsed={(r) => (setPaste(r), setKey(crypto.randomUUID()))}
        hint="Trong Excel: bôi đen 2 cột Mã hàng và Giá (kể cả dòng tiêu đề), bấm Ctrl+C, rồi dán vào đây. Giá mới có hiệu lực ngay, giá cũ vẫn giữ trong lịch sử."
      />
      {tooMany && (
        <p className="error" data-testid="bulk-too-many">
          Bảng có {lines.length} mã, mỗi lần dán tối đa {BULK_MAX} mã. Trong Excel chia bảng thành nhiều phần (mỗi phần giữ dòng tiêu đề) rồi dán từng phần.
        </p>
      )}
      {bad.length > 0 && <p className="error">Không đọc được giá ở {bad.join(', ')}. Sửa rồi dán lại.</p>}
      <Field label="Ghi chú">
        <Input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
      </Field>
      <label className="row">
        <input type="checkbox" checked={branchOnly} onChange={(e) => setBranchOnly(e.target.checked)} /> Chỉ chi nhánh đang chọn (bỏ trống = mọi chi nhánh)
      </label>
      <ErrorBox error={err} />
      {rowErrs && rowErrs.length > 0 && (
        <ul className="error" data-testid="bulk-errors">
          {rowErrs.slice(0, 50).map((x, i) => (
            <li key={i}>
              Dòng {x.line} {x.productCode}: {x.message}
            </li>
          ))}
        </ul>
      )}
      <Button busy={busy} disabled={!lines.length || bad.length > 0 || tooMany} onClick={go}>
        Đặt giá cho {lines.length} mã
      </Button>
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
  const [bulk, setBulk] = useState(false);
  const [edit, setEdit] = useState<CatalogRow | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const done = (m: string) => {
    setMsg(m);
    setEdit(null);
    setAdding(false);
    setBulk(false);
    r.reload();
  };
  return (
    <Page
      title="Danh mục hàng, bảng giá"
      actions={
        <>
          {!bulk && (
            <Button kind="secondary" onClick={() => (setMsg(null), setEdit(null), setAdding(false), setBulk(true))}>
              Dán bảng giá
            </Button>
          )}
          {!adding && (
            <Button kind="secondary" onClick={() => (setMsg(null), setEdit(null), setBulk(false), setAdding(true))}>
              + Thêm mã
            </Button>
          )}
        </>
      }
    >
      <Notice>Mã xe, pin, phụ tùng VinFast tự vào danh mục khi thả file DMS. Thêm tay ở đây: hàng ngoài, phụ kiện ngoài, công việc xưởng.</Notice>
      {msg && <Notice tone="ok">{msg}</Notice>}
      {adding && <NewItem onCancel={() => setAdding(false)} onSaved={(it) => done(`Đã thêm ${it.productCode}.`)} />}
      {bulk && <BulkPrices onCancel={() => setBulk(false)} onSaved={done} />}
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

/**
 * W51 (tiêu chí 2.13): đơn vị quy đổi của mã (hộp, thùng, bộ…). Tồn kho luôn theo đơn vị gốc; bán theo thùng thì máy tự nhân.
 */
export function UnitsEditor({ itemId, code, uom }: { itemId: string; code: string; uom: string }) {
  const found = useApi<{ id: string; units?: { unit: string; factor: string; barcode: string | null }[] }[]>('/catalog/items', { q: code, all: '1', limit: '10' });
  const [rows, setRows] = useState<{ unit: string; factor: string; barcode: string }[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const loaded = found.data?.find((x) => x.id === itemId)?.units;
  const list = rows ?? (loaded ?? []).map((u) => ({ unit: u.unit, factor: u.factor, barcode: u.barcode ?? '' }));
  const set = (i: number, k: 'unit' | 'factor' | 'barcode', v: string) => setRows(list.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  const save = async () => {
    setBusy(true);
    setErr(null);
    setOk(null);
    try {
      const units = list.filter((r) => r.unit.trim()).map((r) => ({ unit: r.unit.trim(), factor: r.factor.trim(), barcode: r.barcode.trim() || null }));
      await api(`/catalog/items/${itemId}/units`, { method: 'POST', body: { units } });
      setOk('Đã lưu đơn vị quy đổi.');
      found.reload();
      setRows(null);
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <fieldset className="stack" aria-label="Đơn vị quy đổi">
      <legend>Đơn vị quy đổi</legend>
      <p className="small muted">VD: 1 Thùng = 12 {uom || 'đơn vị gốc'}. Bán theo thùng thì trừ kho và tính tiền theo số {uom || 'đơn vị gốc'} quy đổi.</p>
      {list.map((r, i) => (
        <div className="row" key={i}>
          <Input aria-label={`Tên đơn vị ${i + 1}`} placeholder="Thùng" maxLength={20} value={r.unit} onChange={(e) => set(i, 'unit', e.target.value)} style={{ width: 110 }} />
          <span>=</span>
          <Input aria-label={`Số quy đổi ${i + 1}`} inputMode="decimal" value={r.factor} onChange={(e) => set(i, 'factor', e.target.value.replace(/[^\d.]/g, ''))} style={{ width: 80 }} />
          <span>{uom || 'đơn vị gốc'}</span>
          <Input aria-label={`Mã vạch ${i + 1}`} placeholder="Mã vạch (nếu có)" maxLength={60} value={r.barcode} onChange={(e) => set(i, 'barcode', e.target.value)} style={{ width: 160 }} />
          <Button kind="ghost" onClick={() => setRows(list.filter((_, j) => j !== i))}>
            Bỏ
          </Button>
        </div>
      ))}
      <div className="row">
        <Button kind="secondary" onClick={() => setRows([...list, { unit: '', factor: '', barcode: '' }])}>
          Thêm đơn vị
        </Button>
        <Button kind="secondary" disabled={busy || rows === null} onClick={() => void save()}>
          Lưu đơn vị
        </Button>
      </div>
      {ok && <Notice tone="ok">{ok}</Notice>}
      <ErrorBox error={err} />
    </fieldset>
  );
}
