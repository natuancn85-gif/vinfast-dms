/**
 * Bán xe (T08 / QT-04): danh sách đơn, chốt đơn khi khách ngồi tại bàn (quét CCCD), chi tiết đơn:
 * bảng chép sang DMS, thu thêm, ghép số khung, duyệt ưu đãi, giao xe (checklist + chữ ký), hủy.
 */
import { parseVersionName, type DmsFieldKey } from '@vin/shared';
import { useEffect, useRef, useState } from 'react';
import { CopySheet } from '../components/CopySheet';
import { CustomerQuick, customerBody, emptyForm, type Customer, type CustomerDraft } from '../components/CustomerPicker';
import { PhotoInput, uploadPhoto } from '../components/Photos';
import { AskApproval } from '../components/AskApproval';
import { missingRef, MoneyInput, PaymentsInput, sumMoney, type PayRow } from '../components/Payments';
import { ScanInput } from '../components/ScanInput';
import { Button, DataTable, ErrorBox, Field, Input, Loading, Notice, Page, Select, Textarea } from '../components/ui';
import { api, ApiError } from '../lib/api';
import { fmtDate, fmtDateTime, fmtMoney, maskPhone } from '../lib/format';
import { currentPath, Link, navigate } from '../lib/router';
import { useSession } from '../lib/session';
import { useApi } from '../lib/use-api';
import type { CatalogItem } from './Pos';

export interface VehicleSale {
  id: string;
  status: 'ordered' | 'vin_matched' | 'delivered' | 'cancelled';
  productCode: string;
  model: string;
  color: string | null;
  batteryService: string;
  listPrice: string;
  batteryPrice: string;
  discount: string;
  total: string;
  paid: string;
  due: string;
  dueDate: string | null;
  vin: string | null;
  pendingApproval: boolean;
  needsApproval: boolean;
  customerId: string;
  customerName: string;
  customerPhone: string | null;
  dmsSoCode: string | null;
  dmsStatus: string | null;
  deliveredAt: string | null;
  cancelReason: string | null;
  createdAt: string;
  /** W25: giảm theo chương trình VinFast. */
  vfDiscount?: string;
  /** W24 */
  engineNo?: string | null;
  extras?: { kind: 'accessory' | 'gift'; productCode: string; name: string; qty: string; unitPrice: string; discount: string; amount: string }[];
  extrasTotal?: string;
  attachments?: { ref: string; name: string }[];
}

/** W24: chọn xe giao từ danh sách xe đúng mã trong kho (số khung + số máy + màu), hoặc quét. */
function VinPick({ sale, onPick }: { sale: VehicleSale; onPick: (vin: string) => void }) {
  const r = useApi<{ vin: string; engineNo: string | null; color: string | null; warehouse: string }[]>(`/vehicle-sales/${sale.id}/vin-candidates`);
  if (!r.data) return <ErrorBox error={r.error} />;
  if (!r.data.length) return <p className="muted small">Không còn xe mã {sale.productCode} trong kho chi nhánh.</p>;
  return (
    <DataTable
      rows={r.data}
      rowKey={(x) => x.vin}
      columns={[
        { key: 'v', label: 'Số khung', render: (x) => <span className="mono">{x.vin}</span> },
        { key: 'e', label: 'Số máy', render: (x) => <span className="mono">{x.engineNo ?? '—'}</span> },
        { key: 'c', label: 'Màu', render: (x) => (x.color && sale.color && x.color.toLowerCase() !== sale.color.toLowerCase() ? <span className="error">{x.color} (khác màu đơn)</span> : x.color ?? '') },
        { key: 'w', label: 'Kho', render: (x) => x.warehouse },
        { key: 'x', label: '', render: (x) => <Button kind="secondary" onClick={() => onPick(x.vin)}>Chọn xe này</Button> },
      ]}
    />
  );
}
interface DmsCopy {
  saleId: string;
  addressNeedsCheck: boolean;
  steps: { title: string; fields: { key: DmsFieldKey; label: string; value: string }[] }[];
}

export const SALE_STATUS: Record<VehicleSale['status'], string> = { ordered: 'Đã chốt, chờ xe', vin_matched: 'Đã ghép xe', delivered: 'Đã giao', cancelled: 'Đã hủy' };
/** Việc phải làm khi giao xe (bản tạm theo QT-04, sửa ở đây khi có file 06 chính thức). */
export const HANDOVER_CHECKLIST = ['Đúng số khung, màu xe', 'Pin, sạc, chìa khóa', 'Sổ bảo hành, hướng dẫn sử dụng', 'Hóa đơn, giấy tờ đăng ký', 'Chạy thử, hướng dẫn app VinFast'];
const MONEY_KEYS = new Set<string>(['deposit', 'dealerDiscount', 'totalAmount', 'batterySaleAmount']);
const BATTERY_SERVICES = ['Thuê pin', 'Mua pin'];

export function VehicleSales() {
  const [status, setStatus] = useState('');
  const r = useApi<VehicleSale[]>('/vehicle-sales', { status: status || undefined });
  return (
    <Page
      title="Bán xe"
      actions={
        <Button onClick={() => navigate('/sales/vehicles/new')}>Chốt đơn mới</Button>
      }
    >
      <Select aria-label="Lọc trạng thái" value={status} onChange={(e) => setStatus(e.target.value)}>
        <option value="">Tất cả (đơn mở + 60 ngày)</option>
        {Object.entries(SALE_STATUS).map(([k, v]) => (
          <option key={k} value={k}>
            {v}
          </option>
        ))}
      </Select>
      <ErrorBox error={r.error} onRetry={r.reload} />
      {r.loading && !r.data && <Loading />}
      {r.data && (
        <DataTable
          rows={r.data}
          rowKey={(s) => s.id}
          onRow={(s) => navigate(`/sales/vehicles/${s.id}`)}
          columns={[
            { key: 'c', label: 'Khách', render: (s) => <Link to={`/sales/vehicles/${s.id}`}>{s.customerName}</Link> },
            { key: 'p', label: 'SĐT', render: (s) => maskPhone(s.customerPhone) },
            { key: 'm', label: 'Xe', render: (s) => `${s.model}${s.color ? ' · ' + s.color : ''}` },
            { key: 'v', label: 'Số khung', render: (s) => s.vin ?? '' },
            { key: 'd', label: 'Còn thu', align: 'right', render: (s) => (s.status === 'cancelled' || s.due === '0' ? '' : fmtMoney(s.due)) },
            { key: 's', label: 'Trạng thái', render: (s) => (s.pendingApproval ? 'Chờ duyệt ưu đãi' : SALE_STATUS[s.status]) },
            { key: 'x', label: 'DMS', render: (s) => s.dmsSoCode ?? <span className="muted">chưa thấy</span> },
          ]}
        />
      )}
    </Page>
  );
}

function ItemPick({ kind, label, value, onChange, preset }: { kind: 'vehicle' | 'battery'; label: string; value: CatalogItem | null; onChange: (v: CatalogItem | null) => void; preset?: string }) {
  const r = useApi<CatalogItem[]>('/catalog/items', { kind });
  // Mở từ "Khách web" (W10): chọn sẵn mã xe khách đã hỏi.
  const used = useRef(false);
  useEffect(() => {
    if (used.current || !preset || value || !r.data) return;
    used.current = true;
    const it = r.data.find((x) => x.productCode === preset);
    if (it) onChange(it);
  }, [preset, r.data, value, onChange]);
  return (
    <Field label={label}>
      <Select value={value?.id ?? ''} onChange={(e) => onChange(r.data?.find((x) => x.id === e.target.value) ?? null)}>
        <option value="">{kind === 'battery' ? 'Không bán kèm pin' : 'Chọn xe'}</option>
        {r.data?.map((x) => (
          <option key={x.id} value={x.id}>
            {x.productCode} · {x.name} · {x.retailPrice ? fmtMoney(x.retailPrice) : 'chưa có giá'}
          </option>
        ))}
      </Select>
    </Field>
  );
}

/** Tham số trên đường dẫn: `?customer=…&product=…` (mở từ Khách web). */
function queryOf(path: string) {
  return new URLSearchParams(path.split('?')[1] ?? '');
}

/**
 * W25: dòng xe + màu dễ hiểu của một mã xe. Ưu tiên "Dòng xe"/"Màu" đã ghi tay trong danh mục; chưa ghi thì đọc từ
 * tên phiên bản DMS (FELIZ_2025_HT_Marble_Green_GNW → "Feliz 2025", "Xanh lá (Marble Green)", bản HT);
 * đọc không được thì theo phần đầu mã xe (trước dấu _).
 */
type CarLike = { productCode: string; model?: string | null; color?: string | null; name?: string; dmsName?: string | null };
export function carInfo(it: CarLike) {
  const p = [it.dmsName, it.name, it.productCode].map((n) => parseVersionName(n)).find((x) => x?.colorEn);
  return {
    line: it.model?.trim() || p?.line || it.productCode.split('_')[0] || 'Khác',
    color: it.color?.trim() || p?.colorLabel || '',
    trim: p?.trim ?? '',
  };
}
export const modelOf = (it: CarLike) => carInfo(it).line;

/** W25: xe còn trong kho chi nhánh, chưa ghép đơn. */
export interface StockCar {
  vin: string;
  productCode: string;
  engineNo: string | null;
  color: string | null;
  batterySerial: string | null;
  warehouse: string;
}
interface VfProgram {
  code: string;
  name: string;
  amount: string;
  validTo: string | null;
}

interface ExtraRow {
  item: CatalogItem;
  qty: string;
  discount: string;
}
const lineAmount = (r: ExtraRow) => {
  const gross = BigInt(r.item.retailPrice ?? '0') * BigInt(Math.max(0, Math.round(Number(r.qty) || 0)));
  const d = BigInt(r.discount || '0');
  return gross > d ? gross - d : 0n;
};

/** W24: tìm hàng bán kèm theo tên hoặc mã (phụ tùng, phụ kiện, hàng ngoài). */
function ExtraSearch({ onPick }: { onPick: (it: CatalogItem) => void }) {
  const [q, setQ] = useState('');
  const [found, setFound] = useState<CatalogItem[] | null>(null);
  const [err, setErr] = useState<Error | null>(null);
  const search = async () => {
    setErr(null);
    try {
      const r = await api<CatalogItem[]>('/catalog/items', { query: { q: q.trim(), limit: '20' } });
      setFound(r.filter((x) => ['part', 'accessory', 'external'].includes(x.kind)));
    } catch (e) {
      setErr(e as Error);
    }
  };
  return (
    <div className="stack">
      <div className="row">
        <Input aria-label="Tìm hàng bán kèm" placeholder="Gõ tên hoặc mã (gương, ốp, PT…)" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void search()} />
        <Button kind="secondary" onClick={() => void search()}>
          Tìm
        </Button>
      </div>
      <ErrorBox error={err} />
      {found && !found.length && <p className="muted small">Không thấy mã nào.</p>}
      {found?.map((x) => (
        <Button key={x.id} kind="ghost" onClick={() => (onPick(x), setFound(null), setQ(''))}>
          {x.productCode} · {x.name} · {x.retailPrice ? fmtMoney(x.retailPrice) : 'chưa có giá'}
        </Button>
      ))}
    </div>
  );
}

/** W24: tải tài liệu (ảnh / PDF chương trình VinFast) → `photo:<id>`. */
export async function uploadDoc(file: File): Promise<string> {
  if (file.type.startsWith('image/')) return uploadPhoto(file);
  const fd = new FormData();
  fd.append('file', file, file.name);
  return (await api<{ ref: string }>('/photos', { method: 'POST', body: fd })).ref;
}
export function DocLinks({ docs }: { docs: { ref: string; name: string }[] }) {
  const open = async (ref: string) => {
    const b = await api<Blob>(`/photos/${ref.slice(6)}`, { blob: true });
    window.open(URL.createObjectURL(b), '_blank');
  };
  return (
    <ul className="small">
      {docs.map((d) => (
        <li key={d.ref}>
          <Button kind="ghost" onClick={() => void open(d.ref)}>
            {d.name}
          </Button>
        </li>
      ))}
    </ul>
  );
}
function DocInput({ value, onChange }: { value: { ref: string; name: string }[]; onChange: (v: { ref: string; name: string }[]) => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  return (
    <div className="stack">
      <input
        type="file"
        aria-label="Tải tài liệu chương trình"
        accept="image/*,application/pdf"
        multiple
        disabled={busy}
        onChange={async (e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = '';
          setBusy(true);
          setErr(null);
          try {
            const add = [];
            for (const f of files) add.push({ ref: await uploadDoc(f), name: f.name.slice(0, 120) });
            onChange([...value, ...add].slice(0, 10));
          } catch (x) {
            setErr(x as Error);
          } finally {
            setBusy(false);
          }
        }}
      />
      <ErrorBox error={err} />
      {value.length > 0 && <DocLinks docs={value} />}
    </div>
  );
}

export function NewVehicleSale() {
  const [q] = useState(() => queryOf(currentPath()));
  const [cust, setCust] = useState<Customer | null>(null);
  const [draft, setDraft] = useState<CustomerDraft>(() => emptyForm());
  const draftOk = !!draft.name.trim() && draft.phone.replace(/\D/g, '').length >= 9;
  useEffect(() => {
    const id = q.get('customer');
    if (id) void api<Customer>(`/customers/${encodeURIComponent(id)}`).then(setCust, () => undefined);
  }, [q]);
  const cars = useApi<CatalogItem[]>('/catalog/items', { kind: 'vehicle', limit: '200' });
  const gifts = useApi<CatalogItem[]>('/catalog/items', { gift: '1', limit: '200' });
  const stock = useApi<StockCar[]>('/vehicle-sales/stock');
  const [model, setModel] = useState('');
  const [car, setCar] = useState<CatalogItem | null>(null);
  const [vin, setVin] = useState('');
  const [vfCode, setVfCode] = useState('');
  const programs = useApi<VfProgram[]>(car ? '/vehicle-sales/vf-programs' : null, car ? { productCode: car.productCode } : undefined);
  const [battery, setBattery] = useState<CatalogItem | null>(null);
  const [color, setColor] = useState('');
  const [service, setService] = useState(BATTERY_SERVICES[0]!);
  const [discount, setDiscount] = useState('');
  const [extras, setExtras] = useState<ExtraRow[]>([]);
  const [giftRows, setGiftRows] = useState<ExtraRow[]>([]);
  const [docs, setDocs] = useState<{ ref: string; name: string }[]>([]);
  const [dueDate, setDueDate] = useState('');
  const [pays, setPays] = useState<PayRow[]>([]);
  const [key] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);

  // Mở từ "Khách web": chọn sẵn mã xe khách đã hỏi.
  const preset = useRef(false);
  useEffect(() => {
    const code = q.get('product');
    if (preset.current || !code || !cars.data) return;
    preset.current = true;
    const it = cars.data.find((x) => x.productCode === code);
    if (it) (setModel(modelOf(it)), setCar(it), setColor(carInfo(it).color));
  }, [q, cars.data]);

  const inStock = (code: string) => (stock.data ?? []).filter((x) => x.productCode === code);
  // Dòng xe còn xe trong kho lên trước; dòng hết xe vẫn chọn được (đặt trước, chờ xe về).
  const models = [...new Set((cars.data ?? []).map(modelOf))].sort((a, b) => {
    const n = (m: string) => (cars.data ?? []).filter((x) => modelOf(x) === m).reduce((s, x) => s + inStock(x.productCode).length, 0);
    return Number(n(b) > 0) - Number(n(a) > 0) || a.localeCompare(b);
  });
  const ofModel = (cars.data ?? []).filter((x) => modelOf(x) === model).sort((a, b) => carInfo(a).color.localeCompare(carInfo(b).color));
  const vfProgram = (programs.data ?? []).find((x) => x.code === vfCode) ?? null;
  const vfDisc = vfProgram ? BigInt(vfProgram.amount) : 0n;
  const pickCar = (it: CatalogItem | null) => (setCar(it), setColor(it ? carInfo(it).color : ''), setVin(''), setVfCode(''));
  const buy = service === 'Mua pin';
  const carPrice = BigInt(car?.retailPrice ?? '0');
  const batPrice = buy ? BigInt(battery?.retailPrice ?? '0') : 0n;
  const extrasGross = extras.reduce((a, r) => a + BigInt(r.item.retailPrice ?? '0') * BigInt(Math.round(Number(r.qty) || 0)), 0n);
  const extrasDisc = extras.reduce((a, r) => a + BigInt(r.discount || '0'), 0n);
  const gross = carPrice + batPrice + extrasGross;
  const disc = vfDisc + BigInt(discount || '0') + extrasDisc;
  const total = gross > disc ? gross - disc : 0n;
  const left = total > 0n ? total : 0n;
  const paidNow = BigInt(sumMoney(pays.map((p) => p.amount)) || '0');
  const missingPrice = [...extras].some((r) => !r.item.retailPrice) || (!!car && !car.retailPrice);

  const addTo = (set: typeof setExtras) => (it: CatalogItem) => set((rs) => (rs.some((r) => r.item.id === it.id) ? rs : [...rs, { item: it, qty: '1', discount: '' }]));

  const submit = async (approvalId?: string) => {
    if ((!cust && !draftOk) || !car) return;
    setBusy(true);
    setErr(null);
    try {
      // Khách mới: lưu lúc chốt đơn; giữ lại để bấm lại (sau lỗi) không tạo trùng.
      let c = cust;
      if (!c) {
        c = await api<Customer>('/customers', { body: customerBody(draft) });
        setCust(c);
      }
      const r = await api<{ sale: { id: string } }>('/vehicle-sales', {
        body: {
          customerId: c.id,
          productCode: car.productCode,
          model: modelOf(car),
          color: color || undefined,
          vin: vin || undefined,
          vfProgramCode: vfCode || undefined,
          batteryService: service,
          batteryProductCode: buy ? battery?.productCode : undefined,
          discount: discount || undefined,
          dueDate: dueDate || undefined,
          payments: pays,
          extras: [
            ...extras.map((r) => ({ kind: 'accessory', productCode: r.item.productCode, qty: r.qty, discount: r.discount || undefined })),
            ...giftRows.map((r) => ({ kind: 'gift', productCode: r.item.productCode, qty: r.qty })),
          ],
          attachments: docs,
          approvalId,
        },
        idempotencyKey: key,
      });
      navigate(`/sales/vehicles/${r.sale.id}`);
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };

  const rowsEditor = (rows: ExtraRow[], set: typeof setExtras, gift: boolean) =>
    rows.length > 0 && (
      <DataTable
        rows={rows}
        rowKey={(r) => r.item.id}
        columns={[
          { key: 'c', label: gift ? 'Quà' : 'Hàng', render: (r) => `${r.item.productCode} · ${r.item.name}` },
          {
            key: 'q',
            label: 'SL',
            render: (r) => <Input aria-label={`Số lượng ${r.item.productCode}`} inputMode="numeric" value={r.qty} style={{ width: 60 }} onChange={(e) => set((rs) => rs.map((x) => (x.item.id === r.item.id ? { ...x, qty: e.target.value.replace(/\D/g, '') } : x)))} />,
          },
          ...(gift
            ? []
            : [
                { key: 'p', label: 'Đơn giá', align: 'right' as const, render: (r: ExtraRow) => (r.item.retailPrice ? fmtMoney(r.item.retailPrice) : <span className="error">chưa có giá</span>) },
                {
                  key: 'd',
                  label: 'Giảm',
                  render: (r: ExtraRow) => <MoneyInput label={`Giảm ${r.item.productCode}`} value={r.discount} onChange={(v) => set((rs) => rs.map((x) => (x.item.id === r.item.id ? { ...x, discount: v } : x)))} />,
                },
                { key: 'a', label: 'Thành tiền', align: 'right' as const, render: (r: ExtraRow) => fmtMoney(lineAmount(r).toString()) },
              ]),
          {
            key: 'x',
            label: '',
            render: (r) => (
              <Button kind="ghost" onClick={() => set((rs) => rs.filter((x) => x.item.id !== r.item.id))}>
                Bỏ
              </Button>
            ),
          },
        ]}
      />
    );

  return (
    <Page title="Chốt đơn bán xe">
      <ErrorBox error={err} />
      <AskApproval error={err} onApproved={(id) => void submit(id)} />
      <div className="card stack">
        <h2>1. Khách</h2>
        {/* W25: chỉ cần họ tên + SĐT; ô khác tùy chọn. Quét CCCD để tự điền (DMS cần CCCD trước khi khai). */}
        <CustomerQuick value={cust} onChange={setCust} draft={draft} setDraft={setDraft} />
        {cust && !cust.idNo && <Notice tone="warn">Khách chưa có số CCCD: chốt đơn được, nhưng phải bổ sung CCCD trước khi khai DMS.</Notice>}
      </div>
      <div className="card stack">
        <h2>2. Xe và pin</h2>
        {/* W25 (anh góp ý lần 2): 3 ô liền nhau Loại xe → Màu xe → Số khung; số khung chỉ là xe còn trong kho đúng loại + màu. */}
        <div className="row" style={{ alignItems: 'flex-start' }}>
          <Field label="Loại xe">
            <Select aria-label="Loại xe" value={model} onChange={(e) => (setModel(e.target.value), pickCar(null))}>
              <option value="">{cars.data && !models.length ? 'Danh mục chưa có xe' : 'Chọn loại xe'}</option>
              {models.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Màu xe">
            <Select aria-label="Màu xe" disabled={!model} value={car?.id ?? ''} onChange={(e) => pickCar(ofModel.find((x) => x.id === e.target.value) ?? null)}>
              <option value="">{model ? 'Chọn màu' : 'Chọn loại xe trước'}</option>
              {ofModel.map((x) => {
                const i = carInfo(x);
                const n = inStock(x.productCode).length;
                return (
                  <option key={x.id} value={x.id}>
                    {i.color || x.productCode}
                    {i.trim ? ` · bản ${i.trim}` : ''} · {n ? `còn ${n} xe` : 'hết xe'}
                  </option>
                );
              })}
            </Select>
          </Field>
          <Field label="Số khung (xe trong kho)">
            <Select aria-label="Số khung" disabled={!car || !inStock(car.productCode).length} value={vin} onChange={(e) => setVin(e.target.value)}>
              <option value="">{!car ? 'Chọn màu trước' : inStock(car.productCode).length ? `Chọn số khung (${inStock(car.productCode).length} xe)` : 'Hết xe: đặt trước, ghép khi xe về'}</option>
              {car &&
                inStock(car.productCode).map((x) => (
                  <option key={x.vin} value={x.vin}>
                    {x.vin}
                    {x.engineNo ? ` · máy ${x.engineNo}` : ''} · {x.warehouse}
                  </option>
                ))}
            </Select>
          </Field>
        </div>
        <ErrorBox error={stock.error ?? cars.error} />
        {car && (
          <p className="small muted">
            Mã DMS: {car.productCode}
            {car.dmsName ? ` · ${car.dmsName}` : ''} · Giá gốc VinFast: {car.retailPrice ? fmtMoney(car.retailPrice) : 'chưa có giá'}
            {vin && (() => {
              const x = inStock(car.productCode).find((y) => y.vin === vin);
              return x ? ` · Số máy ${x.engineNo ?? '—'} · Số pin ${x.batterySerial ?? '—'}` : '';
            })()}
          </p>
        )}
        {car && !carInfo(car).color && (
          <Field label="Màu" hint="Mã xe này chưa đọc được màu: gõ đúng như trên DMS.">
            <Input value={color} onChange={(e) => setColor(e.target.value)} />
          </Field>
        )}
        <Field label="Pin">
          <div className="row">
            {BATTERY_SERVICES.map((s) => (
              <Button key={s} kind={service === s ? 'primary' : 'secondary'} onClick={() => setService(s)}>
                {s}
              </Button>
            ))}
          </div>
        </Field>
        {buy && <ItemPick kind="battery" label="Pin mua kèm" value={battery} onChange={setBattery} />}
      </div>
      <div className="card stack">
        <h2>3. Hàng bán kèm</h2>
        <ExtraSearch onPick={addTo(setExtras)} />
        {rowsEditor(extras, setExtras, false)}
      </div>
      <div className="card stack">
        <h2>4. Quà tặng</h2>
        {gifts.data && !gifts.data.length && <p className="muted small">Chưa có mã quà: vào Kho → Danh mục, sửa mã hàng, tích "Quà tặng".</p>}
        {!!gifts.data?.length && (
          <Select aria-label="Thêm quà" value="" onChange={(e) => { const it = gifts.data!.find((x) => x.id === e.target.value); if (it) addTo(setGiftRows)(it); }}>
            <option value="">+ Thêm quà</option>
            {gifts.data.map((x) => (
              <option key={x.id} value={x.id}>
                {x.productCode} · {x.name}
              </option>
            ))}
          </Select>
        )}
        {rowsEditor(giftRows, setGiftRows, true)}
      </div>
      <div className="card stack">
        <h2>5. Tài liệu chương trình VinFast</h2>
        <DocInput value={docs} onChange={setDocs} />
      </div>
      <div className="card stack">
        <h2>6. Tiền</h2>
        {car && (
          <Field label="Chương trình giảm giá VinFast" hint="Chương trình đang chạy cho mã xe này (quản lý nhập ở Claim → Chính sách). VinFast trả lại khoản này qua claim.">
            <Select aria-label="Chương trình VinFast" value={vfCode} onChange={(e) => setVfCode(e.target.value)}>
              <option value="">Không áp chương trình</option>
              {(programs.data ?? []).map((x) => (
                <option key={x.code} value={x.code}>
                  {x.name} · giảm {fmtMoney(x.amount)}
                  {x.validTo ? ` · đến ${fmtDate(x.validTo)}` : ''}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <Field label="Cửa hàng giảm thêm" hint="Vượt ngưỡng thì đơn chờ quản lý duyệt, chưa giao xe được.">
          <MoneyInput label="Ưu đãi" value={discount} onChange={setDiscount} />
        </Field>
        <table className="totals">
          <tbody>
            <tr><td>Giá xe (giá gốc VinFast)</td><td className="num">{fmtMoney(carPrice.toString())}</td></tr>
            {buy && <tr><td>Pin mua kèm</td><td className="num">{fmtMoney(batPrice.toString())}</td></tr>}
            {extras.length > 0 && <tr><td>Hàng bán kèm</td><td className="num">{fmtMoney(extrasGross.toString())}</td></tr>}
            {giftRows.length > 0 && <tr><td>Quà tặng ({giftRows.length} món)</td><td className="num">0</td></tr>}
            <tr><td><strong>Tổng tiền</strong></td><td className="num"><strong>{fmtMoney(gross.toString())}</strong></td></tr>
            {vfDisc > 0n && <tr><td>Giảm chương trình VinFast</td><td className="num">−{fmtMoney(vfDisc.toString())}</td></tr>}
            <tr><td>Cửa hàng giảm{extrasDisc > 0n ? ' (gồm giảm hàng bán kèm)' : ''}</td><td className="num">{disc - vfDisc > 0n ? '−' + fmtMoney((disc - vfDisc).toString()) : '0'}</td></tr>
            <tr><td><strong>Thành tiền</strong></td><td className="num"><strong>{fmtMoney(total.toString())}</strong></td></tr>
            <tr><td>Cọc / thu luôn</td><td className="num">{fmtMoney(paidNow.toString())}</td></tr>
            <tr><td><strong>Còn phải thu</strong></td><td className="num"><strong>{fmtMoney((total > paidNow ? total - paidNow : 0n).toString())}</strong></td></tr>
          </tbody>
        </table>
        <p className="muted small">Tạm tính theo giá hôm nay; máy chủ tính lại khi chốt.</p>
        <Field label="Khách trả (tiền mặt, chuyển khoản, hoặc cả hai)" hint="Trả một phần là tiền cọc; phần còn lại thu sau ở trang đơn.">
          <PaymentsInput value={pays} onChange={setPays} customerId={cust?.id} due={left.toString()} />
        </Field>
        <Field label="Hẹn trả đủ, nhận xe">
          <Input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
        </Field>
      </div>
      {missingPrice && <Notice tone="warn">Có mã chưa có giá bán: báo quản lý đặt giá trong Danh mục.</Notice>}
      <Button busy={busy} disabled={(!cust && !draftOk) || !car || (buy && !battery) || missingRef(pays) || missingPrice} onClick={() => submit()}>
        Chốt đơn
      </Button>
    </Page>
  );
}

/** Ô ký tên bằng ngón tay / chuột. Trả về ảnh PNG (data URL) hoặc rỗng. */
export function SignaturePad({ onChange }: { onChange: (dataUrl: string) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  // W20: chạm một chấm không tính là chữ ký: cần nét ký đủ dài.
  const moves = useRef(0);
  useEffect(() => {
    const c = ref.current;
    const g = c?.getContext('2d');
    if (!c || !g) return;
    g.lineWidth = 2;
    g.lineCap = 'round';
  }, []);
  const pos = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const b = e.currentTarget.getBoundingClientRect();
    return [((e.clientX - b.left) * e.currentTarget.width) / b.width, ((e.clientY - b.top) * e.currentTarget.height) / b.height] as const;
  };
  return (
    <div className="stack">
      <canvas
        ref={ref}
        className="signature"
        width={480}
        height={160}
        aria-label="Ô ký tên"
        onPointerDown={(e) => {
          drawing.current = true;
          e.currentTarget.setPointerCapture?.(e.pointerId);
          const g = e.currentTarget.getContext('2d');
          const [x, y] = pos(e);
          g?.beginPath();
          g?.moveTo(x, y);
        }}
        onPointerMove={(e) => {
          if (!drawing.current) return;
          const g = e.currentTarget.getContext('2d');
          const [x, y] = pos(e);
          g?.lineTo(x, y);
          g?.stroke();
          moves.current++;
        }}
        onPointerUp={(e) => {
          drawing.current = false;
          onChange(moves.current >= 15 ? e.currentTarget.toDataURL('image/png') : '');
        }}
      />
      <Button
        kind="ghost"
        onClick={() => {
          const c = ref.current;
          c?.getContext('2d')?.clearRect(0, 0, c.width, c.height);
          moves.current = 0;
          onChange('');
        }}
      >
        Ký lại
      </Button>
    </div>
  );
}

function Deliver({ sale, onDone }: { sale: VehicleSale; onDone: () => void }) {
  const [checked, setChecked] = useState<string[]>([]);
  const [sign, setSign] = useState('');
  const [photos, setPhotos] = useState<string[]>([]);
  const [key] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const all = checked.length === HANDOVER_CHECKLIST.length;
  const go = async (approvalId?: string) => {
    setBusy(true);
    setErr(null);
    try {
      await api(`/vehicle-sales/${sale.id}/deliver`, { body: { checklist: checked, photos, signature: sign, approvalId }, idempotencyKey: key });
      onDone();
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="card stack">
      <h2>Giao xe</h2>
      {sale.due !== '0' && <Notice tone="warn">Khách còn {fmtMoney(sale.due)}: thu đủ trước, hoặc quản lý giao nợ.</Notice>}
      {HANDOVER_CHECKLIST.map((c) => (
        <label key={c} className="row">
          <input type="checkbox" checked={checked.includes(c)} onChange={(e) => setChecked((xs) => (e.target.checked ? [...xs, c] : xs.filter((x) => x !== c)))} /> {c}
        </label>
      ))}
      <PhotoInput value={photos} onChange={setPhotos} max={6} label="Ảnh giao xe" />
      {/* Không bọc trong <label>: bấm vào ô ký sẽ bị chuyển thành bấm nút "Ký lại". */}
      <div className="field">
        <span className="field-label">Khách ký nhận xe</span>
        <SignaturePad onChange={setSign} />
      </div>
      <ErrorBox error={err} />
      <AskApproval error={err} onApproved={(id) => void go(id)} />
      <Button busy={busy} disabled={!all || !sign} onClick={() => go()}>
        Xác nhận đã giao xe
      </Button>
    </div>
  );
}

export function VehicleSaleDetail({ id }: { id: string }) {
  const { can } = useSession();
  const r = useApi<VehicleSale>(`/vehicle-sales/${id}`);
  const copy = useApi<DmsCopy>(`/vehicle-sales/${id}/dms-copy`);
  const [pays, setPays] = useState<PayRow[]>([]);
  const [payKey, setPayKey] = useState(() => crypto.randomUUID());
  const [reason, setReason] = useState('');
  const [refund, setRefund] = useState(true);
  const [cancelKey] = useState(() => crypto.randomUUID());
  const [returnKey] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const s = r.data;
  const reload = () => {
    r.reload();
    copy.reload();
  };
  const run = async (label: string, f: () => Promise<unknown>) => {
    setBusy(true);
    setErr(null);
    setOk(null);
    try {
      await f();
      setOk(label);
      reload();
      return true;
    } catch (e) {
      setErr(e as Error);
      return false;
    } finally {
      setBusy(false);
    }
  };

  if (!s) return <Page title="Đơn bán xe">{r.error ? <ErrorBox error={r.error} onRetry={r.reload} /> : <Loading />}</Page>;
  const open = s.status === 'ordered' || s.status === 'vin_matched';
  return (
    <Page title={`Đơn xe: ${s.customerName}`} actions={<Link to="/sales/vehicles">← Danh sách</Link>}>
      {ok && <Notice tone="ok">{ok}</Notice>}
      <ErrorBox error={err} />
      <div className="card stack">
        <div className="kv">
          <span>Trạng thái</span>
          <strong>{s.pendingApproval ? 'Chờ quản lý duyệt ưu đãi' : SALE_STATUS[s.status]}</strong>
          <span>Xe</span>
          <span>
            {s.productCode} · {s.model}
            {s.color ? ` · ${s.color}` : ''} · {s.batteryService}
          </span>
          <span>Số khung</span>
          <span className="mono">{s.vin ?? '—'}</span>
          {s.vin && (
            <>
              <span>Số máy</span>
              <span className="mono">{s.engineNo ?? '—'}</span>
            </>
          )}
          <span>Giá gốc VinFast</span>
          <span>{fmtMoney((BigInt(s.listPrice) + BigInt(s.batteryPrice)).toString())}</span>
          {s.vfDiscount && s.vfDiscount !== '0' && (
            <>
              <span>Giảm chương trình VinFast</span>
              <span>−{fmtMoney(s.vfDiscount)}</span>
            </>
          )}
          {s.discount !== '0' && (
            <>
              <span>Cửa hàng giảm</span>
              <span>−{fmtMoney(s.discount)}</span>
            </>
          )}
          <span>Thành tiền</span>
          <strong>{fmtMoney(s.total)}</strong>
          <span>Đã thu</span>
          <span>{fmtMoney(s.paid)}</span>
          <span>Còn thu</span>
          <strong>{fmtMoney(s.due)}</strong>
          {s.dueDate && (
            <>
              <span>Hẹn</span>
              <span>{fmtDate(s.dueDate)}</span>
            </>
          )}
          <span>DMS</span>
          <span>{s.dmsSoCode ? `${s.dmsSoCode} · ${s.dmsStatus ?? ''}` : 'Chưa thấy trên file DMS'}</span>
          {s.deliveredAt && (
            <>
              <span>Đã giao</span>
              <span>{fmtDateTime(s.deliveredAt)}</span>
            </>
          )}
          {s.cancelReason && (
            <>
              <span>Lý do hủy</span>
              <span>{s.cancelReason}</span>
            </>
          )}
        </div>
        {!!s.extras?.length && (
          <DataTable
            rows={s.extras}
            rowKey={(x) => `${x.kind}-${x.productCode}`}
            columns={[
              { key: 'k', label: '', render: (x) => (x.kind === 'gift' ? 'Quà tặng' : 'Bán kèm') },
              { key: 'c', label: 'Hàng', render: (x) => `${x.productCode} · ${x.name}` },
              { key: 'q', label: 'SL', align: 'right', render: (x) => x.qty },
              { key: 'a', label: 'Thành tiền', align: 'right', render: (x) => fmtMoney(x.amount) },
            ]}
          />
        )}
        {!!s.attachments?.length && (
          <>
            <strong className="small">Tài liệu chương trình</strong>
            <DocLinks docs={s.attachments} />
          </>
        )}
        {s.status !== 'cancelled' && (
          <label className="small">
            Thêm tài liệu:{' '}
            <input
              type="file"
              aria-label="Thêm tài liệu"
              accept="image/*,application/pdf"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) await run('Đã thêm tài liệu.', async () => api(`/vehicle-sales/${s.id}/attachments`, { body: { ref: await uploadDoc(f), name: f.name.slice(0, 120) } }));
              }}
            />
          </label>
        )}
        {s.pendingApproval && can('approve.manager') && (
          <Button busy={busy} onClick={() => run('Đã duyệt ưu đãi.', () => api(`/vehicle-sales/${s.id}/approve`, { method: 'POST' }))}>
            Duyệt ưu đãi {fmtMoney(s.discount)}
          </Button>
        )}
      </div>

      {open && copy.data && (
        <div className="card stack">
          {copy.data.addressNeedsCheck && <Notice tone="warn">Địa chỉ chưa tách chắc được phường/xã, tỉnh: soát lại khi nhập DMS.</Notice>}
          {copy.data.steps.map((st) => (
            <CopySheet key={st.title} title={st.title} items={st.fields.map((f) => ({ field: f.key, value: f.value, display: MONEY_KEYS.has(f.key) ? fmtMoney(f.value) : undefined }))} />
          ))}
        </div>
      )}
      <ErrorBox error={copy.error} />

      {open && can('cash.collect') && s.due !== '0' && (
        <div className="card stack">
          <h2>Thu thêm</h2>
          <PaymentsInput value={pays} onChange={setPays} customerId={s.customerId} due={s.due} />
          <Button
            busy={busy}
            disabled={sumMoney(pays.map((p) => p.amount)) === '0' || missingRef(pays)}
            onClick={async () => {
              if (await run('Đã thu tiền vào ca.', () => api(`/vehicle-sales/${s.id}/payments`, { body: { payments: pays }, idempotencyKey: payKey }))) {
                setPays([]);
                setPayKey(crypto.randomUUID());
              }
            }}
          >
            Thu tiền
          </Button>
        </div>
      )}

      {s.status === 'ordered' && (
        <div className="card stack">
          <h2>Ghép số khung</h2>
          <VinPick sale={s} onPick={(vin) => void run(`Đã ghép xe ${vin}.`, () => api(`/vehicle-sales/${s.id}/vin`, { body: { vin } }))} />
          <ScanInput mode="vin" continuous={false} label="Hoặc quét số khung" onScan={(vin) => run(`Đã ghép xe ${vin}.`, () => api(`/vehicle-sales/${s.id}/vin`, { body: { vin } }))} />
        </div>
      )}

      {s.status === 'vin_matched' && !s.pendingApproval && <Deliver sale={s} onDone={() => (setOk('Đã giao xe, xuất kho.'), reload())} />}

      {open && can('docs.cancel') && (
        <details className="card">
          <summary>Hủy đơn</summary>
          <div className="stack">
            <Textarea placeholder="Lý do hủy" value={reason} onChange={(e) => setReason(e.target.value)} />
            <label className="row">
              <input type="checkbox" checked={refund} onChange={(e) => setRefund(e.target.checked)} /> Trả lại tiền đã thu cho khách ({fmtMoney(s.paid)})
            </label>
            <Button kind="danger" busy={busy} disabled={!reason.trim()} onClick={() =>
                run('Đã hủy đơn.', async () => {
                  try {
                    return await api(`/vehicle-sales/${s.id}/cancel`, { body: { reason, refund }, idempotencyKey: cancelKey });
                  } catch (e) {
                    // W22: hoàn qua chuyển khoản → ghi mã giao dịch chuyển trả khách.
                    if (!(e instanceof ApiError && e.code === 'REFUND_BANK_REF_REQUIRED')) throw e;
                    const refundBankRef = window.prompt(`${e.message}\nMã giao dịch chuyển trả:`);
                    if (!refundBankRef?.trim()) throw e;
                    return api(`/vehicle-sales/${s.id}/cancel`, { body: { reason, refund, refundBankRef }, idempotencyKey: cancelKey });
                  }
                })
              }>
              Hủy đơn
            </Button>
          </div>
        </details>
      )}

      {s.status === 'delivered' && can('docs.cancel') && (
        <details className="card">
          <summary>Nhận lại xe đã giao</summary>
          <div className="stack">
            <Notice tone="warn">Xe về lại kho, doanh thu đảo, tiền khách đã trả giữ ở tiền cọc của khách. Đơn về "đã ghép xe": giao lại, đổi xe hoặc hủy đơn. Trên DMS và phần mềm hóa đơn làm thủ tục trả xe riêng.</Notice>
            <Textarea placeholder="Lý do nhận lại xe" value={reason} onChange={(e) => setReason(e.target.value)} />
            <Button kind="danger" busy={busy} disabled={reason.trim().length < 3} onClick={() => run('Đã nhận lại xe vào kho.', () => api(`/vehicle-sales/${s.id}/return-delivery`, { body: { reason }, idempotencyKey: returnKey }))}>
              Nhận lại xe
            </Button>
          </div>
        </details>
      )}
    </Page>
  );
}
