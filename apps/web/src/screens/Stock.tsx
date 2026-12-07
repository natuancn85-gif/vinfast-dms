/**
 * Kho (T04, T06): tồn theo kho (tìm mã, giá trị nếu có quyền xem giá vốn), thẻ xe/pin theo số khung,
 * đặt phụ tùng (gợi ý DMS + PM, lập phiếu, tải file đặt nhập DMS, theo dõi PO → POSO → DO), gợi ý đặt xe.
 */
import { useEffect, useState } from 'react';
import { CheckList, FilterGroup, ListLayout, SearchBar, TimeFilter, inTime, matchText, timeDefault, usePager } from '../components/ListKit';
import { ScanInput } from '../components/ScanInput';
import { Link, navigate } from '../lib/router';
import { Button, DataTable, ErrorBox, Input, Loading, Notice, Page, Select } from '../components/ui';
import { api, download } from '../lib/api';
import { fmtDate, fmtDateTime, fmtMoney, fmtQty } from '../lib/format';
import { useSession } from '../lib/session';
import { useApi } from '../lib/use-api';
import { DOC_TYPES } from '@vin/shared';
import { MAIN_KINDS, useWarehouses, WAREHOUSE_KIND, whLabel } from '../lib/warehouses';

interface StockRow {
  productCode: string;
  itemKind: string;
  qty: string;
  serials: string[];
  value?: string;
}
interface SerialCard {
  card: { serial: string; productCode: string; model: string | null; color: string | null; dmsDealerCode: string | null; dmsStatus: string | null } | null;
  inStock: { warehouseId: string; branchId: string } | null;
  history: { txnTime: string; docNo: string; docType: string; qty: string; warehouseId: string }[];
}
interface Suggestion {
  productCode: string;
  productName: string;
  dmsStock: number;
  pmStock: string;
  onOrder: number;
  waitingForRo: string;
  dmsSuggested: number;
  pmSuggested: number;
  qty: number;
  differs: boolean;
}
interface Order {
  id: string;
  status: 'draft' | 'exported' | 'matched' | 'cancelled';
  orderType: 'reserve' | 'urgent';
  dmsRoNo: string | null;
  dmsPoNo: string | null;
  desiredDate: string | null;
  createdAt: string;
  exportedAt: string | null;
  lines: { productCode: string; qty: number; suggestedQty: number | null }[];
  tracking: { productCode: string; ordered: number; confirmed: number | null; delivered: number; received: string }[] | null;
}
interface VehicleSuggestion {
  productCode: string;
  sold4w: number;
  sold8w: number;
  inStock: number;
  incoming: number;
}
const ORDER_STATUS = { draft: 'Chưa tải file', exported: 'Đã tải file, chờ thấy PO trên DMS', matched: 'Đã khớp PO', cancelled: 'Đã hủy' } as const;
const KIND = { vehicle: 'Xe', battery: 'Pin', part: 'Phụ tùng', accessory: 'Phụ kiện', external: 'Hàng ngoài', labor: 'Công' } as Record<string, string>;

function SerialLookup() {
  const w = useWarehouses();
  const [r, setR] = useState<SerialCard | null>(null);
  const [err, setErr] = useState<Error | null>(null);
  const look = async (s: string) => {
    setErr(null);
    try {
      setR(await api<SerialCard>(`/inventory/serials/${encodeURIComponent(s)}`));
    } catch (e) {
      setErr(e as Error);
    }
  };
  const whName = (id: string) => {
    const x = w.all.find((a) => a.id === id);
    return x ? whLabel(x) : '';
  };
  return (
    <details className="card">
      <summary>Thẻ xe / pin (quét số khung)</summary>
      <div className="stack">
        <ScanInput mode="raw" continuous={false} label="Số khung / số pin" onScan={look} />
        <ErrorBox error={err} />
        {r && (
          <>
            <Notice tone={r.inStock ? 'ok' : 'warn'}>{r.inStock ? `Đang ở ${whName(r.inStock.warehouseId)}` : 'Không còn trong kho'}</Notice>
            {r.card && (
              <div className="kv">
                <span>Mã</span>
                <span>{r.card.productCode}</span>
                <span>Màu</span>
                <span>{r.card.color ?? '—'}</span>
                <span>DMS</span>
                <span>
                  {r.card.dmsDealerCode ?? '—'} · {r.card.dmsStatus ?? ''}
                </span>
              </div>
            )}
            <ul>
              {r.history.map((h, i) => (
                <li key={i}>
                  {fmtDateTime(h.txnTime)} · {h.docNo} · {Number(h.qty) > 0 ? 'vào' : 'ra'} {whName(h.warehouseId)}
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </details>
  );
}

/** W26: thẻ kho một mã (từng lần nhập / xuất, tồn sau mỗi lần). */
function StockCard({ warehouseId, productCode, onClose }: { warehouseId: string; productCode: string; onClose: () => void }) {
  const r = useApi<{ docNo: string; docType: string; txnTime: string; qty: string; serial: string | null; balance: string }[]>('/inventory/stock-card', { warehouseId, productCode });
  return (
    <div className="card stack">
      <div className="row">
        <h2 style={{ flex: 1, margin: 0 }}>Thẻ kho · {productCode}</h2>
        <Button kind="ghost" onClick={onClose}>
          Đóng
        </Button>
      </div>
      <ErrorBox error={r.error} />
      {r.data && (
        <DataTable
          rows={[...r.data].reverse()}
          rowKey={(x) => `${x.docNo}|${x.txnTime}|${x.serial ?? ''}|${x.qty}`}
          columns={[
            { key: 't', label: 'Thời gian', render: (x) => fmtDateTime(x.txnTime) },
            { key: 'd', label: 'Chứng từ', render: (x) => `${x.docNo} · ${(DOC_TYPES as Record<string, string>)[x.docType] ?? x.docType}` },
            { key: 's', label: 'Số khung / serial', render: (x) => x.serial ?? '' },
            { key: 'q', label: 'Nhập / xuất', align: 'right', render: (x) => (Number(x.qty) > 0 ? `+${fmtQty(x.qty)}` : fmtQty(x.qty)) },
            { key: 'b', label: 'Tồn sau', align: 'right', render: (x) => fmtQty(x.balance) },
          ]}
        />
      )}
    </div>
  );
}

/** W26: Kho xe không nhận phụ tùng; xe đang nằm ở Kho phụ tùng, quà nằm lẫn → chuyển về đúng kho (phiếu chuyển kho thật). */
function TidyButton({ onDone }: { onDone: () => void }) {
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<Error | null>(null);
  const go = async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = await api<{ moved: { what: string; count: number; docNo: string }[] }>('/inventory/tidy', { body: {}, idempotencyKey: key });
      setKey(crypto.randomUUID());
      setMsg(r.moved.length ? r.moved.map((m) => `${m.what === 'xe' ? 'Chuyển' : 'Chuyển'} ${m.count} ${m.what === 'xe' ? 'xe sang Kho xe' : 'mã quà sang Kho quà tặng'} (phiếu ${m.docNo})`).join('; ') : 'Các kho đã đúng chỗ, không cần chuyển.');
      onDone();
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Button kind="secondary" busy={busy} onClick={() => void go()}>
        Xếp hàng về đúng kho
      </Button>
      {msg && <Notice tone="ok">{msg}</Notice>}
      <ErrorBox error={err} />
    </>
  );
}

/** W31: Thẻ kho theo khuôn chung: lọc trái (kho, loại hàng, còn hàng), tìm gõ là ra, dòng tổng, chia trang; bấm dòng xem thẻ kho. */
export function Stock() {
  const w = useWarehouses();
  const { can } = useSession();
  const [wh, setWh] = useState('');
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const [kinds, setKinds] = useState<string[]>([]);
  const [card, setCard] = useState<string | null>(null);
  useEffect(() => {
    const t = setTimeout(() => setSearch(q.trim()), 350);
    return () => clearTimeout(t);
  }, [q]);
  const whId = wh || w.vehicles?.id || w.main?.id || '';
  const r = useApi<StockRow[]>(whId ? '/inventory/stock' : null, { warehouseId: whId, q: search || undefined });
  const hasValue = r.data?.some((x) => x.value !== undefined);
  const cur = w.all.find((x) => x.id === whId);
  const kindOpts = [...new Set((r.data ?? []).map((x) => x.itemKind))].map((k) => [k, KIND[k] ?? k] as const);
  const rows = (r.data ?? []).filter((x) => !kinds.length || kinds.includes(x.itemKind));
  const total = rows.reduce((a, x) => a + Number(x.qty), 0);
  const value = rows.reduce((a, x) => a + BigInt(x.value ?? '0'), 0n);
  const { view, pager } = usePager(rows, 'mã', JSON.stringify([whId, search, kinds]));
  return (
    <Page title="Thẻ kho, tìm số khung">
      <ListLayout
        filters={
          <>
            <FilterGroup title="Kho">
              <div className="radio-list">
                {w.mine.map((x) => (
                  <label key={x.id}>
                    <input type="radio" name="tk-kho" checked={x.id === whId} onChange={() => (setWh(x.id), setCard(null), setKinds([]))} /> {whLabel(x)}
                  </label>
                ))}
              </div>
            </FilterGroup>
            <FilterGroup title="Loại hàng">{kindOpts.length ? <CheckList options={kindOpts} value={kinds} onChange={setKinds} /> : <span className="small muted">Kho trống</span>}</FilterGroup>
          </>
        }
        search={<SearchBar label="Tìm hàng trong kho" placeholder="Tìm mã hoặc tên hàng trong kho đang chọn" value={q} onChange={setQ} />}
        actions={can('stock.transfer') ? <TidyButton onDone={r.reload} /> : undefined}
      >
        {card && whId && <StockCard warehouseId={whId} productCode={card} onClose={() => setCard(null)} />}
        <ErrorBox error={r.error ?? w.error} onRetry={r.reload} />
        {r.loading && !r.data && <Loading />}
        {r.data && (
          <div className="inv-table card">
            <table className="table">
              <thead>
                <tr>
                  <th>Mã hàng</th>
                  <th>Loại</th>
                  <th className="num">Tồn</th>
                  {hasValue && <th className="num">Giá trị</th>}
                  <th>Số khung / số pin</th>
                </tr>
              </thead>
              <tbody>
                <tr className="inv-total">
                  <td>
                    {rows.length} mã {cur ? `· ${whLabel(cur)}` : ''}
                  </td>
                  <td />
                  <td className="num">{fmtQty(String(total))}</td>
                  {hasValue && <td className="num">{fmtMoney(value.toString())}</td>}
                  <td className="small muted">Bấm một dòng để xem thẻ kho</td>
                </tr>
                {view.length === 0 && (
                  <tr>
                    <td colSpan={hasValue ? 5 : 4} className="muted">
                      Không có hàng nào khớp.
                    </td>
                  </tr>
                )}
                {view.map((x) => (
                  <tr key={x.productCode} className="clickable" onClick={() => setCard(x.productCode)}>
                    <td className="mono">{x.productCode}</td>
                    <td>{KIND[x.itemKind] ?? x.itemKind}</td>
                    <td className="num">{fmtQty(x.qty)}</td>
                    {hasValue && <td className="num">{fmtMoney(x.value)}</td>}
                    <td className="mono small">{x.serials.length ? x.serials.slice(0, 5).join(', ') + (x.serials.length > 5 ? ` … (${x.serials.length})` : '') : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {pager}
          </div>
        )}
        <SerialLookup />
      </ListLayout>
    </Page>
  );
}

/** Mã hiển thị của phiếu đặt: DPT + ngày giờ lập (phiếu đặt không có số chứng từ). */
const codeOf = (o: Order) => {
  const d = new Date(new Date(o.createdAt).getTime() + 7 * 3600_000).toISOString();
  return `DPT${d.slice(2, 4)}${d.slice(5, 7)}${d.slice(8, 10)}-${d.slice(11, 13)}${d.slice(14, 16)}`;
};

/** W31: màn lập phiếu đặt riêng (nút "+ Đặt phụ tùng" ở danh sách). */
export function PurchasingNew() {
  return (
    <Page title="Đặt phụ tùng">
      <div className="row">
        <Link to="/purchasing">← Danh sách phiếu đặt</Link>
      </div>
      <NewOrder onDone={() => navigate('/purchasing')} />
    </Page>
  );
}

function NewOrder({ onDone }: { onDone: () => void }) {
  const s = useApi<Suggestion[]>('/purchasing/suggestions');
  const [qty, setQty] = useState<Record<string, string>>({});
  const [extra, setExtra] = useState<{ productCode: string; qty: string }[]>([]);
  const [type, setType] = useState<'reserve' | 'urgent'>('reserve');
  const [ro, setRo] = useState('');
  const [desired, setDesired] = useState('');
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const val = (x: Suggestion) => qty[x.productCode] ?? String(x.qty);
  const lines = [
    ...(s.data ?? []).map((x) => ({ productCode: x.productCode, qty: Number(val(x)) || 0, suggestedQty: x.dmsSuggested })),
    ...extra.map((x) => ({ productCode: x.productCode.trim().toUpperCase(), qty: Number(x.qty) || 0 })),
  ].filter((l) => l.productCode && l.qty > 0);
  const go = async () => {
    setBusy(true);
    setErr(null);
    try {
      await api('/purchasing/orders', { body: { orderType: type, dmsRoNo: ro || undefined, desiredDate: desired || undefined, lines }, idempotencyKey: key });
      setKey(crypto.randomUUID());
      setExtra([]);
      setQty({});
      onDone();
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="card stack">
      <h2>Lập phiếu đặt phụ tùng</h2>
      <div className="row">
        <Select aria-label="Loại đơn" value={type} onChange={(e) => setType(e.target.value as 'reserve' | 'urgent')} style={{ width: 'auto' }}>
          <option value="reserve">Đơn dự trữ</option>
          <option value="urgent">Đơn khẩn (theo LSC)</option>
        </Select>
        {type === 'urgent' && <Input placeholder="Số LSC tham chiếu" value={ro} onChange={(e) => setRo(e.target.value)} style={{ flex: 1 }} />}
        <Input type="date" aria-label="Ngày mong muốn nhận" value={desired} onChange={(e) => setDesired(e.target.value)} style={{ width: 'auto' }} />
      </div>
      <ErrorBox error={s.error} />
      {s.data && s.data.length === 0 && <p className="muted">Không có gợi ý đặt (thả file Gợi ý đặt hàng min-max của DMS để có số).</p>}
      {s.data && s.data.length > 0 && (
        <DataTable
          rows={s.data}
          rowKey={(x) => x.productCode}
          columns={[
            { key: 'c', label: 'Mã', render: (x) => (x.differs ? <strong title="Số PM khác số DMS">{x.productCode} ⚠</strong> : x.productCode) },
            { key: 'n', label: 'Tên', render: (x) => x.productName },
            { key: 's', label: 'Tồn DMS / PM', align: 'right', render: (x) => `${x.dmsStock} / ${fmtQty(x.pmStock)}` },
            { key: 'o', label: 'Đang về', align: 'right', render: (x) => String(x.onOrder) },
            { key: 'g', label: 'Gợi ý DMS / PM', align: 'right', render: (x) => `${x.dmsSuggested} / ${x.pmSuggested}` },
            {
              key: 'q',
              label: 'Đặt',
              render: (x) => <Input aria-label={`Đặt ${x.productCode}`} inputMode="numeric" value={val(x)} onChange={(e) => setQty({ ...qty, [x.productCode]: e.target.value.replace(/\D/g, '') })} style={{ width: 70 }} />,
            },
          ]}
        />
      )}
      {extra.map((x, i) => (
        <div key={i} className="row">
          <Input placeholder="Mã phụ tùng" value={x.productCode} onChange={(e) => setExtra(extra.map((y, j) => (j === i ? { ...y, productCode: e.target.value } : y)))} style={{ flex: 1 }} />
          <Input aria-label="Số lượng" inputMode="numeric" value={x.qty} onChange={(e) => setExtra(extra.map((y, j) => (j === i ? { ...y, qty: e.target.value.replace(/\D/g, '') } : y)))} style={{ width: 70 }} />
        </div>
      ))}
      <Button kind="ghost" onClick={() => setExtra([...extra, { productCode: '', qty: '1' }])}>
        + Thêm mã ngoài gợi ý
      </Button>
      <ErrorBox error={err} />
      <Button busy={busy} disabled={!lines.length || (type === 'urgent' && !ro.trim())} onClick={go}>
        Lập phiếu ({lines.length} mã)
      </Button>
    </div>
  );
}

export function Purchasing() {
  const { can } = useSession();
  const r = useApi<Order[]>('/purchasing/orders');
  const v = useApi<VehicleSuggestion[]>('/purchasing/vehicle-suggestions');
  const [err, setErr] = useState<Error | null>(null);
  const [text, setText] = useState('');
  const [sts, setSts] = useState<Order['status'][]>(['draft', 'exported', 'matched']);
  const [types, setTypes] = useState<Order['orderType'][]>([]);
  const [time, setTime] = useState(timeDefault('all'));
  const [open, setOpen] = useState<string | null>(null);
  const file = async (o: Order) => {
    setErr(null);
    try {
      await download(`/purchasing/orders/${o.id}/file`, `dat-phu-tung-${fmtDate(o.createdAt).replace(/\//g, '-')}.xlsx`, undefined, 'POST');
      r.reload();
    } catch (e) {
      setErr(e as Error);
    }
  };
  // W22: đã sửa số lượng / bỏ mã trên DMS trước khi gửi → không tự khớp: gõ số PO trên DMS để ghép tay.
  const link = async (o: Order) => {
    try {
      const c = await api<{ dmsPoNo: string; createdAt: string | null; lines: { productCode: string; qty: number }[] }[]>(`/purchasing/orders/${o.id}/po-candidates`);
      if (!c.length) return setErr(new Error('Chưa thấy PO nào chưa ghép trong file POSO: thả file POSO mới rồi ghép.'));
      const list = c.map((p, i) => `${i + 1}. ${p.dmsPoNo} (${p.lines.length} mã: ${p.lines.slice(0, 3).map((l) => `${l.productCode}×${l.qty}`).join(', ')}${p.lines.length > 3 ? '…' : ''})`).join('\n');
      const pick = Number(window.prompt(`Chọn PO trên DMS của phiếu này (gõ số thứ tự):\n${list}`));
      const po = c[pick - 1];
      if (!po) return;
      await api(`/purchasing/orders/${o.id}/link`, { body: { dmsPoNo: po.dmsPoNo } });
      r.reload();
    } catch (e) {
      setErr(e as Error);
    }
  };
  const cancel = async (o: Order) => {
    const reason = window.prompt('Lý do hủy phiếu?');
    if (!reason?.trim()) return;
    try {
      await api(`/purchasing/orders/${o.id}/cancel`, { body: { reason } });
      r.reload();
    } catch (e) {
      setErr(e as Error);
    }
  };
  const all = r.data ?? [];
  const rows = all.filter(
    (o) =>
      (!sts.length || sts.includes(o.status)) &&
      (!types.length || types.includes(o.orderType)) &&
      inTime(o.createdAt, time) &&
      matchText(text, [o.dmsPoNo, o.dmsRoNo, codeOf(o), ...o.lines.map((l) => l.productCode)]),
  );
  const pcs = rows.reduce((a, o) => a + o.lines.reduce((s, l) => s + l.qty, 0), 0);
  const { view, pager } = usePager(rows, 'phiếu', JSON.stringify([text, sts, types, time]));
  return (
    <Page title="Đặt phụ tùng">
      <ListLayout
        filters={
          <>
            <FilterGroup title="Trạng thái">
              <CheckList options={Object.entries(ORDER_STATUS) as [Order['status'], string][]} value={sts} onChange={setSts} />
            </FilterGroup>
            <FilterGroup title="Loại đơn">
              <CheckList
                options={
                  [
                    ['reserve', 'Dự trữ'],
                    ['urgent', 'Khẩn (theo LSC)'],
                  ] as const
                }
                value={types}
                onChange={setTypes}
              />
            </FilterGroup>
            <FilterGroup title="Thời gian">
              <TimeFilter value={time} onChange={setTime} />
            </FilterGroup>
            <Button kind="ghost" onClick={() => (setSts([]), setTypes([]), setText(''), setTime(timeDefault('all')))}>
              Bỏ hết lọc
            </Button>
          </>
        }
        search={<SearchBar label="Tìm phiếu đặt" placeholder="Theo mã phiếu, số PO, số LSC, mã phụ tùng…" value={text} onChange={setText} />}
        actions={
          can('purchase.manage') && (
            <Link to="/purchasing/new" className="btn btn-primary">
              + Đặt phụ tùng
            </Link>
          )
        }
      >
        <ErrorBox error={err ?? r.error} />
        {r.loading && !r.data && <Loading />}
        {r.data && (
          <div className="inv-table card">
            <table className="table">
              <thead>
                <tr>
                  <th>Mã phiếu đặt</th>
                  <th>Ngày đặt</th>
                  <th>Loại</th>
                  <th>Số PO trên DMS</th>
                  <th className="num">Số mã</th>
                  <th className="num">Số lượng</th>
                  <th>Đã nhận</th>
                  <th>Trạng thái</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                <tr className="inv-total">
                  <td>{rows.length} phiếu</td>
                  <td colSpan={4} />
                  <td className="num">{pcs}</td>
                  <td colSpan={3} />
                </tr>
                {view.length === 0 && (
                  <tr>
                    <td colSpan={9} className="muted">
                      Không có phiếu đặt nào khớp điều kiện tìm.
                    </td>
                  </tr>
                )}
                {view.map((o) => [
                  <tr key={o.id} className="clickable" onClick={() => setOpen(open === o.id ? null : o.id)}>
                    <td className="mono">
                      <strong>{codeOf(o)}</strong>
                    </td>
                    <td>{fmtDate(o.createdAt)}</td>
                    <td>{o.orderType === 'urgent' ? `Khẩn · ${o.dmsRoNo ?? ''}` : 'Dự trữ'}</td>
                    <td className="mono">{o.dmsPoNo ?? ''}</td>
                    <td className="num">{o.lines.length}</td>
                    <td className="num">{o.lines.reduce((s, l) => s + l.qty, 0)}</td>
                    <td>{o.tracking ? `${o.tracking.filter((l) => Number(l.received) >= (l.confirmed ?? l.ordered)).length}/${o.tracking.length} mã` : ''}</td>
                    <td>{ORDER_STATUS[o.status]}</td>
                    <td onClick={(e) => e.stopPropagation()}>
                      {can('purchase.manage') && o.status !== 'matched' && o.status !== 'cancelled' && (
                        <span className="row">
                          <Button kind="secondary" onClick={() => file(o)}>
                            Tải file đặt
                          </Button>
                          {o.status === 'exported' && (
                            <Button kind="ghost" onClick={() => link(o)}>
                              Ghép số PO
                            </Button>
                          )}
                          <Button kind="ghost" onClick={() => cancel(o)}>
                            Hủy
                          </Button>
                        </span>
                      )}
                    </td>
                  </tr>,
                  open === o.id && (
                    <tr key={`${o.id}-d`} className="inv-detail">
                      <td colSpan={9}>
                        <table className="table">
                          <thead>
                            <tr>
                              <th>Mã phụ tùng</th>
                              <th className="num">Gợi ý</th>
                              <th className="num">Đặt</th>
                              <th className="num">VinFast xác nhận</th>
                              <th className="num">Đã giao</th>
                              <th className="num">Đã nhận</th>
                            </tr>
                          </thead>
                          <tbody>
                            {o.lines.map((l) => {
                              const t = o.tracking?.find((x) => x.productCode === l.productCode);
                              return (
                                <tr key={l.productCode}>
                                  <td className="mono">{l.productCode}</td>
                                  <td className="num">{l.suggestedQty ?? ''}</td>
                                  <td className="num">{l.qty}</td>
                                  <td className="num">{t?.confirmed ?? ''}</td>
                                  <td className="num">{t ? t.delivered : ''}</td>
                                  <td className="num">{t ? fmtQty(t.received) : ''}</td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </td>
                    </tr>
                  ),
                ])}
              </tbody>
            </table>
            {pager}
          </div>
        )}
      </ListLayout>
      {(r.data?.some((o) => o.status === 'draft') ?? false) && <Notice>Tải file đặt rồi nhập vào DMS (Đặt hàng phụ tùng → Nhập Excel). PM tự khớp khi file PO về.</Notice>}
      <details className="card">
        <summary>Gợi ý đặt xe (để chốt với quản lý vùng)</summary>
        {v.data ? (
            <DataTable
              rows={v.data}
              rowKey={(x) => x.productCode}
              columns={[
                { key: 'c', label: 'Mã xe', render: (x) => x.productCode },
                { key: '4', label: 'Bán 4 tuần', align: 'right', render: (x) => String(x.sold4w) },
                { key: '8', label: 'Bán 8 tuần', align: 'right', render: (x) => String(x.sold8w) },
                { key: 's', label: 'Tồn', align: 'right', render: (x) => String(x.inStock) },
                { key: 'i', label: 'Đang về', align: 'right', render: (x) => String(x.incoming) },
              ]}
            />
          ) : (
            <ErrorBox error={v.error} />
          )}
      </details>
    </Page>
  );
}
