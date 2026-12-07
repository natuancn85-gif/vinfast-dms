/**
 * Bán xe (T08 / QT-04): danh sách đơn, chốt đơn khi khách ngồi tại bàn (quét CCCD), chi tiết đơn:
 * bảng chép sang DMS, thu thêm, ghép số khung, duyệt ưu đãi, giao xe (checklist + chữ ký), hủy.
 */
import type { DmsFieldKey } from '@vin/shared';
import { useEffect, useRef, useState } from 'react';
import { CopySheet } from '../components/CopySheet';
import { CustomerPicker, type Customer } from '../components/CustomerPicker';
import { PhotoInput } from '../components/Photos';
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

export function NewVehicleSale() {
  const [q] = useState(() => queryOf(currentPath()));
  const [cust, setCust] = useState<Customer | null>(null);
  useEffect(() => {
    const id = q.get('customer');
    if (id) void api<Customer>(`/customers/${encodeURIComponent(id)}`).then(setCust, () => undefined);
  }, [q]);
  const [car, setCar] = useState<CatalogItem | null>(null);
  const [battery, setBattery] = useState<CatalogItem | null>(null);
  const [color, setColor] = useState('');
  const [service, setService] = useState(BATTERY_SERVICES[0]!);
  const [discount, setDiscount] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [pays, setPays] = useState<PayRow[]>([]);
  const [key] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const est = (BigInt(car?.retailPrice ?? '0') + BigInt(battery?.retailPrice ?? '0') - BigInt(discount || '0')).toString();

  const submit = async (approvalId?: string) => {
    if (!cust || !car) return;
    setBusy(true);
    setErr(null);
    try {
      const r = await api<{ sale: { id: string } }>('/vehicle-sales', {
        body: {
          customerId: cust.id,
          productCode: car.productCode,
          model: car.model ?? car.productCode,
          color: color || undefined,
          batteryService: service,
          batteryProductCode: battery?.productCode,
          discount: discount || undefined,
          dueDate: dueDate || undefined,
          payments: pays,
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

  return (
    <Page title="Chốt đơn bán xe">
      <ErrorBox error={err} />
      <AskApproval error={err} onApproved={(id) => void submit(id)} />
      <div className="card stack">
        <h2>1. Khách</h2>
        <CustomerPicker value={cust} onChange={setCust} requireIdCard />
      </div>
      <div className="card stack">
        <h2>2. Xe và pin</h2>
        <ItemPick kind="vehicle" label="Mã xe" value={car} onChange={setCar} preset={q.get('product') ?? undefined} />
        <Field label="Màu">
          <Input value={color} onChange={(e) => setColor(e.target.value)} placeholder="Như trên DMS" />
        </Field>
        <Field label="Dịch vụ pin">
          <Input list="battery-services" value={service} onChange={(e) => setService(e.target.value)} />
          <datalist id="battery-services">
            {BATTERY_SERVICES.map((s) => (
              <option key={s} value={s} />
            ))}
          </datalist>
        </Field>
        <ItemPick kind="battery" label="Pin bán kèm (xe MAX mua pin)" value={battery} onChange={setBattery} />
      </div>
      <div className="card stack">
        <h2>3. Tiền</h2>
        <Field label="Ưu đãi của đại lý" hint="Vượt ngưỡng thì đơn chờ quản lý duyệt, chưa giao xe được.">
          <MoneyInput label="Ưu đãi" value={discount} onChange={setDiscount} />
        </Field>
        <p className="total">
          Tổng (tạm tính theo giá hôm nay): <strong>{fmtMoney(est)}</strong>
        </p>
        <Field label="Cọc / thu luôn">
          <PaymentsInput value={pays} onChange={setPays} customerId={cust?.id} />
        </Field>
        <Field label="Hẹn trả đủ, nhận xe">
          <Input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
        </Field>
      </div>
      <Button busy={busy} disabled={!cust || !car || !service.trim() || missingRef(pays)} onClick={() => submit()}>
        Chốt đơn
      </Button>
      {!cust?.idNo && cust && <Notice tone="warn">Khách chưa có số CCCD: DMS bắt buộc, quét CCCD trước khi chép.</Notice>}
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
          <span>{s.vin ?? '—'}</span>
          <span>Tổng</span>
          <span>{fmtMoney(s.total)}</span>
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
          <PaymentsInput value={pays} onChange={setPays} customerId={s.customerId} />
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
          <ScanInput mode="vin" continuous={false} label="Quét số khung xe giao cho khách" onScan={(vin) => run(`Đã ghép xe ${vin}.`, () => api(`/vehicle-sales/${s.id}/vin`, { body: { vin } }))} />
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
