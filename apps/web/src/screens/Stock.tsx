/**
 * Kho (T04, T06): tồn theo kho (tìm mã, giá trị nếu có quyền xem giá vốn), thẻ xe/pin theo số khung,
 * đặt phụ tùng (gợi ý DMS + PM, lập phiếu, tải file đặt nhập DMS, theo dõi PO → POSO → DO), gợi ý đặt xe.
 */
import { useState } from 'react';
import { ScanInput } from '../components/ScanInput';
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

export function Stock() {
  const w = useWarehouses();
  const { can } = useSession();
  const [wh, setWh] = useState('');
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const [card, setCard] = useState<string | null>(null);
  const whId = wh || w.vehicles?.id || w.main?.id || '';
  const r = useApi<StockRow[]>(whId ? '/inventory/stock' : null, { warehouseId: whId, q: search || undefined });
  const hasValue = r.data?.some((x) => x.value !== undefined);
  const three = MAIN_KINDS.map((k) => w.of(k)).filter((x): x is NonNullable<typeof x> => !!x);
  const others = w.all.filter((x) => !three.some((t) => t.id === x.id));
  const cur = w.all.find((x) => x.id === whId);
  const total = (r.data ?? []).reduce((a, x) => a + Number(x.qty), 0);
  return (
    <Page title="Tồn kho" actions={can('stock.transfer') ? <TidyButton onDone={r.reload} /> : undefined}>
      <div className="wh-tabs">
        {three.map((x) => (
          <button key={x.id} type="button" className={`wh-tab${x.id === whId ? ' on' : ''}`} onClick={() => (setWh(x.id), setCard(null))}>
            <strong>{WAREHOUSE_KIND[x.kind]}</strong>
            <span className="small">{x.kind === 'showroom' ? 'Xe nguyên chiếc' : x.kind === 'main' ? 'Phụ tùng, phụ kiện, pin' : 'Quà tặng khách'}</span>
          </button>
        ))}
        {others.length > 0 && (
          <Select aria-label="Kho khác" value={others.some((x) => x.id === whId) ? whId : ''} onChange={(e) => e.target.value && (setWh(e.target.value), setCard(null))} style={{ width: 'auto' }}>
            <option value="">Kho khác…</option>
            {others.map((x) => (
              <option key={x.id} value={x.id}>
                {whLabel(x)}
              </option>
            ))}
          </Select>
        )}
      </div>
      <div className="row">
        <Input placeholder="Tìm mã hoặc tên hàng" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && setSearch(q)} style={{ flex: 1 }} />
        <Button kind="secondary" onClick={() => setSearch(q)}>
          Tìm
        </Button>
      </div>
      {cur && r.data && (
        <p className="small muted">
          {whLabel(cur)}: {r.data.length} mã · tổng {fmtQty(String(total))} {cur.kind === 'showroom' ? 'xe' : 'đơn vị'}. Bấm một dòng để xem thẻ kho.
        </p>
      )}
      {card && whId && <StockCard warehouseId={whId} productCode={card} onClose={() => setCard(null)} />}
      <ErrorBox error={r.error ?? w.error} onRetry={r.reload} />
      {r.loading && !r.data && <Loading />}
      {r.data && (
        <DataTable
          rows={r.data}
          rowKey={(x) => x.productCode}
          onRow={(x) => setCard(x.productCode)}
          columns={[
            { key: 'c', label: 'Mã', render: (x) => x.productCode },
            { key: 'k', label: 'Loại', render: (x) => KIND[x.itemKind] ?? x.itemKind },
            { key: 'q', label: 'Tồn', align: 'right', render: (x) => fmtQty(x.qty) },
            ...(hasValue ? [{ key: 'v', label: 'Giá trị', align: 'right' as const, render: (x: StockRow) => fmtMoney(x.value) }] : []),
            { key: 's', label: 'Số khung / số pin', render: (x) => (x.serials.length ? x.serials.slice(0, 5).join(', ') + (x.serials.length > 5 ? ` … (${x.serials.length})` : '') : '') },
          ]}
        />
      )}
      <SerialLookup />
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
  const [showNew, setShowNew] = useState(false);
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
  return (
    <Page title="Đặt phụ tùng" actions={can('purchase.manage') && <Button onClick={() => setShowNew(!showNew)}>{showNew ? 'Đóng' : 'Lập phiếu đặt'}</Button>}>
      {showNew && <NewOrder onDone={() => (setShowNew(false), r.reload())} />}
      <ErrorBox error={err ?? r.error} />
      {r.loading && !r.data && <Loading />}
      {r.data && (
        <DataTable
          rows={r.data}
          rowKey={(o) => o.id}
          columns={[
            { key: 'd', label: 'Ngày', render: (o) => fmtDate(o.createdAt) },
            { key: 't', label: 'Loại', render: (o) => (o.orderType === 'urgent' ? `Khẩn · ${o.dmsRoNo ?? ''}` : 'Dự trữ') },
            { key: 'l', label: 'Mã', render: (o) => `${o.lines.length} mã, ${o.lines.reduce((s, l) => s + l.qty, 0)} cái` },
            { key: 's', label: 'Trạng thái', render: (o) => ORDER_STATUS[o.status] + (o.dmsPoNo ? ` · ${o.dmsPoNo}` : '') },
            {
              key: 'k',
              label: 'Theo dõi',
              render: (o) =>
                o.tracking ? `nhận ${o.tracking.filter((l) => Number(l.received) >= (l.confirmed ?? l.ordered)).length}/${o.tracking.length} mã` : '',
            },
            {
              key: 'b',
              label: '',
              render: (o) =>
                can('purchase.manage') &&
                o.status !== 'matched' && (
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
                ),
            },
          ]}
        />
      )}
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
