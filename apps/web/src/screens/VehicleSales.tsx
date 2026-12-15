/**
 * Bán xe (T08 / QT-04): danh sách đơn, chốt đơn khi khách ngồi tại bàn (quét CCCD), chi tiết đơn:
 * bảng chép sang DMS, thu thêm, ghép số khung, duyệt ưu đãi, giao xe (checklist + chữ ký), hủy.
 */
import { parseVersionName, type DmsFieldKey } from '@vin/shared';
import { useEffect, useId, useRef, useState } from 'react';
import { CopySheet } from '../components/CopySheet';
import { DocInput, DocLinks, uploadDoc } from '../components/Docs';
import { CustomerForm, createCustomerOnce, emptyForm, type CccdScan, type Customer, type CustomerDraft } from '../components/CustomerPicker';
import { looksLikeCccdQr, readQrFromImage } from '../lib/qr';
import { useWarehouses } from '../lib/warehouses';
import { PhotoInput } from '../components/Photos';
import { AskApproval } from '../components/AskApproval';
import { missingRef, MoneyInput, PaymentsInput, sumMoney, type PayRow } from '../components/Payments';
import { ScanInput } from '../components/ScanInput';
import { CarColor, colorOf } from '../components/CarColor';
import { Button, DataTable, ErrorBox, Field, Input, Loading, Notice, Page, Select, Textarea } from '../components/ui';
import { api, ApiError } from '../lib/api';
import { fmtDate, fmtDateTime, fmtMoney, fmtQty, maskPhone } from '../lib/format';
import { currentPath, Link, navigate } from '../lib/router';
import { PrintLink } from './PrintInvoice';
import { useSession } from '../lib/session';
import { ModeSwitch } from '../components/ModeSwitch';
import { useApi } from '../lib/use-api';
import { Modal } from '../components/Modal';
import { Fold, PayHead, PayItem, PickBar, useCheckoutStep } from '../components/CheckoutSteps';
import { Bike, UserRound } from 'lucide-react';
import { listDrafts, removeDraft, saveDraft, type SaleDraft } from '../lib/sale-drafts';
import { setLeaveGuard } from '../lib/task-mode';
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
  /** W47: trả góp. */
  paymentMode?: 'full' | 'installment';
  financeCompanyId?: string | null;
  financeCompanyName?: string | null;
  financeAmount?: string;
  financeContractNo?: string | null;
  financeCollected?: string;
}

/** W47: trả góp trên đơn xe (đơn vị trả góp + số tiền đơn vị đó trả cho cửa hàng). */
export interface InstallmentDraft {
  on: boolean;
  financeCompanyId: string;
  amount: string;
  contractNo: string;
}
export const noInstallment = (): InstallmentDraft => ({ on: false, financeCompanyId: '', amount: '', contractNo: '' });
export const installmentBody = (d: InstallmentDraft) => (d.on ? { financeCompanyId: d.financeCompanyId, amount: d.amount, contractNo: d.contractNo.trim() || undefined } : undefined);

/**
 * W47 (anh dặn 14/12): tick Trả thẳng / Trả góp. Trả góp thì chọn đơn vị trả góp, gõ số tiền đơn vị đó trả: phần này khi giao xe
 * ghi vào công nợ của đơn vị trả góp (không phải khách nợ). `rest` = số còn lại sau tiền khách đưa (gợi ý số tiền trả góp).
 */
export function InstallmentBox({ value, onChange, rest, disabled, hint }: { value: InstallmentDraft; onChange: (d: InstallmentDraft) => void; rest: bigint; disabled?: boolean; hint?: string }) {
  const { can } = useSession();
  const list = useApi<{ id: string; name: string }[]>('/finance/companies', { active: '1' });
  const radio = useId();
  const set = (patch: Partial<InstallmentDraft>) => onChange({ ...value, ...patch });
  const toggle = (on: boolean) => {
    if (!on) return onChange({ ...value, on: false });
    const only = (list.data ?? []).length === 1 ? list.data![0]!.id : value.financeCompanyId;
    onChange({ ...value, on: true, financeCompanyId: only, amount: value.amount || (rest > 0n ? rest.toString() : '') });
  };
  return (
    <div className="stack installment-box">
      <span className="field-label">Cách trả</span>
      <div className="choice" role="radiogroup" aria-label="Cách trả">
        <label>
          <input type="radio" name={radio} checked={!value.on} disabled={disabled} onChange={() => toggle(false)} /> Trả thẳng
        </label>
        <label>
          <input type="radio" name={radio} checked={value.on} disabled={disabled} onChange={() => toggle(true)} /> Trả góp
        </label>
      </div>
      {hint && <span className="field-hint">{hint}</span>}
      {value.on && (
        <>
          {list.data && list.data.length === 0 && (
            <Notice tone="warn">
              Chưa có đơn vị trả góp.{' '}
              {can('finance.manage') ? <Link to="/installments">Thêm ở Kế toán → Công nợ trả góp</Link> : 'Nhờ quản lý thêm ở Kế toán → Công nợ trả góp.'}
            </Notice>
          )}
          <Field label="Đơn vị trả góp">
            <Select aria-label="Đơn vị trả góp" value={value.financeCompanyId} disabled={disabled} onChange={(e) => set({ financeCompanyId: e.target.value })}>
              <option value="">— Chọn đơn vị —</option>
              {(list.data ?? []).map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Đơn vị trả góp trả cho cửa hàng">
            <div className="row">
              <MoneyInput label="Số tiền trả góp" value={value.amount} disabled={disabled} onChange={(v) => set({ amount: v })} />
              {rest > 0n && value.amount !== rest.toString() && (
                <Button kind="secondary" disabled={disabled} onClick={() => set({ amount: rest.toString() })}>
                  = phần còn lại {fmtMoney(rest.toString())}
                </Button>
              )}
            </div>
          </Field>
          <Field label="Số hợp đồng vay (nếu có)">
            <Input aria-label="Số hợp đồng vay" value={value.contractNo} maxLength={60} disabled={disabled} onChange={(e) => set({ contractNo: e.target.value })} />
          </Field>
        </>
      )}
    </div>
  );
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
/** W46: thẻ xe theo số khung (GET /inventory/serials/:vin), chỉ lấy phần cần để báo loại xe + màu. */
interface SerialCardLite {
  card: { productCode: string; model: string | null; color: string | null } | null;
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
  /** W51: bán theo đơn vị quy đổi (hộp, thùng…); trống = đơn vị gốc. */
  unit?: string;
}
/** W51: số lượng theo đơn vị gốc = số lượng × số quy đổi (tính bằng phần nghìn, không làm tròn), như máy chủ. */
export const baseQtyOf = (qty: string, factor: string | undefined): string => {
  if (!factor) return qty;
  const milli = (v: string) => {
    const m = /^(\d{1,9})(?:\.(\d{1,3}))?$/.exec((v || '').trim());
    return m ? BigInt(m[1]!) * 1000n + BigInt(((m[2] ?? '') + '000').slice(0, 3)) : 0n;
  };
  const x = milli(qty) * milli(factor); // phần triệu
  if (x % 1000n !== 0n) return '0';
  const t = x / 1000n;
  const frac = (t % 1000n).toString().padStart(3, '0').replace(/0+$/, '');
  return `${t / 1000n}${frac ? '.' + frac : ''}`;
};
const factorOf = (r: ExtraRow) => (r.unit ? r.item.units?.find((u) => u.unit === r.unit)?.factor : undefined);
/** W40 (Gemini vòng 13): giá × số lượng (cho phép 3 chữ số lẻ), làm tròn nửa lên như máy chủ — không làm tròn số lượng trước. */
const grossOf = (price: string | null, qty: string): bigint => {
  const m = /^(\d{1,9})(?:\.(\d{1,3}))?$/.exec((qty || '').trim());
  if (!m) return 0n;
  const milli = BigInt(m[1]!) * 1000n + BigInt(((m[2] ?? '') + '000').slice(0, 3));
  return (BigInt(price ?? '0') * milli + 500n) / 1000n;
};
const lineAmount = (r: ExtraRow) => {
  const gross = grossOf(r.item.retailPrice, baseQtyOf(r.qty, factorOf(r)));
  const d = BigInt(r.discount || '0');
  return gross > d ? gross - d : 0n;
};

/**
 * W26/W27: tìm hàng trong kho của chi nhánh (gõ là ra). `onHand`: main = Kho phụ tùng, gift = Kho quà tặng, sale = cả hai.
 * `onlyInStock`: chỉ hiện mã còn hàng (quà chỉ lấy trong Kho quà tặng).
 */
export function StockSearch({ label, placeholder, kinds, gift, onHand, onlyInStock, disabled, bookId, onPick }: { label: string; placeholder: string; kinds?: string; gift?: boolean; onHand: 'main' | 'gift' | 'sale'; onlyInStock?: boolean; disabled?: boolean; bookId?: string; onPick: (it: CatalogItem) => void }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [found, setFound] = useState<CatalogItem[]>([]);
  const [err, setErr] = useState<Error | null>(null);
  useEffect(() => {
    if (!open) return;
    let live = true;
    const t = setTimeout(() => {
      void api<CatalogItem[]>('/catalog/items', { query: { q: q.trim(), limit: '40', onHand, ...(kinds ? { kinds } : {}), ...(gift ? { gift: '1' } : {}), ...(bookId ? { priceBookId: bookId } : {}) } }).then(
        (r) => live && (setFound(onlyInStock ? r.filter((x) => x.inStock ?? Number(x.onHand ?? '0') > 0) : r), setErr(null)),
        (e: Error) => live && setErr(e),
      );
    }, 200);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [q, open, kinds, gift, onHand, onlyInStock, bookId]);
  return (
    <div className="search-box">
      <Input aria-label={label} placeholder={placeholder} value={q} disabled={disabled} onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)} onChange={(e) => (setQ(e.target.value), setOpen(true))} />
      {open && !disabled && (
        <ul className="search-drop" role="listbox">
          {found.length === 0 && <li className="muted small">{err ? err.message : q ? 'Không thấy mã nào' : onlyInStock ? 'Kho không còn hàng' : 'Chưa có hàng trong danh mục'}</li>}
          {found.map((x) => {
            const n = x.onHand === undefined && x.inStock !== undefined ? Number(x.inStock) : Number(x.onHand ?? '0');
            return (
              <li key={x.id}>
                <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => (onPick(x), setQ(''), setOpen(false))}>
                  <span className="sd-name">{x.name}</span>
                  <span className="sd-code">
                    {x.productCode}
                    {x.isGift ? ' · hàng quà tặng' : ''}
                  </span>
                  <span className={n > 0 ? 'sd-qty' : 'sd-qty sd-out'}>{x.onHand === undefined && x.inStock !== undefined ? (x.inStock ? 'Còn hàng' : 'Hết hàng') : `Tồn ${fmtQty(x.onHand ?? '0')}`}</span>
                  {!gift && <span className="sd-price">{x.retailPrice ? fmtMoney(x.retailPrice) : 'chưa có giá'}</span>}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/**
 * W27: ô khách của màn bán hàng (theo màn bán hàng KiotViet / kiot-dvnn): tìm khách cũ (tên, SĐT, CCCD), nút "+ Thêm khách mới",
 * quét / tải ảnh căn cước tự điền. Không chọn khách = Khách lẻ (chỉ bán đồ; bán xe phải có khách).
 */
export function CustomerBox({ cust, setCust, draft, setDraft, adding, setAdding, needCustomer, pendingQr, clearQr }: { cust: Customer | null; setCust: (c: Customer | null) => void; draft: CustomerDraft; setDraft: (d: CustomerDraft) => void; adding: boolean; setAdding: (b: boolean) => void; needCustomer: boolean; pendingQr: string | null; clearQr: () => void }) {
  const [q, setQ] = useState('');
  const [found, setFound] = useState<Customer[]>([]);
  const [open, setOpen] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const [warn, setWarn] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const pick = useRef<HTMLInputElement>(null);
  // W38: thêm khách mới mở khung riêng; bấm Xong thì giữ thông tin, lưu khách khi thanh toán.
  const [formOpen, setFormOpen] = useState(adding);
  useEffect(() => setFormOpen(adding), [adding]);
  const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/\s+/g, ' ').trim();
  useEffect(() => {
    if (!open || q.trim().length < 2) return setFound([]);
    let live = true;
    const t = setTimeout(() => void api<Customer[]>('/customers', { query: { q: q.trim() } }).then((r) => live && setFound(r), () => undefined), 200);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [q, open]);
  const fromQr = async (qr: string) => {
    setErr(null);
    try {
      const r = await api<CccdScan>('/customers/cccd', { body: { qr } });
      if (r.existing) return (setCust(r.existing), setAdding(false), setInfo(`Căn cước của khách cũ ${r.existing.name}: đã chọn khách này.`));
      // W29 (anh dặn): đã chọn khách mà khách chưa có CCCD → ảnh căn cước tải lên cập nhật luôn vào khách đó (chỉ điền ô còn trống).
      if (cust && !cust.idNo) {
        const patch: Record<string, string> = { idNo: r.info.idNo };
        if (!cust.birthDate && r.info.birthDate) patch.birthDate = r.info.birthDate;
        if (!cust.gender && r.info.gender) patch.gender = r.info.gender;
        if (!cust.area && r.address.full) patch.area = r.address.full;
        if (!cust.address && r.address.full) patch.address = r.address.full;
        const c = await api<Customer>(`/customers/${cust.id}`, { method: 'PATCH', body: patch });
        setCust(c);
        setInfo(`Đã cập nhật căn cước vào khách ${c.name}: số CCCD${patch.birthDate ? ', ngày sinh' : ''}${patch.gender ? ', giới tính' : ''}${patch.area ? ', khu vực' : ''}.`);
        return setWarn(norm(r.info.name) !== norm(cust.name) ? `Tên trên căn cước là "${r.info.name}", khác tên khách "${cust.name}": kiểm tra lại.` : null);
      }
      if (cust) setCust(null);
      setInfo(cust ? 'Căn cước này là người khác khách đang chọn: đã điền thành khách mới.' : 'Đã điền thông tin khách từ căn cước.');
      setWarn(r.address.needsCheck ? 'Địa chỉ cần soát lại (tên xã / tỉnh sau sáp nhập).' : null);
      setDraft({ ...draft, name: r.info.name, idNo: r.info.idNo, address: r.address.full, area: r.address.full, birthDate: r.info.birthDate ?? '', gender: r.info.gender ?? '' });
      setAdding(true);
    } catch (e) {
      setErr(e as Error);
    }
  };
  const photo = async (f: File) => {
    setErr(null);
    const qr = await readQrFromImage(f);
    if (!qr || !looksLikeCccdQr(qr)) return setErr(new Error('Không đọc được mã QR trên ảnh: chụp rõ mặt trước căn cước (thấy mã QR góc trên), hoặc gõ tay.'));
    await fromQr(qr);
  };
  // Ảnh căn cước tải ở "Tài liệu kèm theo" cũng tự điền khách.
  useEffect(() => {
    if (!pendingQr) return;
    clearQr();
    void fromQr(pendingQr);
  }, [pendingQr]);
  if (cust)
    return (
      <div className="stack">
        <div className="cust-chosen">
          <div>
            <strong>{cust.name}</strong>
            <span className="small muted">
              {' '}
              · {cust.phone ?? 'chưa có SĐT'}
              {cust.idNo ? ` · CCCD ${cust.idNo}` : ''}
              {cust.birthDate ? ` · sinh ${cust.birthDate.split('-').reverse().join('/')}` : ''}
              {cust.gender ? ` · ${cust.gender}` : ''}
              {cust.area ? ` · ${cust.area}` : ''}
            </span>
          </div>
          <Button kind="ghost" onClick={() => (setCust(null), setInfo(null), setWarn(null))}>
            Đổi khách
          </Button>
        </div>
        {info && <Notice tone="ok">{info}</Notice>}
        {warn && <Notice tone="warn">{warn}</Notice>}
        <ErrorBox error={err} />
      </div>
    );
  return (
    <div className="stack">
      <input ref={pick} type="file" hidden accept="image/*" aria-label="Ảnh căn cước" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void photo(f); }} />
      {!adding && (
        <div className="row">
          <div className="search-box" style={{ flex: 1, minWidth: 220 }}>
            <Input aria-label="Tìm khách" placeholder="Tìm khách cũ: tên, số điện thoại, CCCD" value={q} onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)} onChange={(e) => (setQ(e.target.value), setOpen(true))} />
            {open && q.trim().length >= 2 && (
              <ul className="search-drop">
                {found.length === 0 && <li className="muted small">Không thấy khách: bấm "+ Thêm khách mới"</li>}
                {found.map((c) => (
                  <li key={c.id}>
                    <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => (setCust(c), setQ(''), setOpen(false))}>
                      <span className="sd-name">{c.name}</span>
                      <span className="sd-code">
                        {c.phone ?? ''}
                        {c.idNo ? ` · CCCD ${c.idNo}` : ''}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
      {info && <Notice tone="ok">{info}</Notice>}
      {adding && !formOpen && (
        <div className="row cust-new-sum">
          <span style={{ flex: 1 }}>
            Khách mới: <strong>{draft.name || '(chưa có tên)'}</strong> {draft.phone && <span className="small muted">· {draft.phone}</span>}
            <span className="small muted"> · lưu khi thanh toán</span>
          </span>
          <Button kind="secondary" onClick={() => setFormOpen(true)}>
            Sửa
          </Button>
          <Button kind="ghost" onClick={() => (setAdding(false), setDraft(emptyForm()))}>
            Bỏ
          </Button>
        </div>
      )}
      {adding && formOpen && (
        <Modal
          title="Thêm khách hàng"
          note="Khách được lưu cùng lúc thanh toán hóa đơn. Bán xe cần SĐT (DMS gửi OTP) và số CCCD."
          onClose={() => setFormOpen(false)}
          footer={
            <>
              <Button kind="ghost" onClick={() => (setAdding(false), setDraft(emptyForm()))}>
                Bỏ qua
              </Button>
              <Button disabled={!draft.name.trim() || (needCustomer && !draft.phone.trim())} onClick={() => setFormOpen(false)}>
                Xong
              </Button>
            </>
          }
        >
          <CustomerForm form={draft} setForm={setDraft} requirePhone={needCustomer} />
          {warn && <Notice tone="warn">{warn}</Notice>}
        </Modal>
      )}
      {/* W49 (anh dặn): "+ Thêm khách mới" và "Tải ảnh căn cước" cùng một hàng. */}
      <div className="row cccd-row">
        {!adding && (
          <Button kind="secondary" onClick={() => (setAdding(true), setDraft({ ...draft, ...(/^\d{9,}$/.test(q.replace(/\s/g, '')) ? { phone: q.replace(/\s/g, '') } : q.trim() ? { name: q.trim() } : {}) }))}>
            + Thêm khách mới
          </Button>
        )}
        <Button kind="secondary" onClick={() => pick.current?.click()}>
          Tải ảnh căn cước
        </Button>
        <details style={{ flex: 1 }}>
          <summary>Quét mã QR căn cước bằng máy</summary>
          <ScanInput mode="raw" continuous={false} label="Quét QR trên CCCD gắn chip" onScan={(s) => void fromQr(s)} />
        </details>
      </div>
      {!adding && <p className="small muted">{needCustomer ? 'Phải có khách (bán xe, sửa xe): tìm khách cũ hoặc thêm khách mới.' : 'Không chọn khách = Khách lẻ (bán đồ).'}</p>}
      <ErrorBox error={err} />
    </div>
  );
}

/**
 * W27 — Bán hàng (một màn cho cả bán xe và bán đồ, anh dặn): có chọn xe = đơn bán xe (khách bắt buộc, có quà tặng);
 * không chọn xe mà có hàng bán kèm = hóa đơn bán đồ (khách lẻ được), quà tặng mờ đi.
 */
/** W49: đơn lưu tạm (mọi ô đã chọn, trừ tiền khách trả). */
interface SaleSnap {
  seller: string;
  cust: Customer | null;
  draft: CustomerDraft;
  adding: boolean;
  model: string;
  modelQ: string;
  color: string;
  carId: string;
  vin: string;
  vinQ: string;
  vfCode: string;
  battery: CatalogItem | null;
  service: string;
  discount: string;
  extras: ExtraRow[];
  giftRows: ExtraRow[];
  docs: { ref: string; name: string }[];
  bookId: string;
  dueDate: string;
  inst: InstallmentDraft;
  partsOnly: boolean;
  /** QA 14/12 vòng 2 (lỗi 2): khóa gửi của đơn (Idempotency-Key). Lưu tạm sau khi bấm Thanh toán bị rớt mạng mà máy chủ đã ghi:
   * mở lại gửi cùng khóa → máy chủ trả đơn đã ghi, không ghi đơn thứ hai. */
  key?: string;
}

export function NewVehicleSale() {
  const [q] = useState(() => queryOf(currentPath()));
  const { user, can, branch } = useSession();
  const w = useWarehouses();
  // W49 (anh dặn, như KiotViet): điện thoại bán 2 bước: chọn hàng → Thanh toán (màn riêng); Lưu tạm đơn để mở lại.
  const [step, setStep] = useCheckoutStep();
  const [drafts, setDrafts] = useState<SaleDraft<SaleSnap>[]>(() => listDrafts(branch?.branchId, user?.id) as SaleDraft<SaleSnap>[]);
  const [draftsOpen, setDraftsOpen] = useState(false);
  const [draftId, setDraftId] = useState<string | null>(null);
  // W49: điện thoại: mục Khách, Xe gập thành một dòng (như KiotViet), bấm mới mở.
  const [openCust, setOpenCust] = useState(false);
  const [openCar, setOpenCar] = useState(false);
  useEffect(() => setDrafts(listDrafts(branch?.branchId, user?.id) as SaleDraft<SaleSnap>[]), [branch?.branchId, user?.id]);
  // W34: người bán (nhân viên chốt khách). Trống = người đang đăng nhập (người tạo cũng là người bán).
  const sellers = useApi<{ id: string; name: string }[]>('/staff/sellers');
  const [seller, setSeller] = useState('');
  const [cust, setCust] = useState<Customer | null>(null);
  const [draft, setDraft] = useState<CustomerDraft>(() => emptyForm());
  const [adding, setAdding] = useState(false);
  const [pendingQr, setPendingQr] = useState<string | null>(null);
  useEffect(() => {
    const id = q.get('customer');
    if (id) void api<Customer>(`/customers/${encodeURIComponent(id)}`).then(setCust, () => undefined);
  }, [q]);
  const cars = useApi<CatalogItem[]>('/catalog/items', { kind: 'vehicle', limit: '200' });
  const stock = useApi<StockCar[]>(can('vehicle_sale.view') ? '/vehicle-sales/stock' : null);
  const [model, setModel] = useState('');
  const [modelQ, setModelQ] = useState('');
  const [color, setColor] = useState('');
  const [carId, setCarId] = useState('');
  const [vin, setVin] = useState('');
  const [vinQ, setVinQ] = useState('');
  const [vfCode, setVfCode] = useState('');
  const [battery, setBattery] = useState<CatalogItem | null>(null);
  const [service, setService] = useState(BATTERY_SERVICES[0]!);
  const [discount, setDiscount] = useState('');
  const [extras, setExtras] = useState<ExtraRow[]>([]);
  // W30: bảng giá áp cho hàng bán (giá chung khi để trống).
  const books = useApi<{ id: string; name: string; usable: boolean; customerGroups?: string[] }[]>('/catalog/price-books');
  const [bookId, setBookId] = useState('');
  /** Giá hiện hành của các dòng đã chọn (theo bảng giá `id`, trống = giá chung). */
  const freshRows = (rows: ExtraRow[], id: string) =>
    Promise.all(
      rows.map(async (r) => {
        const found = await api<CatalogItem[]>('/catalog/items', { query: { q: r.item.productCode, limit: '5', onHand: 'sale', ...(id ? { priceBookId: id } : {}) } }).catch(() => []);
        const it = found.find((x) => x.id === r.item.id);
        return it ? { ...r, item: { ...r.item, retailPrice: it.retailPrice, onHand: it.onHand, inStock: it.inStock } } : r;
      }),
    );
  const pickBook = async (id: string) => {
    setBookId(id);
    // Đổi bảng giá: lấy lại giá cho các dòng đã chọn.
    setExtras(await freshRows(extras, id));
  };
  // W51 (tiêu chí 2.13): khách thuộc nhóm có bảng giá riêng → tự chọn bảng đó (máy chủ cũng tự áp khi không chọn bảng).
  const custGroup = cust?.groupName ?? '';
  useEffect(() => {
    if (!custGroup || bookId) return;
    const b = books.data?.find((x) => x.usable && x.customerGroups?.includes(custGroup));
    if (b) void pickBook(b.id);
  }, [custGroup, books.data]);
  const [giftRows, setGiftRows] = useState<ExtraRow[]>([]);
  const [docs, setDocs] = useState<{ ref: string; name: string }[]>([]);
  const [dueDate, setDueDate] = useState('');
  const [pays, setPays] = useState<PayRow[]>([]);
  const [inst, setInst] = useState<InstallmentDraft>(noInstallment);
  const [key, setKey] = useState<string>(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [lastSale, setLastSale] = useState<string | null>(null);

  const all = cars.data ?? [];
  const stockOf = (code: string) => (stock.data ?? []).filter((x) => x.productCode === code);
  // W26 (anh dặn): điền Loại xe hoặc Màu xe là đã lọc; điền cả hai thì khoanh vùng hẹp hơn.
  const fits = (it: CatalogItem) => (!model || modelOf(it) === model) && (!color || carInfo(it).color === color);
  const candidates = all.filter(fits);
  const models = [...new Set(all.filter((x) => !color || carInfo(x).color === color).map(modelOf))].sort((a, b) => {
    const n = (m: string) => all.filter((x) => modelOf(x) === m).reduce((s, x) => s + stockOf(x.productCode).length, 0);
    return Number(n(b) > 0) - Number(n(a) > 0) || a.localeCompare(b);
  });
  const colors = [...new Set(all.filter((x) => !model || modelOf(x) === model).map((x) => carInfo(x).color).filter(Boolean))].sort();
  const colorStock = (c: string) => all.filter((x) => (!model || modelOf(x) === model) && carInfo(x).color === c).reduce((s, x) => s + stockOf(x.productCode).length, 0);
  const car = all.find((x) => x.id === carId) ?? (model && color && candidates.length === 1 ? candidates[0]! : null);
  const vinList = (model || color ? candidates : all).flatMap((x) => stockOf(x.productCode)).filter((x) => !car || x.productCode === car.productCode);
  const stockCar = vin ? (stock.data ?? []).find((x) => x.vin === vin) : undefined;
  const vinItem = stockCar && all.find((x) => x.productCode === stockCar.productCode);
  const programs = useApi<VfProgram[]>(car ? '/vehicle-sales/vf-programs' : null, car ? { productCode: car.productCode } : undefined);
  const selling = car ? 'vehicle' : 'goods';
  // W49 (anh dặn sau khi thử iPhone): trong Bán xe chọn luôn Bán phụ tùng (ẩn phần xe, chỉ bán đồ) hoặc sang lập phiếu Bảo hành.
  const [partsOnly, setPartsOnly] = useState(false);

  const preset = useRef(false);
  useEffect(() => {
    const code = q.get('product');
    if (preset.current || !code || !cars.data) return;
    preset.current = true;
    const it = cars.data.find((x) => x.productCode === code);
    if (it) (setModel(modelOf(it)), setModelQ(modelOf(it)), setColor(carInfo(it).color), setCarId(it.id));
  }, [q, cars.data]);

  // W46: từ màn Tìm xe bấm "Bán xe này" (?vin=): chọn sẵn số khung, hiện loại xe + màu.
  const presetVin = useRef(false);
  useEffect(() => {
    const v = q.get('vin');
    if (presetVin.current || !v || !cars.data || !stock.data) return;
    presetVin.current = true;
    if (stock.data.some((x) => x.vin === v)) pickVin(v);
    else setVinQ(v);
  }, [q, cars.data, stock.data]);

  const pickModel = (text: string) => {
    setModelQ(text);
    const m = models.find((x) => x.toLowerCase() === text.trim().toLowerCase()) ?? '';
    if (m !== model) (setModel(m), setCarId(''), setVin(''), setVinQ(''), setVfCode(''));
  };
  const pickColor = (c: string) => (setColor(c), setCarId(''), setVin(''), setVinQ(''), setVfCode(''));
  const pickVin = (v: string) => {
    setVin(v);
    setVinQ(v);
    const s = (stock.data ?? []).find((x) => x.vin === v);
    const it = s && all.find((x) => x.productCode === s.productCode);
    if (it) {
      setModel(modelOf(it));
      setModelQ(modelOf(it));
      setColor(carInfo(it).color);
      if (it.id !== car?.id) (setCarId(it.id), setVfCode(''));
    }
  };
  /** W46: gõ đủ số khung (hoặc 5 số cuối trở lên mà chỉ khớp một xe) là chọn xe đó, hiện loại xe + màu. */
  const typeVin = (text: string) => {
    setVinQ(text);
    const t = text.trim().toUpperCase();
    const list = stock.data ?? [];
    const tail = t.length >= 5 ? list.filter((x) => x.vin.toUpperCase().endsWith(t)) : [];
    const hit = list.find((x) => x.vin.toUpperCase() === t) ?? (tail.length === 1 ? tail[0] : undefined);
    if (hit) pickVin(hit.vin);
    else if (vin) setVin('');
  };
  // W46: số khung gõ vào không có trong kho chi nhánh: tra thẻ xe để vẫn báo loại xe + màu.
  const vinTyped = vinQ.trim().toUpperCase();
  const lookVin = !vin && vinTyped.length === 17 ? vinTyped : '';
  const vinCard = useApi<SerialCardLite>(lookVin ? `/inventory/serials/${encodeURIComponent(lookVin)}` : null);
  const clearCar = () => (setModel(''), setModelQ(''), setColor(''), setCarId(''), setVin(''), setVinQ(''), setVfCode(''));

  const vfProgram = car ? ((programs.data ?? []).find((x) => x.code === vfCode) ?? null) : null;
  const vfDisc = vfProgram ? BigInt(vfProgram.amount) : 0n;
  const buy = !!car && service === 'Mua pin';
  const carPrice = BigInt(car?.retailPrice ?? '0');
  const batPrice = buy ? BigInt(battery?.retailPrice ?? '0') : 0n;
  const extrasGross = extras.reduce((a, r) => a + grossOf(r.item.retailPrice, r.qty), 0n);
  const extrasDisc = extras.reduce((a, r) => a + BigInt(r.discount || '0'), 0n);
  const gross = carPrice + batPrice + extrasGross;
  const shopDisc = BigInt(discount || '0') + extrasDisc;
  const disc = vfDisc + shopDisc;
  const total = gross > disc ? gross - disc : 0n;
  const paidNow = BigInt(sumMoney(pays.map((p) => p.amount)) || '0');
  // W47: trả góp: phần đơn vị trả góp trả không phải khách còn thiếu.
  const financed = car && inst.on ? BigInt(inst.amount || '0') : 0n;
  const left = total > paidNow + financed ? total - paidNow - financed : 0n;
  const installmentOk = !inst.on || (!!inst.financeCompanyId && financed > 0n && financed + paidNow <= total);
  const missingPrice = extras.some((r) => !r.item.retailPrice) || (!!car && !car.retailPrice);
  const draftOk = !!draft.name.trim() && (selling === 'goods' || draft.phone.replace(/\D/g, '').length >= 9);
  const hasCustomer = !!cust || (adding && draftOk);

  const addTo = (set: typeof setExtras) => (it: CatalogItem) => set((rs) => (rs.some((r) => r.item.id === it.id) ? rs.map((r) => (r.item.id === it.id ? { ...r, qty: String((Number(r.qty) || 0) + 1) } : r)) : [...rs, { item: it, qty: '1', discount: '' }]));

  const reset = () => {
    clearCar();
    setSeller('');
    setCust(null);
    setDraft(emptyForm());
    setAdding(false);
    setExtras([]);
    setGiftRows([]);
    setDocs([]);
    setPays([]);
    setInst(noInstallment());
    setDiscount('');
    setDueDate('');
    setKey(crypto.randomUUID());
    setDraftId(null);
    setStep('pick');
  };

  // W49: Lưu tạm / mở lại đơn đang làm dở (trên máy này, chưa ghi sổ).
  const snap = (): SaleSnap => ({ seller, cust, draft, adding, model, modelQ, color, carId, vin, vinQ, vfCode, battery, service, discount, extras, giftRows, docs, bookId, dueDate, inst, partsOnly, key });
  const itemCount = extras.reduce((a, r) => a + (Number(r.qty) || 0), 0) + (car ? 1 : 0);
  const hasCart = !!car || extras.length > 0 || giftRows.length > 0;
  // W51 (tiêu chí 5.5): đơn đang nhập tự lưu trên máy (mỗi người, mỗi chi nhánh một bản), lỡ tải lại trang thì mở lại được.
  const autoId = `tu-luu-${user?.id ?? ''}-${branch?.branchId ?? ''}`;
  const [autoFound, setAutoFound] = useState<SaleDraft<SaleSnap> | null>(() => (listDrafts(branch?.branchId, user?.id) as SaleDraft<SaleSnap>[]).find((d) => d.id === autoId) ?? null);
  useEffect(() => {
    if (autoFound) return; // chưa trả lời "mở lại / bỏ" thì không ghi đè bản tự lưu cũ
    const t = setTimeout(() => {
      if (!hasCart) removeDraft(autoId, user?.id);
      else saveDraft<SaleSnap>({ id: autoId, branchId: branch?.branchId ?? '', userId: user?.id, title: 'Đơn đang làm dở (tự lưu)', total: total.toString(), count: itemCount, data: snap() });
    }, 800);
    return () => clearTimeout(t);
    // snap() đọc mọi ô của đơn: lưu lại khi giỏ, khách, giá, tiền thay đổi.
  }, [hasCart, total, extras, giftRows, cust, draft, carId, vin, discount, bookId, seller, inst, docs, autoFound]);
  const saveTemp = () => {
    const name = cust?.name ?? (adding ? draft.name : '') ?? '';
    const what = car ? `${modelOf(car)} ${carInfo(car).color}`.trim() : extras.map((r) => r.item.name).slice(0, 2).join(', ');
    saveDraft<SaleSnap>({ ...(draftId && draftId !== autoId ? { id: draftId } : {}), branchId: branch?.branchId ?? '', userId: user?.id, title: what ? `${name || 'Khách lẻ'}: ${what}` : name || 'Khách lẻ', total: total.toString(), count: itemCount, data: snap() });
    reset();
    setDrafts(listDrafts(branch?.branchId, user?.id) as SaleDraft<SaleSnap>[]);
    setDone('Đã lưu tạm đơn. Mở lại ở nút "Đơn lưu tạm".');
  };
  const openDraft = (d: SaleDraft<SaleSnap>) => {
    const x = d.data;
    reset();
    (setSeller(x.seller), setCust(x.cust), setDraft(x.draft), setAdding(x.adding), setModel(x.model), setModelQ(x.modelQ), setColor(x.color), setCarId(x.carId), setVin(x.vin), setVinQ(x.vinQ), setVfCode(x.vfCode));
    (setBattery(x.battery), setService(x.service), setDiscount(x.discount), setExtras(x.extras), setGiftRows(x.giftRows), setDocs(x.docs), setBookId(x.bookId), setDueDate(x.dueDate), setInst(x.inst), setPartsOnly(x.partsOnly));
    if (x.key) setKey(x.key);
    setDraftId(d.id);
    setDraftsOpen(false);
    setDone(null);
    // Kiểm tra 14/12 (QA lỗi 7): đơn lưu tạm giữ giá lúc lưu (đến 3 ngày trước): mở lại thì lấy giá, tồn, công nợ khách hiện hành,
    // để tổng trên màn và số tiền điền sẵn / mã QR khớp số máy chủ tính.
    void freshRows(x.extras, x.bookId).then(setExtras);
    void freshRows(x.giftRows, '').then(setGiftRows);
    if (x.battery) void freshRows([{ item: x.battery, qty: '1', discount: '' }], '').then(([b]) => b && setBattery(b.item));
    if (x.cust) void api<Customer>(`/customers/${encodeURIComponent(x.cust.id)}`).then(setCust, () => undefined);
  };
  const dropDraft = (id: string) => (removeDraft(id, user?.id), setDrafts(listDrafts(branch?.branchId, user?.id) as SaleDraft<SaleSnap>[]));
  // W49: bấm X (điện thoại) khi đơn dở thì hỏi Lưu tạm, như KiotViet.
  const guardRef = useRef({ hasCart, saveTemp });
  guardRef.current = { hasCart, saveTemp };
  useEffect(() => setLeaveGuard({ dirty: () => guardRef.current.hasCart, save: () => guardRef.current.saveTemp() }), []);
  // QA 14/12 vòng 2 (lỗi 9): quay lại sửa giỏ rồi vào Thanh toán lần nữa: số tự điền lần trước đổi theo tổng mới.
  const autoPay = useRef<string | null>(null);
  const goPay = () => {
    // Bán đồ: vào màn thanh toán điền sẵn khách trả đủ tiền mặt (như KiotViet), sửa lại được.
    const auto = pays.length === 1 && pays[0]!.method === 'cash' && pays[0]!.amount === autoPay.current;
    if (!car && (pays.length === 0 || auto) && total > 0n) {
      setPays([{ method: 'cash', amount: total.toString() }]);
      autoPay.current = total.toString();
    }
    setStep('pay');
  };

  const submit = async (approvalId?: string) => {
    setBusy(true);
    setErr(null);
    setDone(null);
    try {
      let c = cust;
      if (!c && adding && draftOk) {
        // Kiểm tra 14/12 (QA lỗi 10): rớt mạng sau khi máy chủ đã tạo khách: dùng lại khách vừa tạo (createCustomerOnce).
        c = await createCustomerOnce(draft);
        setCust(c);
        setAdding(false);
      }
      if (car) {
        if (!c) throw new Error('Bán xe phải có khách: tìm khách cũ hoặc thêm khách mới.');
        if (inst.on && !inst.financeCompanyId) throw new Error('Trả góp: chọn đơn vị trả góp.');
        if (inst.on && financed <= 0n) throw new Error('Trả góp: gõ số tiền đơn vị trả góp trả.');
        const r = await api<{ sale: { id: string } }>('/vehicle-sales', {
          body: {
            customerId: c.id,
            productCode: car.productCode,
            model: modelOf(car),
            color: carInfo(car).color || color || undefined,
            vin: vin || undefined,
            vfProgramCode: vfCode || undefined,
            batteryService: service,
            batteryProductCode: buy ? battery?.productCode : undefined,
            discount: discount || undefined,
            dueDate: dueDate || undefined,
            payments: pays,
            installment: installmentBody(inst),
            extras: [
              ...extras.map((r) => ({ kind: 'accessory', productCode: r.item.productCode, qty: baseQtyOf(r.qty, factorOf(r)), discount: r.discount || undefined })),
              ...giftRows.map((r) => ({ kind: 'gift', productCode: r.item.productCode, qty: r.qty })),
            ],
            attachments: docs,
            priceBookId: bookId || undefined,
            sellerId: seller || undefined,
            approvalId,
          },
          idempotencyKey: key,
        });
        if (draftId) dropDraft(draftId);
        navigate(`/sales/vehicles/${r.sale.id}`);
        return;
      }
      // Bán đồ: giảm giá cửa hàng chia lần lượt vào các dòng (hóa đơn bán đồ giảm theo dòng).
      let rest = BigInt(discount || '0');
      const lines = extras.map((r) => {
        const g = grossOf(r.item.retailPrice, baseQtyOf(r.qty, factorOf(r)));
        const own = BigInt(r.discount || '0');
        const extra = rest > g - own ? (g - own > 0n ? g - own : 0n) : rest;
        rest -= extra;
        const d = own + extra;
        return { productCode: r.item.productCode, qty: r.qty, ...(d > 0n ? { discount: d.toString() } : {}), ...(r.unit ? { unit: r.unit } : {}) };
      });
      const sold = await api<{ sale?: { id: string } }>('/pos/sales', { body: { warehouseId: w.main!.id, customerId: c?.id, lines, payments: pays, priceBookId: bookId || undefined, sellerId: seller || undefined, approvalId }, idempotencyKey: key });
      setLastSale(sold?.sale?.id ?? null);
      if (draftId) dropDraft(draftId);
      reset();
      setDone(`Đã bán đồ ${fmtMoney(total.toString())} cho ${c?.name ?? 'khách lẻ'}. Xem ở mục Hóa đơn.`);
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };

  const rowsEditor = (rows: ExtraRow[], set: typeof setExtras, gift: boolean) =>
    rows.length > 0 && (
      <table className="mini cart">
        <thead>
          <tr>
            <th>{gift ? 'Quà tặng' : 'Hàng bán'}</th>
            <th className="num">SL</th>
            {!gift && <th className="num">Đơn giá</th>}
            {!gift && <th className="num">Giảm</th>}
            {!gift && <th className="num">Thành tiền</th>}
            <th />
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.item.id}>
              <td>
                {r.item.name}
                <div className="small muted">
                  {r.item.productCode} · {r.item.onHand === undefined && r.item.inStock !== undefined ? (r.item.inStock ? 'còn hàng' : 'hết hàng') : `tồn ${fmtQty(r.item.onHand ?? '0')}`}
                </div>
                {!gift && selling === 'goods' && !!r.item.units?.length && (
                  <select aria-label={`Đơn vị ${r.item.productCode}`} value={r.unit ?? ''} onChange={(e) => set((rs) => rs.map((x) => (x.item.id === r.item.id ? { ...x, unit: e.target.value || undefined } : x)))}>
                    <option value="">{r.item.uom || 'Đơn vị gốc'}</option>
                    {r.item.units.map((u) => (
                      <option key={u.unit} value={u.unit}>
                        {u.unit} ({fmtQty(u.factor)} {r.item.uom || 'đơn vị'})
                      </option>
                    ))}
                  </select>
                )}
              </td>
              <td className="num">
                <div className="qty-step">
                  <button type="button" aria-label={`Bớt ${r.item.productCode}`} onClick={() => set((rs) => rs.map((x) => (x.item.id === r.item.id ? { ...x, qty: String(Math.max(1, (Number(x.qty) || 1) - 1)) } : x)))}>
                    −
                  </button>
                  <Input aria-label={`Số lượng ${r.item.productCode}`} inputMode="numeric" value={r.qty} style={{ width: 52, textAlign: 'center' }} onChange={(e) => set((rs) => rs.map((x) => (x.item.id === r.item.id ? { ...x, qty: e.target.value.replace(/\D/g, '') } : x)))} />
                  <button type="button" aria-label={`Thêm ${r.item.productCode}`} onClick={() => set((rs) => rs.map((x) => (x.item.id === r.item.id ? { ...x, qty: String((Number(x.qty) || 0) + 1) } : x)))}>
                    +
                  </button>
                </div>
              </td>
              {!gift && <td className="num">{r.item.retailPrice ? fmtMoney(grossOf(r.item.retailPrice, factorOf(r) ?? '1').toString()) : <span className="error">chưa có giá</span>}</td>}
              {!gift && (
                <td className="num" style={{ width: 120 }}>
                  <MoneyInput label={`Giảm ${r.item.productCode}`} value={r.discount} disabled={!can('pos.edit_discount')} title={can('pos.edit_discount') ? '' : 'Vai trò của bạn không được giảm giá'} onChange={(v) => set((rs) => rs.map((x) => (x.item.id === r.item.id ? { ...x, discount: v } : x)))} />
                </td>
              )}
              {!gift && <td className="num">{fmtMoney(lineAmount(r).toString())}</td>}
              <td>
                <button type="button" className="x-btn" aria-label={`Bỏ ${r.item.productCode}`} onClick={() => set((rs) => rs.filter((x) => x.item.id !== r.item.id))}>
                  ×
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    );

  const custName = cust?.name ?? (adding ? draft.name : '');
  const goodsOk = selling === 'goods' && extras.length > 0 && !missingRef(pays) && !missingPrice && (hasCustomer || paidNow === total) && paidNow <= total && !!w.main;
  const vehicleOk = selling === 'vehicle' && hasCustomer && !(buy && !battery) && !missingRef(pays) && !missingPrice;

  return (
    <Page
      title={partsOnly ? 'Bán phụ tùng' : 'Bán xe'}
      actions={
        <ModeSwitch
          label="Bán gì"
          current={partsOnly ? 'parts' : 'car'}
          onPick={(k) => {
            if (k === 'parts') clearCar();
            setPartsOnly(k === 'parts');
          }}
          modes={[
            { key: 'car', label: 'Bán xe' },
            { key: 'parts', label: 'Phụ tùng' },
            { key: 'warranty', label: 'Bảo hành', path: '/workshop/new/bao-hanh', perm: 'ro.create' },
          ]}
        />
      }
    >
      <ErrorBox error={err} />
      {done && (
        <Notice tone="ok">
          {done} {lastSale && <PrintLink kind="goods" id={lastSale} />}
        </Notice>
      )}
      <AskApproval error={err} onApproved={(id) => void submit(id)} />
      {autoFound && step === 'pick' && (
        <Notice tone="warn">
          Có đơn đang làm dở lúc {fmtDateTime(autoFound.at)} chưa xong (trang bị tải lại).{' '}
          <Button kind="secondary" onClick={() => (openDraft(autoFound), setAutoFound(null))}>
            Mở lại
          </Button>{' '}
          <Button kind="ghost" onClick={() => (removeDraft(autoId, user?.id), setAutoFound(null), setDrafts(listDrafts(branch?.branchId, user?.id) as SaleDraft<SaleSnap>[]))}>
            Bỏ đơn này
          </Button>
        </Notice>
      )}
      {drafts.length > 0 && step === 'pick' && (
        <button type="button" className="drafts-chip" onClick={() => setDraftsOpen(true)}>
          Đơn lưu tạm <span className="pick-bar__count">{drafts.length}</span>
        </button>
      )}
      {draftsOpen && (
        <Modal title="Đơn lưu tạm" note="Đơn làm dở lưu trên máy này (giữ 3 ngày). Mở đơn thì đơn đang làm được thay bằng đơn đã lưu." onClose={() => setDraftsOpen(false)}>
          <div className="glist">
            {drafts.map((d) => (
              <div key={d.id} className="glist-row">
                <div className="glist-main">
                  <strong>{d.title}</strong>
                  <span className="glist-sub">
                    {d.count} món, lưu {fmtDateTime(d.at)}
                  </span>
                </div>
                <span className="glist-value">{fmtMoney(d.total)}</span>
                <Button kind="danger" onClick={() => dropDraft(d.id)}>
                  Xóa
                </Button>
                <Button kind="secondary" onClick={() => openDraft(d)}>
                  Mở
                </Button>
              </div>
            ))}
          </div>
        </Modal>
      )}
      <div className={`sale-grid step-${step}`}>
        <div className="sale-main">
          <Fold title="Khách hàng" icon={<UserRound size={20} aria-hidden />} summary={custName || (car ? 'Chưa chọn khách (bán xe phải có khách)' : 'Khách lẻ')} open={openCust} onToggle={() => setOpenCust((o) => !o)}>
            <h2 className="fold-title">Khách hàng</h2>
            <CustomerBox cust={cust} setCust={setCust} draft={draft} setDraft={setDraft} adding={adding} setAdding={setAdding} needCustomer={selling === 'vehicle'} pendingQr={pendingQr} clearQr={() => setPendingQr(null)} />
            {cust && selling === 'vehicle' && !cust.idNo && <Notice tone="warn">Khách chưa có số CCCD: chốt đơn được, nhưng phải bổ sung CCCD trước khi khai VinFast.</Notice>}
          </Fold>

          {!partsOnly && (
          <Fold title="Xe" icon={<Bike size={20} aria-hidden />} summary={car ? `${modelOf(car)} màu ${carInfo(car).color || color || 'chưa rõ'}${vin ? `, khung …${vin.slice(-6)}` : ''}` : 'Chọn loại xe, màu, số khung'} open={openCar} onToggle={() => setOpenCar((o) => !o)}>
            <div className="row fold-title">
              <h2 style={{ flex: 1 }}>Xe</h2>
              {(model || color || vin) && (
                <Button kind="ghost" onClick={clearCar}>
                  Bỏ chọn xe (chỉ bán đồ)
                </Button>
              )}
            </div>
            <div className="car-grid">
              <Field label="Loại xe">
                <Input aria-label="Loại xe" list="dong-xe" placeholder="VD: Evo" value={modelQ} onChange={(e) => pickModel(e.target.value)} />
                <datalist id="dong-xe">
                  {models.map((m) => (
                    <option key={m} value={m} />
                  ))}
                </datalist>
              </Field>
              <Field label="Màu xe">
                <Select aria-label="Màu xe" value={color} onChange={(e) => pickColor(e.target.value)}>
                  <option value="">{colors.length ? 'Tất cả màu' : 'Chưa có màu'}</option>
                  {colors.map((c) => (
                    <option key={c} value={c} style={{ color: colorOf(c)?.text }}>
                      {c} · {colorStock(c) ? `còn ${colorStock(c)} xe` : 'hết xe'}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={`Số khung (Kho xe · ${vinList.length} xe)`}>
                {/* W46 (anh dặn): gõ / quét số khung là hiện luôn loại xe và màu xe; danh sách gợi ý theo loại, màu đã chọn. */}
                <Input aria-label="Số khung" list="so-khung" className="input mono" placeholder={vinList.length ? 'Gõ hoặc chọn số khung' : car ? 'Hết xe: đặt trước, ghép khi xe về' : 'Gõ số khung'} value={vinQ} onChange={(e) => typeVin(e.target.value)} />
                <datalist id="so-khung">
                  {vinList.map((x) => {
                    const it = all.find((y) => y.productCode === x.productCode);
                    return <option key={x.vin} value={x.vin} label={it ? `${modelOf(it)} · ${x.color || carInfo(it).color}` : x.productCode} />;
                  })}
                </datalist>
              </Field>
            </div>
            {vin && stockCar && (
              <div className="vin-hit" role="status" aria-label="Xe theo số khung">
                <span className="small muted">Số khung {vin}</span>
                <strong>
                  {vinItem ? modelOf(vinItem) : stockCar.productCode} · <CarColor name={stockCar.color || (vinItem && carInfo(vinItem).color) || 'chưa rõ màu'} />
                </strong>
              </div>
            )}
            {!vin && vinTyped && (
              <p className="small muted" role="status">
                {vinCard.data?.card
                  ? `Số khung ${vinTyped}: ${vinCard.data.card.model || vinCard.data.card.productCode} · ${vinCard.data.card.color || 'chưa rõ màu'}. Xe này không còn trong kho chi nhánh để bán (đã bán, đã ghép đơn hoặc đang ở chi nhánh khác).`
                  : lookVin && vinCard.loading
                    ? 'Đang tìm số khung…'
                    : lookVin
                      ? `Không tìm thấy số khung ${vinTyped}.`
                      : 'Gõ đủ 17 ký tự số khung, hoặc 5 số cuối trở lên.'}
              </p>
            )}
            {model && color && candidates.length > 1 && (
              <Field label="Phiên bản">
                <Select aria-label="Phiên bản" value={car?.id ?? ''} onChange={(e) => (setCarId(e.target.value), setVin(''), setVinQ(''), setVfCode(''))}>
                  <option value="">Chọn phiên bản</option>
                  {candidates.map((x) => (
                    <option key={x.id} value={x.id}>
                      {carInfo(x).trim ? `Bản ${carInfo(x).trim}` : x.productCode} · {stockOf(x.productCode).length ? `còn ${stockOf(x.productCode).length} xe` : 'hết xe'}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
            <ErrorBox error={stock.error ?? cars.error} />
            {car ? (
              <div className="vf-name">
                <div>
                  <span className="small muted">Tên trên VinFast</span>
                  <strong className="mono">{car.dmsName || car.productCode}</strong>
                </div>
                <div>
                  <span className="small muted">Giá gốc VinFast</span>
                  <strong>{car.retailPrice ? fmtMoney(car.retailPrice) : 'chưa có giá'}</strong>
                </div>
                {stockCar && (
                  <div>
                    <span className="small muted">Số máy · Số pin</span>
                    <strong className="mono">
                      {stockCar.engineNo ?? '—'} · {stockCar.batterySerial ?? '—'}
                    </strong>
                  </div>
                )}
              </div>
            ) : (
              <p className="small muted">Bán xe: chọn loại xe và màu (hoặc chọn thẳng số khung). Không chọn xe thì hóa đơn này là bán đồ.</p>
            )}
            {car && (
              <div className="row">
                <span className="field-label">Pin</span>
                {BATTERY_SERVICES.map((s) => (
                  <button key={s} type="button" className={`chip${service === s ? ' on' : ''}`} onClick={() => setService(s)}>
                    {s}
                  </button>
                ))}
              </div>
            )}
            {buy && <ItemPick kind="battery" label="Pin mua kèm" value={battery} onChange={setBattery} />}
          </Fold>
          )}

          <section className="card stack">
            <h2>{car ? 'Hàng bán kèm' : 'Hàng bán'}</h2>
            {!!books.data?.some((b) => b.usable) && (
              <label className="row small">
                Bảng giá
                <select aria-label="Bảng giá" value={bookId} disabled={!can('pos.edit_price')} title={can('pos.edit_price') ? '' : 'Vai trò của bạn không được đổi bảng giá'} onChange={(e) => void pickBook(e.target.value)}>
                  <option value="">Bảng giá chung</option>
                  {books.data.filter((b) => b.usable).map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <StockSearch label="Tìm hàng bán" placeholder="Tìm phụ tùng, phụ kiện, mũ, áo mưa…" kinds="part,accessory,external" onHand="sale" bookId={bookId || undefined} onPick={addTo(setExtras)} />
            {rowsEditor(extras, setExtras, false)}
          </section>

          {!partsOnly && (
          <section className={`card stack sale-gifts${car ? '' : ' is-off'}`} aria-disabled={!car}>
            <h2>Quà tặng {car ? '' : <span className="small muted">(chọn xe để tặng quà)</span>}</h2>
            <StockSearch label="Tìm quà tặng" placeholder="Tìm trong Kho quà tặng…" gift onHand="gift" onlyInStock disabled={!car} onPick={addTo(setGiftRows)} />
            {car && rowsEditor(giftRows, setGiftRows, true)}
          </section>
          )}

          {car && (
            <section className="card stack">
              <h2>Chương trình giảm giá VinFast</h2>
              {(programs.data ?? []).length === 0 ? (
                <p className="small muted">Xe này không có chương trình VinFast đang chạy (quản lý nhập ở Claim VinFast → Chính sách).</p>
              ) : (
                <div className="prog-list">
                  <label className={`prog${vfCode === '' ? ' on' : ''}`}>
                    <input type="radio" name="vf" checked={vfCode === ''} onChange={() => setVfCode('')} />
                    <span>Không áp chương trình</span>
                  </label>
                  {(programs.data ?? []).map((x) => (
                    <label key={x.code} className={`prog${vfCode === x.code ? ' on' : ''}`}>
                      <input type="radio" name="vf" checked={vfCode === x.code} onChange={() => setVfCode(x.code)} />
                      <span>
                        <strong>{x.name}</strong>
                        <span className="small muted">
                          {' '}
                          · giảm {fmtMoney(x.amount)}
                          {x.validTo ? ` · đến ${fmtDate(x.validTo)}` : ''}
                        </span>
                      </span>
                    </label>
                  ))}
                </div>
              )}
            </section>
          )}

          {car && (
            <section className="card stack">
              <h2>Tài liệu kèm theo</h2>
              <DocInput value={docs} onChange={setDocs} onCccd={setPendingQr} />
            </section>
          )}
        </div>

        <aside className="sale-pay card">
          <PayHead onBack={() => setStep('pick')} count={itemCount + giftRows.length} due={total} dueLabel={car ? 'Thành tiền' : 'Khách cần trả'}>
            {car && <PayItem name={`${modelOf(car)} màu ${carInfo(car).color || 'chưa rõ'}${vin ? `, khung ${vin}` : ''}`} amount={carPrice} />}
            {buy && battery && <PayItem name={battery.name} amount={batPrice} />}
            {extras.map((r) => (
              <PayItem key={r.item.id} name={r.item.name} qty={r.qty} amount={lineAmount(r)} />
            ))}
            {giftRows.map((r) => (
              <PayItem key={r.item.id} name={`Quà: ${r.item.name}`} qty={r.qty} amount={0n} />
            ))}
          </PayHead>
          <div className="row small muted">
            <span title="Người tạo đơn (tài khoản đang đăng nhập)">Người tạo: {user?.username}</span>
            <span className="spacer" />
            <span>{fmtDateTime(new Date())}</span>
          </div>
          <label className="row small" style={{ gap: 8 }}>
            <span className="muted">Người bán</span>
            <Select aria-label="Người bán" value={seller} disabled={!can('pos.edit_seller')} title={can('pos.edit_seller') ? '' : 'Vai trò của bạn không được đổi người bán'} onChange={(e) => setSeller(e.target.value)} style={{ flex: 1 }}>
              <option value="">{(sellers.data ?? []).find((x) => x.id === user?.id)?.name ?? user?.username} (tôi)</option>
              {(sellers.data ?? [])
                .filter((x) => x.id !== user?.id)
                .map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
            </Select>
          </label>
          <div className="pay-cust">
            <span className="small muted">{car ? 'Đơn bán xe · Khách' : 'Hóa đơn bán đồ · Khách'}</span>
            <strong>{custName || (car ? 'Chưa chọn khách' : 'Khách lẻ')}</strong>
          </div>
          <table className="pay-table">
            <tbody>
              {car && (
                <tr>
                  <td>Giá xe (giá gốc VinFast)</td>
                  <td className="num">{fmtMoney(carPrice.toString())}</td>
                </tr>
              )}
              {buy && (
                <tr>
                  <td>Pin mua kèm</td>
                  <td className="num">{fmtMoney(batPrice.toString())}</td>
                </tr>
              )}
              {/* Cẩm nang: bán đồ thì "Tiền hàng" trùng "Tổng tiền hàng", bỏ. */}
              {car && (
                <tr>
                  <td>
                    Hàng bán kèm
                    {extras.length ? ` (${extras.length})` : ''}
                  </td>
                  <td className="num">{fmtMoney(extrasGross.toString())}</td>
                </tr>
              )}
              {giftRows.length > 0 && (
                <tr>
                  <td>Quà tặng ({giftRows.reduce((a, r) => a + (Number(r.qty) || 0), 0)} món)</td>
                  <td className="num">0</td>
                </tr>
              )}
              <tr className="pay-strong">
                <td>{car ? 'Giá bán (xe + đồ kèm)' : 'Tổng tiền hàng'}</td>
                <td className="num">{fmtMoney(gross.toString())}</td>
              </tr>
              {car && (
                <tr>
                  <td>Giảm giá VinFast</td>
                  <td className="num">{vfDisc ? `−${fmtMoney(vfDisc.toString())}` : '0'}</td>
                </tr>
              )}
              <tr>
                <td>
                  Giảm giá cửa hàng
                  <div style={{ marginTop: 4 }}>
                    <MoneyInput label="Giảm giá cửa hàng" value={discount} disabled={!can('pos.edit_discount')} title={can('pos.edit_discount') ? '' : 'Vai trò của bạn không được giảm giá'} onChange={setDiscount} />
                  </div>
                  {extrasDisc > 0n && <span className="small muted">+ giảm trên từng dòng {fmtMoney(extrasDisc.toString())}</span>}
                </td>
                <td className="num">{shopDisc ? `−${fmtMoney(shopDisc.toString())}` : '0'}</td>
              </tr>
              <tr className="pay-total">
                <td>{car ? 'Thành tiền' : 'Khách cần trả'}</td>
                <td className="num">{fmtMoney(total.toString())}</td>
              </tr>
            </tbody>
          </table>
          {/* W48 (anh hỏi "sao không có trả góp"): ô Cách trả luôn hiện; chưa chọn xe thì mờ, kèm câu nhắc chọn xe trước. */}
          {!partsOnly && <InstallmentBox value={car ? inst : { ...inst, on: false }} onChange={setInst} rest={total > paidNow ? total - paidNow : 0n} disabled={!car} hint={car ? undefined : 'Trả góp: chọn xe ở ô Xe trước, rồi tick Trả góp ở đây.'} />}
          <div className="stack">
            <span className="field-label">{inst.on && car ? 'Khách trả trước' : 'Phương thức thanh toán'}</span>
            <PaymentsInput tabs value={pays} onChange={setPays} customerId={cust?.id} due={(total > financed ? total - financed : 0n).toString()} qrNote={`${car ? 'Mua xe' : 'Mua hang'} ${custName}`} />
          </div>
          <table className="pay-table">
            <tbody>
              <tr>
                <td>Khách đưa</td>
                <td className="num">{fmtMoney(paidNow.toString())}</td>
              </tr>
              {financed > 0n && (
                <tr>
                  <td>Đơn vị trả góp trả (ghi vào công nợ đơn vị trả góp khi giao xe)</td>
                  <td className="num">{fmtMoney(financed.toString())}</td>
                </tr>
              )}
              <tr className="pay-strong">
                <td>{paidNow + financed > total ? (financed > 0n ? 'Vượt thành tiền: giảm số tiền trả góp' : 'Thừa (trả lại khách)') : car ? 'Khách còn phải trả (thu khi giao xe)' : 'Còn nợ'}</td>
                <td className="num">{fmtMoney((paidNow + financed > total ? paidNow + financed - total : left).toString())}</td>
              </tr>
            </tbody>
          </table>
          {car && left > 0n && (
            <Field label="Hẹn trả đủ, nhận xe">
              <Input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
            </Field>
          )}
          {!car && paidNow > total && <Notice tone="warn">Bán đồ: ghi đúng số khách trả cho hóa đơn, tiền thừa trả lại khách ngoài phần mềm.</Notice>}
          {!car && left > 0n && !hasCustomer && extras.length > 0 && <Notice tone="warn">Khách lẻ phải trả đủ. Khách nợ thì chọn hoặc thêm khách.</Notice>}

          {car && (
            <div className="vf-box">
              <strong>Khai lên VinFast</strong>
              <dl>
                <dt>Khách</dt>
                <dd>{custName || '—'}</dd>
                <dt>CCCD</dt>
                <dd>{(cust?.idNo ?? draft.idNo) || <span className="error">chưa có</span>}</dd>
                <dt>Phiên bản</dt>
                <dd className="mono">{car.dmsName || car.productCode}</dd>
                <dt>Số khung</dt>
                <dd className="mono">{vin || 'ghép khi xe về'}</dd>
                <dt>Giá bán xe</dt>
                <dd>
                  <strong>{fmtMoney((carPrice + batPrice).toString())}</strong>
                  <span className="small muted"> (giá cố định, chưa trừ giảm giá)</span>
                </dd>
                {vfProgram && (
                  <>
                    <dt>Chương trình</dt>
                    <dd>{vfProgram.name}</dd>
                  </>
                )}
              </dl>
            </div>
          )}

          {missingPrice && <Notice tone="warn">Có mã chưa có giá bán: báo quản lý đặt giá trong Hàng hóa.</Notice>}
          {car ? (
            <div className="pay-actions m-actbar">
              <Button kind="ghost" disabled={busy} onClick={saveTemp}>
                Lưu tạm
              </Button>
              <Button kind="secondary" busy={busy} disabled={!vehicleOk || !installmentOk || paidNow + financed >= total} onClick={() => submit()}>
                Lưu đơn cọc
              </Button>
              <Button busy={busy} disabled={!vehicleOk || !installmentOk || paidNow + financed !== total} onClick={() => submit()}>
                Thanh toán
              </Button>
            </div>
          ) : (
            <div className="pay-actions m-actbar">
              <Button kind="ghost" onClick={reset}>
                Làm lại
              </Button>
              <Button kind="ghost" disabled={busy || !hasCart} onClick={saveTemp}>
                Lưu tạm
              </Button>
              <Button busy={busy} disabled={!goodsOk} onClick={() => submit()}>
                Thanh toán
              </Button>
            </div>
          )}
          <p className="small muted">{car ? (inst.on ? 'Trả góp: khách trả đủ phần trả trước thì bấm Thanh toán; phần đơn vị trả góp trả theo dõi ở Kế toán → Công nợ trả góp.' : 'Khách trả đủ thì bấm Thanh toán; trả một phần là tiền cọc, bấm Lưu đơn cọc.') : 'Hóa đơn bán đồ ghi vào mục Hóa đơn, hàng xuất từ Kho phụ tùng (hết thì Kho quà tặng).'}</p>
        </aside>
      </div>
      {/* W49: điện thoại — bước 1: thanh dưới Tổng tiền hàng + Lưu tạm / Thanh toán (sang màn thanh toán riêng). */}
      <PickBar step={step} count={itemCount} total={total} label={car ? 'Đơn xe' : 'Tổng tiền hàng'} onSave={saveTemp} saveDisabled={!hasCart} onPay={goPay} payDisabled={!hasCart} />
    </Page>
  );
}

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

/** W47: đổi trả thẳng ↔ trả góp, đơn vị, số tiền trên đơn chưa giao (VD ngân hàng duyệt vay khác dự kiến). */
function ChangeInstallment({ sale, busy, run }: { sale: VehicleSale; busy: boolean; run: (label: string, f: () => Promise<unknown>) => Promise<boolean> }) {
  const init = (): InstallmentDraft => ({ on: sale.paymentMode === 'installment', financeCompanyId: sale.financeCompanyId ?? '', amount: sale.paymentMode === 'installment' ? (sale.financeAmount ?? '') : '', contractNo: sale.financeContractNo ?? '' });
  const [d, setD] = useState<InstallmentDraft>(init);
  const [editing, setEditing] = useState(false);
  const rest = BigInt(sale.total) - BigInt(sale.paid);
  if (!editing)
    return (
      <div className="card row">
        <span>{sale.paymentMode === 'installment' ? `Đơn trả góp qua ${sale.financeCompanyName ?? ''}.` : 'Đơn trả thẳng.'}</span>
        <Button kind="secondary" onClick={() => (setD(init()), setEditing(true))}>
          Đổi cách trả
        </Button>
      </div>
    );
  return (
    <div className="card stack">
      <h2>Đổi cách trả</h2>
      <InstallmentBox value={d} onChange={setD} rest={rest > 0n ? rest : 0n} />
      <div className="row">
        <Button kind="secondary" onClick={() => setEditing(false)}>
          Bỏ qua
        </Button>
        <Button
          busy={busy}
          disabled={d.on && (!d.financeCompanyId || !d.amount || BigInt(d.amount) <= 0n)}
          onClick={async () => {
            if (await run('Đã đổi cách trả.', () => api(`/vehicle-sales/${sale.id}/installment`, { body: { installment: installmentBody(d) ?? null } }))) setEditing(false);
          }}
        >
          Lưu
        </Button>
      </div>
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
  const run = async (label: string | ((r: unknown) => string), f: () => Promise<unknown>) => {
    setBusy(true);
    setErr(null);
    setOk(null);
    try {
      const r = await f();
      setOk(typeof label === 'function' ? label(r) : label);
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
    <Page title={`Đơn xe: ${s.customerName}`} actions={<><PrintLink kind="vehicle" id={s.id} /> <Link to="/sales/vehicles">← Danh sách</Link></>}>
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
          {s.paymentMode === 'installment' && (
            <>
              <span>Trả góp</span>
              <span>
                {s.financeCompanyName} trả <strong>{fmtMoney(s.financeAmount ?? '0')}</strong>
                {s.financeContractNo ? ` · HĐ ${s.financeContractNo}` : ''}
                {s.status === 'delivered' ? ` · đã về ${fmtMoney(s.financeCollected ?? '0')}` : ' · ghi công nợ khi giao xe'}
              </span>
            </>
          )}
          <span>{s.paymentMode === 'installment' ? 'Khách còn phải trả' : 'Còn thu'}</span>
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

      {open && can('vehicle_sale.collect') && s.due !== '0' && (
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

      {open && can('vehicle_sale.update') && <ChangeInstallment sale={s} busy={busy} run={run} />}

      {s.status === 'ordered' && can('vehicle_sale.update') && (
        <div className="card stack">
          <h2>Ghép số khung</h2>
          <VinPick sale={s} onPick={(vin) => void run(`Đã ghép xe ${vin}.`, () => api(`/vehicle-sales/${s.id}/vin`, { body: { vin } }))} />
          <ScanInput mode="vin" continuous={false} label="Hoặc quét số khung" onScan={(vin) => run(`Đã ghép xe ${vin}.`, () => api(`/vehicle-sales/${s.id}/vin`, { body: { vin } }))} />
        </div>
      )}

      {s.status === 'vin_matched' && !s.pendingApproval && <Deliver sale={s} onDone={() => (setOk('Đã giao xe, xuất kho.'), reload())} />}

      {open && can('vehicle_sale.cancel') && (
        <details className="card">
          <summary className="danger">Hủy đơn</summary>
          <div className="stack">
            <Textarea placeholder="Lý do hủy" value={reason} onChange={(e) => setReason(e.target.value)} />
            <label className="row">
              <input type="checkbox" checked={refund} onChange={(e) => setRefund(e.target.checked)} /> Trả lại tiền đã thu cho khách (tới {fmtMoney(s.paid)}; phần trả bằng tiền cọc cũ / trả nợ giữ ở tiền cọc của khách)
            </label>
            <Button kind="danger" busy={busy} disabled={!reason.trim()} onClick={() =>
                // W43 (Gemini G3): báo đúng số đã hoàn và số còn giữ ở tiền cọc của khách (tiền cọc cũ / trả nợ trước khi nhận lại xe).
                run((r) => {
                  const x = r as { refunded?: string; keptAsDeposit?: string } | null;
                  if (!refund || !x) return 'Đã hủy đơn.';
                  const kept = x.keptAsDeposit && x.keptAsDeposit !== '0' ? ` Còn ${fmtMoney(x.keptAsDeposit)} giữ ở tiền cọc của khách: trả khách bằng phiếu chi "Trả lại tiền cọc" ở Sổ quỹ.` : '';
                  return `Đã hủy đơn, đã hoàn ${fmtMoney(x.refunded ?? '0')}.${kept}`;
                }, async () => {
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

      {s.status === 'delivered' && can('vehicle_sale.cancel') && (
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
