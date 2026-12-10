/**
 * Xưởng (T10 / QT-06): tiếp nhận xe (quét số khung / biển số), lập lệnh, sửa dòng, báo giá, khách đồng ý,
 * thủ kho xuất / nhận trả phụ tùng theo lệnh, KTV bắt đầu / xong việc (ảnh), đóng lệnh thu tiền, bảng chép DMS 2 lần ngồi.
 */
import { PAY_TYPE_LABEL, type DmsFieldKey, type PayType } from '@vin/shared';
import { useMemo, useState } from 'react';
import { CopySheet } from '../components/CopySheet';
import { CustomerPicker, type Customer } from '../components/CustomerPicker';
import { AskApproval } from '../components/AskApproval';
import { missingRef, MoneyInput, PaymentsInput, type PayRow } from '../components/Payments';
import { PhotoInput } from '../components/Photos';
import { CheckList, ChipPick, FilterGroup, ListLayout, SearchBar, TimeFilter, inTime, matchText, timeDefault, usePager } from '../components/ListKit';
import { ScanInput } from '../components/ScanInput';
import { Button, DataTable, ErrorBox, Field, Input, Loading, Notice, Page, Select, Textarea } from '../components/ui';
import { api } from '../lib/api';
import { fmtDate, fmtDateTime, fmtMoney, fmtQty } from '../lib/format';
import { Link, navigate } from '../lib/router';
import { useSession } from '../lib/session';
import { useApi } from '../lib/use-api';
import { useWarehouses, whLabel } from '../lib/warehouses';
import type { CatalogItem } from './Pos';

export type RoStatus = 'draft' | 'quoted' | 'in_progress' | 'done' | 'closed' | 'cancelled';
export const RO_STATUS: Record<RoStatus, string> = { draft: 'Nháp', quoted: 'Đã báo giá', in_progress: 'Đang làm', done: 'Đã xong', closed: 'Đã đóng', cancelled: 'Đã hủy' };

interface RoRow {
  id: string;
  roNo: string;
  vin: string;
  plateNo: string | null;
  status: RoStatus;
  serviceType: string | null;
  openedAt: string;
  promisedAt: string | null;
  customerTotal: string;
  debt: string;
  dmsRoNo: string | null;
}
export interface RoLine {
  id: string;
  lineNo: number;
  lineType: 'labor' | 'part';
  productCode: string;
  name: string;
  payType: PayType;
  qty: string;
  unitPrice: string;
  discount: string;
  amount: string;
  qtyIssued: string;
  qtyReturned: string;
}
interface RoView extends RoRow {
  customerId: string | null;
  odometer: number | null;
  note: string | null;
  paid: string;
  lines: RoLine[];
  moves: { id: string; kind: string; createdAt: string; lines: { productCode: string; qty: string }[] }[];
  tech: { id: string; action: 'start' | 'stop'; at: string; photos: string[] }[];
  partsMismatch: { productCode: string; used: string; issued: string }[];
  /** W20: phiên bản dòng lệnh lúc tải — gửi kèm khi lưu để không ghi đè dòng người khác vừa thêm. */
  linesVersion?: string;
  canClose: boolean;
}
interface Reception {
  vin: string;
  plateNo: string | null;
  customer: Customer | null;
  soldByUs: { deliveredAt: string | null } | null;
  history: { id: string; roNo: string; openedAt: string; status: RoStatus; odometer: number | null; serviceType: string | null }[];
  dmsHistory: { dmsRoNo: string; openedAt: string | null; dmsStatus: string | null; serviceType: string | null }[];
  lastOdometer: number | null;
  warranty: { status: 'valid' | 'expired' | 'unknown'; end: string | null; reason: string };
}
interface Template {
  code: string;
  name: string;
}
type CopyField = { key: DmsFieldKey; label: string; value: string };
interface RoCopy {
  title: string;
  head: CopyField[];
  lines: CopyField[][];
  totals?: CopyField[];
  hasWarranty?: boolean;
}
/** Dòng đang sửa (chuỗi như dto gửi lên). */
interface EditLine {
  lineType: 'labor' | 'part';
  productCode: string;
  name: string;
  qty: string;
  payType: PayType;
  unitPrice: string;
  discount: string;
  price: string | null;
}

export const WARRANTY_TEXT = { valid: 'Còn bảo hành', expired: 'Hết bảo hành', unknown: 'Chưa rõ hạn bảo hành' } as const;
const MONEY_KEYS = new Set<string>(['unitPrice', 'discount', 'totalAmount', 'laborAmountRequested', 'partsAmountRequested', 'totalRequested']);
// W44 vòng 2 (Gemini): tính theo phần nghìn rồi đổi lại, tránh 1.1 − 0.8 = 0.30000000000000004 (máy chủ chỉ nhận 3 số lẻ).
const milli = (v: string) => Math.round(Number(v || 0) * 1000);
/** W44 vòng 5 (Gemini): ô số lượng dòng lệnh chỉ một dấu chấm, tối đa 3 số lẻ ("1.2.3" không thành NaN). */
export const oneDot = (v: string) => {
  const [i = '', ...rest] = v.replace(/,/g, '.').replace(/[^\d.]/g, '').split('.');
  return rest.length ? `${i}.${rest.join('').slice(0, 3)}` : i;
};
const net = (l: { qtyIssued: string; qtyReturned: string }) => (milli(l.qtyIssued) - milli(l.qtyReturned)) / 1000;

// ---------------------------------------------------------------- danh sách + tiếp nhận

/** W31: danh sách lệnh như KiotViet: lọc trạng thái, loại việc, thời gian; tìm mọi trường; dòng tổng; nút "+ Tiếp nhận xe". */
export function Workshop() {
  const r = useApi<(RoRow & { customerName: string | null; customerPhone?: string | null; kind?: 'repair' | 'warranty'; warrantyAmount?: string; dmsWcNo?: string | null; dmsWcStatus?: string | null })[]>('/workshop/repair-orders', { all: '1' });
  const [text, setText] = useState('');
  const [kinds, setKinds] = useState<('repair' | 'warranty')[]>([]);
  const [sts, setSts] = useState<RoStatus[]>(['draft', 'quoted', 'in_progress', 'done', 'closed']);
  const [svc, setSvc] = useState<string[]>([]);
  const [debt, setDebt] = useState<'' | 'yes' | 'no'>('');
  const [time, setTime] = useState(timeDefault('month'));
  const all = r.data ?? [];
  const svcOpts = [...new Set(all.map((x) => x.serviceType ?? ''))].filter(Boolean).map((v) => [v, v] as const);
  const rows = all.filter(
    (x) =>
      (!sts.length || sts.includes(x.status)) &&
      (!kinds.length || kinds.includes(x.kind ?? 'repair')) &&
      (!svc.length || svc.includes(x.serviceType ?? '')) &&
      (!debt || (debt === 'yes') === Number(x.debt) > 0) &&
      inTime(x.openedAt, time) &&
      matchText(text, [x.roNo, x.vin, x.plateNo, x.customerName, x.customerPhone, x.serviceType, x.dmsRoNo, x.dmsWcNo, x.kind === 'warranty' ? 'bảo hành' : 'sửa chữa']),
  );
  const total = rows.reduce((a, x) => a + BigInt(x.customerTotal || '0'), 0n);
  const debtSum = rows.reduce((a, x) => a + BigInt(x.debt || '0'), 0n);
  const wtySum = rows.reduce((a, x) => a + BigInt(x.warrantyAmount || '0'), 0n);
  const { view, pager } = usePager(rows, 'lệnh', JSON.stringify([text, sts, kinds, svc, debt, time]));
  return (
    <Page title="Sửa chữa, bảo hành">
      <ListLayout
        filters={
          <>
            <FilterGroup title="Loại lệnh">
              <CheckList
                options={
                  [
                    ['repair', 'Sửa chữa'],
                    ['warranty', 'Bảo hành'],
                  ] as const
                }
                value={kinds}
                onChange={setKinds}
              />
            </FilterGroup>
            <FilterGroup title="Trạng thái">
              <CheckList options={Object.entries(RO_STATUS) as [RoStatus, string][]} value={sts} onChange={setSts} />
            </FilterGroup>
            <FilterGroup title="Thời gian">
              <TimeFilter value={time} onChange={setTime} />
            </FilterGroup>
            <FilterGroup title="Loại việc">{svcOpts.length ? <CheckList options={svcOpts} value={svc} onChange={setSvc} /> : <span className="small muted">Chưa có</span>}</FilterGroup>
            <FilterGroup title="Khách còn nợ">
              <ChipPick
                options={
                  [
                    ['', 'Tất cả'],
                    ['yes', 'Còn nợ'],
                    ['no', 'Đã trả đủ'],
                  ] as const
                }
                value={debt}
                onChange={setDebt}
              />
            </FilterGroup>
            <Button kind="ghost" onClick={() => (setSts([]), setKinds([]), setSvc([]), setDebt(''), setText(''), setTime(timeDefault('month')))}>
              Bỏ hết lọc
            </Button>
          </>
        }
        search={<SearchBar label="Tìm lệnh" placeholder="Theo số lệnh, số khung, biển số, tên, SĐT khách, số LSC, số ĐXBH…" value={text} onChange={setText} />}
        actions={
          <>
            <Link to="/workshop/new/sua-chua" className="btn btn-primary">
              + Sửa chữa
            </Link>
            <Link to="/workshop/new/bao-hanh" className="btn btn-primary">
              + Bảo hành
            </Link>
            <Link to="/warranty" className="btn btn-secondary">
              Tra hạn bảo hành, hồ sơ ĐXBH
            </Link>
          </>
        }
      >
        <ErrorBox error={r.error} onRetry={r.reload} />
        {r.loading && !r.data && <Loading />}
        {r.data && (
          <div className="inv-table card">
            <table className="table">
              <thead>
                <tr>
                  <th>Số lệnh</th>
                  <th>Loại</th>
                  <th>Ngày nhận xe</th>
                  <th>Khách hàng</th>
                  <th>Xe</th>
                  <th>Việc</th>
                  <th>Hẹn trả</th>
                  <th className="num">Khách trả</th>
                  <th className="num">Còn nợ</th>
                  <th className="num">VinFast trả (BH)</th>
                  <th>Trạng thái</th>
                  <th>LSC DMS</th>
                  <th>ĐXBH DMS</th>
                </tr>
              </thead>
              <tbody>
                <tr className="inv-total">
                  <td>{rows.length} lệnh</td>
                  <td colSpan={6} />
                  <td className="num">{fmtMoney(total.toString())}</td>
                  <td className="num">{fmtMoney(debtSum.toString())}</td>
                  <td className="num">{fmtMoney(wtySum.toString())}</td>
                  <td colSpan={3} />
                </tr>
                {view.length === 0 && (
                  <tr>
                    <td colSpan={13} className="muted">
                      Không có lệnh nào khớp điều kiện tìm.
                    </td>
                  </tr>
                )}
                {view.map((x) => (
                  <tr key={x.id} className="clickable" onClick={() => navigate(`/workshop/${x.id}`)}>
                    <td className="mono">
                      <strong>{x.roNo}</strong>
                    </td>
                    <td>{x.kind === 'warranty' ? <span className="tag tag-ok">Bảo hành</span> : 'Sửa chữa'}</td>
                    <td>{fmtDateTime(x.openedAt)}</td>
                    <td>{x.customerName ?? ''}</td>
                    <td className="mono">{x.plateNo ?? x.vin}</td>
                    <td>{x.serviceType ?? ''}</td>
                    <td>{x.promisedAt ? fmtDateTime(x.promisedAt) : ''}</td>
                    <td className="num">{fmtMoney(x.customerTotal)}</td>
                    <td className="num">{Number(x.debt) > 0 ? fmtMoney(x.debt) : ''}</td>
                    <td className="num">{Number(x.warrantyAmount ?? 0) > 0 ? fmtMoney(x.warrantyAmount!) : ''}</td>
                    <td>{RO_STATUS[x.status]}</td>
                    <td className="mono">{x.dmsRoNo ?? <span className="muted">chưa thấy</span>}</td>
                    <td className="small">
                      {x.dmsWcNo ? (
                        <Link to={`/warranty/${x.id}`} onClick={(e) => e.stopPropagation()}>
                          {x.dmsWcNo}
                          {x.dmsWcStatus ? ` · ${x.dmsWcStatus}` : ''}
                        </Link>
                      ) : x.kind === 'warranty' ? (
                        <Link to={`/warranty/${x.id}`} onClick={(e) => e.stopPropagation()}>
                          Hồ sơ ĐXBH
                        </Link>
                      ) : (
                        ''
                      )}
                    </td>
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

export function NewRepairOrder() {
  const [rec, setRec] = useState<Reception | null>(null);
  const [cust, setCust] = useState<Customer | null>(null);
  const [plate, setPlate] = useState('');
  const [odo, setOdo] = useState('');
  const [service, setService] = useState('');
  const [tpl, setTpl] = useState('');
  const [promised, setPromised] = useState('');
  const [note, setNote] = useState('');
  const [key] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const tpls = useApi<Template[]>('/workshop/templates');

  const lookup = async (q: string) => {
    setErr(null);
    try {
      const r = await api<Reception>('/workshop/reception', { query: { q } });
      setRec(r);
      setCust(r.customer);
      setPlate(r.plateNo ?? '');
    } catch (e) {
      setErr(e as Error);
    }
  };
  const create = async (approvalId?: string) => {
    if (!rec || !cust) return;
    setBusy(true);
    setErr(null);
    try {
      const r = await api<{ ro: { id: string } }>('/workshop/repair-orders', {
        body: {
          vin: rec.vin,
          plateNo: plate || undefined,
          customerId: cust.id,
          odometer: odo ? Number(odo) : undefined,
          serviceType: service || undefined,
          templateCode: tpl || undefined,
          promisedAt: promised ? new Date(promised).toISOString() : undefined,
          note: note || undefined,
          lines: [],
          approvalId,
        },
        idempotencyKey: key,
      });
      navigate(`/workshop/${r.ro.id}`);
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Page title="Tiếp nhận xe" actions={<Link to="/workshop">← Danh sách</Link>}>
      <ErrorBox error={err} />
      <AskApproval error={err} onApproved={(id) => void create(id)} />
      <div className="card stack">
        <ScanInput mode="raw" continuous={false} label="Quét số khung hoặc gõ biển số" onScan={lookup} />
      </div>
      {rec && (
        <>
          <div className="card stack">
            <h2>
              {rec.vin}
              {rec.plateNo ? ` · ${rec.plateNo}` : ''}
            </h2>
            {rec.customer ? (
              <div className="vf-name">
                <div>
                  <span className="small muted">Chủ xe</span>
                  <strong>{rec.customer.name}</strong>
                </div>
                <div>
                  <span className="small muted">Điện thoại</span>
                  <strong>{rec.customer.phone ?? '—'}</strong>
                </div>
                {rec.customer.address && (
                  <div>
                    <span className="small muted">Địa chỉ</span>
                    <strong>{rec.customer.address}</strong>
                  </div>
                )}
              </div>
            ) : (
              <p className="small muted">Chưa thấy chủ xe trong phần mềm: chọn hoặc thêm khách ở dưới.</p>
            )}
            <Notice tone={rec.warranty.status === 'valid' ? 'ok' : 'warn'}>
              {WARRANTY_TEXT[rec.warranty.status]}
              {rec.warranty.end ? ` đến ${fmtDate(rec.warranty.end)}` : ''}
              {rec.warranty.reason ? `: ${rec.warranty.reason}` : ''}
              {rec.soldByUs ? '. Xe cửa hàng mình bán.' : ''}
            </Notice>
            {rec.lastOdometer !== null && <span>Km lần trước: {rec.lastOdometer.toLocaleString('vi-VN')}</span>}
            {(rec.history.length > 0 || rec.dmsHistory.length > 0) && (
              <details open>
                <summary>Lịch sử sửa ({rec.history.length} trên PM, {rec.dmsHistory.length} trên DMS)</summary>
                <ul>
                  {rec.history.map((h) => (
                    <li key={h.id}>
                      <Link to={`/workshop/${h.id}`}>{h.roNo}</Link> · {fmtDate(h.openedAt)} · {h.serviceType ?? ''} · {RO_STATUS[h.status]}
                    </li>
                  ))}
                  {rec.dmsHistory.map((h) => (
                    <li key={h.dmsRoNo}>
                      DMS {h.dmsRoNo} · {fmtDate(h.openedAt)} · {h.serviceType ?? ''} · {h.dmsStatus ?? ''}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>
          <div className="card stack">
            <h2>Khách</h2>
            <CustomerPicker value={cust} onChange={setCust} />
            <Field label="Biển số">
              <Input value={plate} onChange={(e) => setPlate(e.target.value.toUpperCase())} />
            </Field>
            <Field label="Số km hiện tại">
              <Input inputMode="numeric" value={odo} onChange={(e) => setOdo(e.target.value.replace(/\D/g, ''))} />
            </Field>
            <Field label="Loại dịch vụ">
              <Input value={service} onChange={(e) => setService(e.target.value)} placeholder="Như trên DMS (bảo dưỡng, sửa chữa…)" />
            </Field>
            <Field label="Gói mẫu (thêm sẵn dòng)">
              <Select value={tpl} onChange={(e) => setTpl(e.target.value)}>
                <option value="">Không dùng gói</option>
                {tpls.data?.map((t) => (
                  <option key={t.code} value={t.code}>
                    {t.code} · {t.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Hẹn trả xe">
              <Input type="datetime-local" value={promised} onChange={(e) => setPromised(e.target.value)} />
            </Field>
            <Textarea placeholder="Khách báo bệnh / ghi chú" value={note} onChange={(e) => setNote(e.target.value)} />
            <Button busy={busy} disabled={!cust} onClick={() => create()}>
              Lập lệnh
            </Button>
          </div>
        </>
      )}
    </Page>
  );
}

// ---------------------------------------------------------------- chi tiết lệnh

function ItemFinder({ onPick }: { onPick: (it: CatalogItem) => void }) {
  const [q, setQ] = useState('');
  const [kind, setKind] = useState<'part' | 'labor'>('part');
  const [list, setList] = useState<CatalogItem[] | null>(null);
  const [err, setErr] = useState<Error | null>(null);
  const find = async () => {
    setErr(null);
    try {
      // W26: phụ tùng lấy từ Kho phụ tùng của chi nhánh: hiện tồn để thợ biết còn hàng không.
      setList(await api<CatalogItem[]>('/catalog/items', { query: { q, ...(kind === 'part' ? { kinds: 'part,accessory,battery', onHand: 'main' } : { kind }) } }));
    } catch (e) {
      setErr(e as Error);
    }
  };
  return (
    <div className="stack">
      <div className="row">
        <Select aria-label="Loại dòng" value={kind} onChange={(e) => setKind(e.target.value as 'part' | 'labor')} style={{ width: 'auto' }}>
          <option value="part">Phụ tùng</option>
          <option value="labor">Công việc</option>
        </Select>
        <Input placeholder="Mã hoặc tên" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && find()} style={{ flex: 1 }} />
        <Button kind="secondary" onClick={find}>
          Tìm
        </Button>
      </div>
      <ErrorBox error={err} />
      {list && (
        <ul className="pick-list">
          {list.length === 0 && <li className="muted">Không thấy mã nào.</li>}
          {list.map((it) => (
            <li key={it.id}>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => {
                  onPick(it);
                  setList(null);
                  setQ('');
                }}
              >
                <strong>{it.productCode}</strong> {it.name} · {it.retailPrice ? fmtMoney(it.retailPrice) : 'chưa có giá'}
                {it.onHand !== undefined && <span className={Number(it.onHand) > 0 ? 'ok' : 'error'}> · tồn {it.onHand.replace(/\.0+$/, '')}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function LinesEditor({ ro, onSaved }: { ro: RoView; onSaved: () => void }) {
  const [rows, setRows] = useState<EditLine[]>(() =>
    ro.lines.map((l) => ({ lineType: l.lineType, productCode: l.productCode, name: l.name, qty: l.qty, payType: l.payType, unitPrice: l.unitPrice, discount: l.discount === '0' ? '' : l.discount, price: l.unitPrice })),
  );
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const patch = (i: number, p: Partial<EditLine>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...p } : r)));
  const save = async (approvalId?: string) => {
    setBusy(true);
    setErr(null);
    try {
      await api(`/workshop/repair-orders/${ro.id}/lines`, {
        method: 'PUT',
        body: {
          lines: rows.map((r) => ({
            lineType: r.lineType,
            productCode: r.productCode,
            qty: r.qty || '0',
            payType: r.payType,
            unitPrice: r.lineType === 'labor' && r.unitPrice ? r.unitPrice : undefined,
            discount: r.discount || undefined,
          })),
          approvalId,
          baseVersion: ro.linesVersion,
        },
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
      <h2>Dòng lệnh</h2>
      {rows.map((r, i) => (
        <div key={`${r.productCode}-${i}`} className="ro-line">
          <span className="small">{r.lineType === 'labor' ? 'Công việc' : 'Phụ tùng'}</span>
          <span>
            <strong>{r.productCode}</strong> <span className="small muted">{r.name}</span>
          </span>
          <Input aria-label={`Số lượng ${r.productCode}`} inputMode="decimal" value={r.qty} onChange={(e) => patch(i, { qty: oneDot(e.target.value) })} />
          <Select aria-label={`Phân loại TT ${r.productCode}`} value={r.payType} onChange={(e) => patch(i, { payType: e.target.value as PayType })}>
            {Object.entries(PAY_TYPE_LABEL).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </Select>
          {r.lineType === 'labor' && !r.price ? <MoneyInput label={`Đơn giá ${r.productCode}`} value={r.unitPrice} onChange={(v) => patch(i, { unitPrice: v })} /> : <span className="num">{fmtMoney(r.price)}</span>}
          <MoneyInput label={`Giảm ${r.productCode}`} value={r.discount} onChange={(v) => patch(i, { discount: v })} />
          <Button kind="ghost" aria-label={`Bỏ ${r.productCode}`} onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}>
            ✕
          </Button>
        </div>
      ))}
      <ItemFinder
        onPick={(it) =>
          setRows((rs) => [...rs, { lineType: it.kind === 'labor' ? 'labor' : 'part', productCode: it.productCode, name: it.name, qty: '1', payType: 'customer', unitPrice: '', discount: '', price: it.retailPrice }])
        }
      />
      <ErrorBox error={err} />
      <AskApproval error={err} onApproved={(id) => void save(id)} />
      <Button busy={busy} onClick={() => save()}>
        Lưu dòng lệnh
      </Button>
    </div>
  );
}

function PartsMove({ ro, kind, onDone }: { ro: RoView; kind: 'issue' | 'return'; onDone: (msg: string) => void }) {
  const w = useWarehouses();
  const [wh, setWh] = useState('');
  const parts = ro.lines.filter((l) => l.lineType === 'part');
  const [qty, setQty] = useState<Record<string, string>>(() =>
    Object.fromEntries(parts.map((l) => [l.productCode, kind === 'issue' ? String(Math.max(0, milli(l.qty) - Math.round(net(l) * 1000)) / 1000) : ''])),
  );
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const whId = wh || w.main?.id || '';
  const lines = Object.entries(qty)
    .filter(([, q]) => Number(q) > 0)
    .map(([productCode, q]) => ({ productCode, qty: q }));
  const go = async () => {
    setBusy(true);
    setErr(null);
    try {
      await api(`/workshop/repair-orders/${ro.id}/${kind}`, { body: { warehouseId: whId, lines }, idempotencyKey: key });
      setKey(crypto.randomUUID());
      onDone(kind === 'issue' ? 'Đã xuất phụ tùng theo lệnh.' : 'Đã nhận phụ tùng trả về kho.');
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };
  if (!parts.length) return null;
  return (
    <div className="card stack">
      <h2>{kind === 'issue' ? 'Xuất phụ tùng' : 'Trả phụ tùng thừa'}</h2>
      {w.mine.length > 1 && (
        <Select aria-label="Kho" value={whId} onChange={(e) => setWh(e.target.value)}>
          {w.mine.map((x) => (
            <option key={x.id} value={x.id}>
              {whLabel(x)}
            </option>
          ))}
        </Select>
      )}
      {parts.map((l) => (
        <div key={l.id} className="row">
          <span style={{ flex: 1 }}>
            <strong>{l.productCode}</strong> dùng {fmtQty(l.qty)}, đã xuất {fmtQty(String(net(l)))}
          </span>
          <Input aria-label={`${kind === 'issue' ? 'Xuất' : 'Trả'} ${l.productCode}`} inputMode="decimal" style={{ width: 80 }} value={qty[l.productCode] ?? ''} onChange={(e) => setQty({ ...qty, [l.productCode]: e.target.value.replace(/[^\d.]/g, '') })} />
        </div>
      ))}
      <ErrorBox error={err} />
      <Button busy={busy} disabled={!lines.length || !whId} onClick={go}>
        {kind === 'issue' ? `Xuất ${lines.length} dòng` : `Nhận trả ${lines.length} dòng`}
      </Button>
    </div>
  );
}

function RoCopySheet({ id, stage }: { id: string; stage: 'open' | 'return' }) {
  const r = useApi<RoCopy>(`/workshop/repair-orders/${id}/dms-copy`, { stage });
  if (r.error) return <ErrorBox error={r.error} />;
  if (!r.data) return null;
  const items = (fs: CopyField[]) => fs.map((f) => ({ field: f.key, value: f.value, display: MONEY_KEYS.has(f.key) && f.value ? fmtMoney(f.value) : undefined }));
  return (
    <details className="card" open={stage === 'open'}>
      <summary>{r.data.title}</summary>
      <CopySheet title="Thông tin xe" items={items(r.data.head)} />
      {r.data.lines.map((l, i) => (
        <CopySheet key={i} title={`Dòng ${i + 1}`} items={items(l)} />
      ))}
      {r.data.totals && <CopySheet title="Tổng" items={items(r.data.totals)} />}
      {r.data.hasWarranty && <Notice>Lệnh có dòng bảo hành: làm Đề xuất bảo hành ở màn Bảo hành.</Notice>}
    </details>
  );
}

export function RepairOrder({ id }: { id: string }) {
  const { can } = useSession();
  const r = useApi<RoView>(`/workshop/repair-orders/${id}`);
  const [pays, setPays] = useState<PayRow[]>([]);
  // W43 (Gemini H4): khóa mới mỗi khi trạng thái lệnh đổi (mở lại rồi đóng lại không dùng khóa của phiếu đã hủy).
  const closeKey = useMemo(() => crypto.randomUUID(), [r.data?.status]);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const ro = r.data;
  const reload = () => (r.reload(), setTick((t) => t + 1));
  const run = async (msg: string, f: () => Promise<unknown>) => {
    setBusy(true);
    setErr(null);
    setOk(null);
    try {
      await f();
      setOk(msg);
      reload();
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };
  if (!ro) return <Page title="Lệnh sửa chữa">{r.error ? <ErrorBox error={r.error} onRetry={r.reload} /> : <Loading />}</Page>;
  const manage = can('ro.update');
  const editable = manage && (ro.status === 'draft' || ro.status === 'quoted' || ro.status === 'in_progress');
  const post = (path: string, body?: unknown) => api(`/workshop/repair-orders/${ro.id}${path}`, { method: 'POST', body });
  const closeRo = (approvalId?: string) => run('Đã đóng lệnh, thu tiền vào ca.', () => api(`/workshop/repair-orders/${ro.id}/close`, { body: { payments: pays, approvalId }, idempotencyKey: closeKey }));

  return (
    <Page title={`Lệnh ${ro.roNo}`} actions={<Link to="/workshop">← Danh sách</Link>}>
      {ok && <Notice tone="ok">{ok}</Notice>}
      <ErrorBox error={err} />
      <AskApproval error={err} onApproved={(id) => void closeRo(id)} />
      <div className="card stack">
        <div className="status-steps">
          {(['draft', 'quoted', 'in_progress', 'done', 'closed'] as const).map((s) => (
            <span key={s} className={ro.status === s ? 'on' : undefined}>
              {RO_STATUS[s]}
            </span>
          ))}
          {ro.status === 'cancelled' && <span className="on">Đã hủy</span>}
        </div>
        <div className="kv">
          <span>Xe</span>
          <span>
            {ro.vin}
            {ro.plateNo ? ` · ${ro.plateNo}` : ''}
          </span>
          <span>Km</span>
          <span>{ro.odometer?.toLocaleString('vi-VN') ?? '—'}</span>
          <span>Dịch vụ</span>
          <span>{ro.serviceType ?? '—'}</span>
          <span>Hẹn trả</span>
          <span>{fmtDateTime(ro.promisedAt) || '—'}</span>
          <span>Khách trả</span>
          <strong>{fmtMoney(ro.customerTotal)}</strong>
          {ro.status === 'closed' && (
            <>
              <span>Đã thu</span>
              <span>{fmtMoney(ro.paid)}</span>
              <span>Khách nợ</span>
              <span>{fmtMoney(ro.debt)}</span>
            </>
          )}
          <span>LSC DMS</span>
          <span>{ro.dmsRoNo ?? 'Chưa thấy trên file DMS'}</span>
        </div>
        {ro.note && <p>{ro.note}</p>}
      </div>

      {editable ? (
        <LinesEditor key={`${tick}-${ro.lines.length}`} ro={ro} onSaved={() => (setOk('Đã lưu dòng lệnh.'), reload())} />
      ) : (
        <div className="card">
          <DataTable
            rows={ro.lines}
            rowKey={(l) => l.id}
            columns={[
              { key: 'c', label: 'Mã', render: (l) => l.productCode },
              { key: 'n', label: 'Tên', render: (l) => l.name },
              { key: 'q', label: 'SL', align: 'right', render: (l) => fmtQty(l.qty) },
              { key: 'p', label: 'Phân loại TT', render: (l) => PAY_TYPE_LABEL[l.payType] },
              { key: 'a', label: 'Thành tiền', align: 'right', render: (l) => fmtMoney(l.amount) },
            ]}
          />
        </div>
      )}

      {ro.partsMismatch.length > 0 && ro.status !== 'draft' && ro.status !== 'quoted' && (
        <Notice tone="warn">Phụ tùng chưa khớp: {ro.partsMismatch.map((m) => `${m.productCode} dùng ${fmtQty(m.used)}, đã xuất ${fmtQty(m.issued)}`).join('; ')}.</Notice>
      )}

      {manage && (ro.status === 'draft' || ro.status === 'quoted') && (
        <div className="row">
          <Button kind="secondary" busy={busy} onClick={() => run('Đã báo giá.', () => post('/quote'))}>
            Báo giá
          </Button>
          <Button busy={busy} disabled={!ro.lines.length} onClick={() => run('Khách đồng ý: lệnh chuyển sang Đang làm.', () => post('/release'))}>
            Khách đồng ý, cho làm
          </Button>
        </div>
      )}

      {ro.status === 'in_progress' && can('ro.parts') && (
        <>
          <PartsMove key={`i${tick}`} ro={ro} kind="issue" onDone={(m) => (setOk(m), reload())} />
          <PartsMove key={`r${tick}`} ro={ro} kind="return" onDone={(m) => (setOk(m), reload())} />
        </>
      )}

      {ro.status === 'in_progress' && manage && (
        <Button busy={busy} onClick={() => run('Đã xong việc, báo khách lấy xe.', () => post('/done'))}>
          Xong việc
        </Button>
      )}

      {(ro.status === 'in_progress' || ro.status === 'done') && can('ro.close') && (
        <div className="card stack">
          <h2>Đóng lệnh, thu tiền</h2>
          <p>
            Khách trả <strong>{fmtMoney(ro.customerTotal)}</strong>. Thu thiếu thì phần còn lại ghi khách nợ.
          </p>
          <PaymentsInput value={pays} onChange={setPays} customerId={ro.customerId} due={ro.customerTotal} />
          <Button busy={busy} disabled={!ro.canClose || missingRef(pays)} onClick={() => closeRo()}>
            Đóng lệnh
          </Button>
        </div>
      )}

      {manage && ro.status !== 'draft' && ro.status !== 'quoted' && ro.status !== 'cancelled' && <RoCopySheet key={`o${tick}`} id={ro.id} stage="open" />}
      {manage && (ro.status === 'done' || ro.status === 'closed') && <RoCopySheet key={`b${tick}`} id={ro.id} stage="return" />}

      {ro.tech.length > 0 && (
        <details className="card">
          <summary>KTV bấm ({ro.tech.length})</summary>
          <ul>
            {ro.tech.map((t) => (
              <li key={t.id}>
                {fmtDateTime(t.at)} · {t.action === 'start' ? 'Bắt đầu' : 'Xong'} · {t.photos.length} ảnh
              </li>
            ))}
          </ul>
        </details>
      )}

      {ro.status === 'closed' && can('ro.reopen') && (
        <details className="card">
          <summary>Mở lại lệnh đã đóng</summary>
          <div className="stack">
            <Notice tone="warn">Đảo chứng từ đóng lệnh; tiền khách đã trả giữ ở tiền cọc của khách, đóng lại thì chọn "Trừ tiền cọc". Hóa đơn điện tử đã xuất thì làm hóa đơn điều chỉnh riêng.</Notice>
            <Textarea placeholder="Lý do mở lại" value={reason} onChange={(e) => setReason(e.target.value)} />
            <Button kind="danger" busy={busy} disabled={reason.trim().length < 3} onClick={() => run('Đã mở lại lệnh.', () => api(`/workshop/repair-orders/${ro.id}/reopen`, { body: { reason }, idempotencyKey: crypto.randomUUID() }))}>
              Mở lại lệnh
            </Button>
          </div>
        </details>
      )}

      {can('ro.cancel') && ro.status !== 'closed' && ro.status !== 'cancelled' && (
        <details className="card">
          <summary>Hủy lệnh</summary>
          <div className="stack">
            <Textarea placeholder="Lý do hủy" value={reason} onChange={(e) => setReason(e.target.value)} />
            <Button kind="danger" busy={busy} disabled={!reason.trim()} onClick={() => run('Đã hủy lệnh.', () => post('/cancel', { reason }))}>
              Hủy lệnh
            </Button>
          </div>
        </details>
      )}
    </Page>
  );
}

// ---------------------------------------------------------------- KTV, thủ kho: lệnh đang làm

interface Job {
  id: string;
  roNo: string;
  vin: string;
  plateNo: string | null;
  serviceType: string | null;
  promisedAt: string | null;
  note: string | null;
  myLast: 'start' | 'stop' | null;
  lines: { id: string; lineType: 'labor' | 'part'; productCode: string; name: string; payType: PayType; qty: string; qtyIssued: string; qtyReturned: string }[];
}

function WarrantyPart({ roId, line, onDone }: { roId: string; line: Job['lines'][number]; onDone: () => void }) {
  const [oldSerial, setOld] = useState('');
  const [newSerial, setNew] = useState('');
  const [fault, setFault] = useState('');
  const [photos, setPhotos] = useState<string[]>([]);
  const [key] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const [ok, setOk] = useState(false);
  const go = async () => {
    setBusy(true);
    setErr(null);
    try {
      await api(`/workshop/repair-orders/${roId}/warranty-parts`, { body: { lineId: line.id, oldSerial, newSerial: newSerial || undefined, faultCode: fault, photos }, idempotencyKey: key });
      setOk(true);
      onDone();
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };
  if (ok) return <Notice tone="ok">Đã quét {line.productCode} cũ vào kho xác.</Notice>;
  return (
    <details className="card">
      <summary>Bảo hành: {line.productCode} cũ → kho xác</summary>
      <div className="stack">
        <ScanInput mode="raw" continuous={false} label="Số serial phụ tùng cũ" onScan={setOld} />
        {oldSerial && <span>Cũ: {oldSerial}</span>}
        <Input placeholder="Serial phụ tùng mới (nếu có)" value={newSerial} onChange={(e) => setNew(e.target.value)} />
        <Input placeholder="Mã lỗi" value={fault} onChange={(e) => setFault(e.target.value)} />
        <PhotoInput value={photos} onChange={setPhotos} max={6} label="Ảnh phụ tùng hỏng" />
        <ErrorBox error={err} />
        <Button busy={busy} disabled={!oldSerial || !fault.trim() || !photos.length} onClick={go}>
          Lưu
        </Button>
      </div>
    </details>
  );
}

function JobCard({ job, mode, onChange }: { job: Job; mode: 'tech' | 'parts'; onChange: () => void }) {
  const [photos, setPhotos] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const tech = async (action: 'start' | 'stop') => {
    setBusy(true);
    setErr(null);
    try {
      await api(`/workshop/repair-orders/${job.id}/tech`, { body: { action, photos } });
      setPhotos([]);
      onChange();
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="card stack">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <strong>{job.plateNo ?? job.vin}</strong>
        <Link to={`/workshop/${job.id}`}>{job.roNo}</Link>
      </div>
      <span className="small muted">
        {job.serviceType ?? ''}
        {job.promisedAt ? ` · hẹn ${fmtDateTime(job.promisedAt)}` : ''}
      </span>
      {job.note && <span>{job.note}</span>}
      <ul>
        {job.lines.map((l) => (
          <li key={l.id}>
            {l.productCode} {l.name} × {fmtQty(l.qty)}
            {l.lineType === 'part' ? ` (đã xuất ${fmtQty(String(net(l)))})` : ''}
            {l.payType !== 'customer' ? ` · ${PAY_TYPE_LABEL[l.payType]}` : ''}
          </li>
        ))}
      </ul>
      {mode === 'tech' && (
        <>
          {job.myLast === 'start' && <PhotoInput value={photos} onChange={setPhotos} max={6} label="Ảnh xe đã làm xong" />}
          <ErrorBox error={err} />
          {job.myLast === 'start' ? (
            <Button busy={busy} onClick={() => tech('stop')}>
              Xong việc của tôi
            </Button>
          ) : (
            <Button busy={busy} onClick={() => tech('start')}>
              Bắt đầu làm
            </Button>
          )}
          {job.lines
            .filter((l) => l.payType === 'warranty' && l.lineType === 'part')
            .map((l) => (
              <WarrantyPart key={l.id} roId={job.id} line={l} onDone={onChange} />
            ))}
        </>
      )}
      {mode === 'parts' && <Button onClick={() => navigate(`/workshop/${job.id}`)}>Xuất / nhận trả phụ tùng</Button>}
    </div>
  );
}

export function WorkshopJobs({ mode }: { mode: 'tech' | 'parts' }) {
  const r = useApi<Job[]>(mode === 'tech' ? '/workshop/tech/jobs' : '/workshop/parts/jobs');
  return (
    <Page title={mode === 'tech' ? 'KTV: việc của tôi' : 'Phụ tùng cho xưởng'}>
      <ErrorBox error={r.error} onRetry={r.reload} />
      {r.loading && !r.data && <Loading />}
      {r.data?.length === 0 && <p className="muted">Không có lệnh nào đang làm.</p>}
      <div className="stack">
        {r.data?.map((j) => (
          <JobCard key={j.id} job={j} mode={mode} onChange={r.reload} />
        ))}
      </div>
    </Page>
  );
}
