/**
 * W30 — Chuyển hàng như KiotViet (anh gửi 2 ảnh): trang danh sách phiếu chuyển (lọc Chuyển đi, Nhận về, Trạng thái, Thời gian
 * theo ngày chuyển / ngày nhận, Tình trạng nhận hàng; cột Mã chuyển hàng, Ngày chuyển, Ngày nhận, Từ chi nhánh, Tới chi nhánh,
 * Giá trị chuyển, Trạng thái; dòng tổng; nút "+ Chuyển hàng"). Phiếu chuyển: chuyển hàng từ chi nhánh A sang chi nhánh B, kho
 * cùng loại (Kho xe → Kho xe, Kho phụ tùng → Kho phụ tùng, Kho quà → Kho quà). Thông tin hàng (tên, ĐVT, vị trí, thông số) dùng
 * chung mọi kho; phiếu chỉ trừ số ở chi nhánh chuyển, cộng ở chi nhánh nhận. Lưu tạm (chưa trừ kho) / Hoàn thành (xuất kho).
 * W28: người giao, người nhận, chứng từ kèm; bên nhận quét nhận (W18/W23: nhận thiếu, nhận tiếp).
 */
import { Search, SlidersHorizontal } from 'lucide-react';
import { Decimal } from '@vin/shared';
import { useEffect, useMemo, useState } from 'react';
import { DocInput, DocLinks } from '../components/Docs';
import { Queued } from '../components/QueueResult';
import { ItemSearch, specOf } from '../components/ItemSearch';
import { ScanInput } from '../components/ScanInput';
import { DocBar } from '../components/StickyKit';
import { Button, ErrorBox, Input, Loading, Notice, Page, Select, Textarea } from '../components/ui';
import { api, ApiError } from '../lib/api';
import { fmtDateTime, fmtMoney, fmtQty } from '../lib/format';
import { sendOrQueue } from '../lib/offline-queue';
import { Link, navigate } from '../lib/router';
import { useSession } from '../lib/session';
import { useApi } from '../lib/use-api';
import { useWarehouses, WAREHOUSE_KIND, type Warehouse } from '../lib/warehouses';
import { periodRange } from './Dashboard';
import type { ProductRow } from './Products';

interface Transfer {
  id: string;
  fromBranchId: string;
  toBranchId: string;
  fromWarehouseId: string;
  toWarehouseId: string;
  status: 'in_transit' | 'received';
  needsDms: boolean;
  lines: { itemKind: string; productCode: string; serial: string | null; qty: string }[];
  shipDocNo: string | null;
  receiveDocNo: string | null;
  /** W18: serial đã nhận ở lần nhận trước (phiếu nhận thiếu). */
  receivedSerials?: string[];
  /** W28 */
  fromBranchName?: string;
  toBranchName?: string;
  senderName?: string | null;
  receiverName?: string | null;
  receivedByName?: string | null;
  docs?: { ref: string; name: string }[];
  note?: string | null;
  /** W23: phụ tùng còn chờ nhận theo mã. */
  partsLeft?: Record<string, string>;
  createdAt: string;
}

/** W28: chi nhánh giao / nhận, người giao, người nhận, chứng từ kèm. */
function TransferPeople({ t }: { t: Transfer }) {
  return (
    <div className="small stack" style={{ gap: 2 }}>
      {t.fromBranchName !== t.toBranchName && (
        <span>
          {t.fromBranchName} → {t.toBranchName}
        </span>
      )}
      <span>
        Người giao: <b>{t.senderName ?? '—'}</b>
        {t.receiverName && (
          <>
            {' '}
            · Người nhận: <b>{t.receiverName}</b>
          </>
        )}
        {t.receivedByName && t.status === 'received' && <> · Đã nhận bởi {t.receivedByName}</>}
      </span>
      {t.note && <span className="muted">Ghi chú: {t.note}</span>}
      {t.docs && t.docs.length > 0 && <DocLinks docs={t.docs} />}
    </div>
  );
}

function Incoming({ t, onDone }: { t: Transfer; onDone: () => void }) {
  const { branch } = useSession();
  const before = t.receivedSerials ?? [];
  const serials = t.lines.filter((l) => l.serial && !before.includes(l.serial)).map((l) => l.serial!);
  const [seen, setSeen] = useState<string[]>([]);
  const [reason, setReason] = useState('');
  // W20: khóa mới cho mỗi lần nhận (nhận thiếu rồi nhận tiếp là việc mới); giữ khóa khi gửi lại sau lỗi mạng.
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [queued, setQueued] = useState(false);
  // W23: phụ tùng: ô số thực nhận (mặc định = còn chờ). Nhận ít hơn thì là nhận thiếu, phải ghi lý do.
  const left = t.partsLeft ?? {};
  const [partQty, setPartQty] = useState<Record<string, string>>({});
  const got = (code: string) => partQty[code] ?? left[code] ?? '0';
  const partsShort = Object.keys(left).filter((c) => Number(got(c)) < Number(left[c]));
  const partsBad = Object.keys(left).some((c) => !/^\d+$/.test(got(c)) || Number(got(c)) > Number(left[c]));
  const missing = [...serials.filter((s) => !seen.includes(s)), ...partsShort];
  const takenSomething = seen.length > 0 || Object.keys(left).some((c) => Number(got(c)) > 0);
  const go = async (partial = false) => {
    setBusy(true);
    setErr(null);
    try {
      const parts = Object.keys(left).length ? Object.fromEntries(Object.keys(left).map((c) => [c, got(c)])) : undefined;
      const body = partial ? { serials: seen, parts, partial: { reason } } : { serials: seen, parts };
      const r = await sendOrQueue({ path: `/inventory/transfers/${t.id}/receive`, key, label: `Nhận phiếu chuyển ${t.shipDocNo ?? ''}`, branchId: branch!.branchId, body });
      if (r.queued) setQueued(true);
      else {
        setKey(crypto.randomUUID());
        setSeen([]);
        setPartQty({});
        setReason('');
        onDone();
      }
    } catch (e) {
      setKey(crypto.randomUUID());
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="card stack">
      <div className="row">
        <strong>{t.shipDocNo ?? 'Phiếu chuyển'}</strong>
        <span className="muted small">{fmtDateTime(t.createdAt)}</span>
      </div>
      <TransferPeople t={t} />
      <ul className="scan-list">
        {t.lines.map((l, i) => (
          <li key={i} className={l.serial && (seen.includes(l.serial) || before.includes(l.serial)) ? 'ok' : undefined}>
            <span className="mono">{l.serial ?? l.productCode}</span>
            <span className="small">{l.serial ? (before.includes(l.serial) ? '✓ đã nhận lần trước' : seen.includes(l.serial) ? '✓ đã quét' : 'chưa quét') : left[l.productCode] ? `gửi ${fmtQty(l.qty)}` : 'đã nhận'}</span>
          </li>
        ))}
      </ul>
      {Object.keys(left).map((c) => (
        <label key={c} className="row small">
          <span className="mono">{c}</span>
          <span>thực nhận (còn chờ {fmtQty(left[c]!)})</span>
          <Input inputMode="numeric" aria-label={`Thực nhận ${c}`} value={got(c)} onChange={(e) => setPartQty({ ...partQty, [c]: e.target.value.trim() })} style={{ width: 80 }} />
        </label>
      ))}
      {serials.length > 0 && <ScanInput mode="code" label="Quét xe / pin nhận được" onScan={(s) => setSeen((x) => (x.includes(s) ? x : [...x, s]))} />}
      {err && <ErrorBox error={err} />}
      {queued ? (
        <Queued />
      ) : (
        <>
          <Button busy={busy} disabled={missing.length > 0 || partsBad} onClick={() => go()}>
            {missing.length ? `Còn ${missing.length} món chưa đủ` : 'Nhận hàng'}
          </Button>
          {/* W18: thiếu trên đường — nhận phần đã quét, món thiếu chờ ở "Đang chuyển", phiếu còn cảnh báo kẹt. */}
          {missing.length > 0 && takenSomething && !partsBad && (
            <>
              <Input placeholder="Lý do thiếu (vd: xe còn ở xe tải, mai giao)" value={reason} onChange={(e) => setReason(e.target.value)} />
              <Button kind="secondary" busy={busy} disabled={reason.trim().length < 5} onClick={() => go(true)}>
                Nhận phần đã có, thiếu {missing.length} món
              </Button>
            </>
          )}
        </>
      )}
    </div>
  );
}


type St = 'draft' | 'in_transit' | 'received' | 'cancelled';
const ST_LABEL: Record<St, string> = { draft: 'Phiếu tạm', in_transit: 'Đang chuyển', received: 'Đã nhận', cancelled: 'Đã hủy' };
const ST_TONE: Record<St, string> = { draft: 'tag', in_transit: 'tag tag-warn', received: 'tag tag-ok', cancelled: 'tag tag-muted' };
interface Row {
  id: string;
  code: string;
  status: St;
  createdAt: string;
  shippedAt: string | null;
  receivedAt: string | null;
  fromBranchId: string;
  toBranchId: string;
  fromBranch: string;
  toBranch: string;
  fromWarehouse: string;
  toWarehouse: string;
  shipDocNo: string | null;
  sender: string | null;
  receiver: string | null;
  note: string | null;
  needsDms: boolean;
  mismatch: boolean;
  value: string;
  qty: string;
}
interface Detail extends Omit<Transfer, 'lines' | 'status'> {
  code: string | null;
  status: St;
  shippedAt: string | null;
  receivedAt: string | null;
  lines: { productCode: string; serial: string | null; name: string; uom: string | null; location: string | null; spec?: string | null; qty: string; value: string | null }[];
  rawLines: Transfer['lines'];
  draftLines: ({ serial: string } | { productCode: string; qty: string })[] | null;
}
const PERIODS = [
  ['today', 'Hôm nay'],
  ['7d', '7 ngày qua'],
  ['month', 'Tháng này'],
  ['lastMonth', 'Tháng trước'],
  ['all', 'Toàn thời gian'],
] as const;

/** Chi nhánh của công ty (từ danh sách kho). */
function useBranches() {
  const w = useWarehouses();
  return useMemo(() => {
    const m = new Map<string, { id: string; name: string; mine: boolean }>();
    for (const x of w.all) if (!m.has(x.branchId)) m.set(x.branchId, { id: x.branchId, name: x.branchName, mine: x.mine });
    return [...m.values()];
  }, [w.all]);
}

function BranchChecks({ label, value, onChange }: { label: string; value: string[]; onChange: (v: string[]) => void }) {
  const brs = useBranches();
  return (
    <div>
      <h3>{label}</h3>
      <div className="radio-list">
        {brs.map((b) => (
          <label key={b.id}>
            <input type="checkbox" checked={value.includes(b.id)} onChange={(e) => onChange(e.target.checked ? [...value, b.id] : value.filter((x) => x !== b.id))} /> {b.name}
          </label>
        ))}
      </div>
    </div>
  );
}

export function Transfers() {
  const { can } = useSession();
  const [fromB, setFromB] = useState<string[]>([]);
  const [toB, setToB] = useState<string[]>([]);
  const [sts, setSts] = useState<St[]>(['draft', 'in_transit', 'received']);
  const [dateField, setDateField] = useState<'ship' | 'receive'>('ship');
  const [timeMode, setTimeMode] = useState<'preset' | 'custom'>('preset');
  const [period, setPeriod] = useState<(typeof PERIODS)[number][0]>('month');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [match, setMatch] = useState<'' | 'ok' | 'mismatch'>('');
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  const [adv, setAdv] = useState(false);
  const [product, setProduct] = useState('');
  const [prodQ, setProdQ] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [size, setSize] = useState(15);
  const [page, setPage] = useState(0);
  useEffect(() => {
    const t = setTimeout(() => (setQ(text.trim()), setProdQ(product.trim())), 350);
    return () => clearTimeout(t);
  }, [text, product]);
  const range = timeMode === 'custom' ? { from, to } : period === 'all' ? {} : periodRange(period);
  const query = Object.fromEntries(
    Object.entries({ ...range, dateField, fromBranches: fromB.join(','), toBranches: toB.join(','), statuses: sts.length === 4 ? '' : sts.join(','), match, q, product: prodQ }).filter(([, v]) => v),
  ) as Record<string, string>;
  const r = useApi<{ rows: Row[]; summary: { count: number; value: string; qty: string } }>('/inventory/transfers/search', query);
  useEffect(() => setPage(0), [JSON.stringify(query), size]);
  const rows = r.data?.rows ?? [];
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const view = rows.slice(page * size, page * size + size);
  const clear = () => {
    setFromB([]);
    setToB([]);
    setSts(['draft', 'in_transit', 'received']);
    setDateField('ship');
    setTimeMode('preset');
    setPeriod('month');
    setMatch('');
    setText('');
    setProduct('');
  };
  return (
    <Page title="Chuyển chi nhánh">
      <div className="inv-layout">
        <aside className="card inv-filter">
          <BranchChecks label="Chuyển đi" value={fromB} onChange={setFromB} />
          <BranchChecks label="Nhận về" value={toB} onChange={setToB} />
          <div>
            <h3>Trạng thái</h3>
            <div className="radio-list">
              {(Object.keys(ST_LABEL) as St[]).map((s) => (
                <label key={s}>
                  <input type="checkbox" checked={sts.includes(s)} onChange={(e) => setSts(e.target.checked ? [...sts, s] : sts.filter((x) => x !== s))} /> {ST_LABEL[s]}
                </label>
              ))}
            </div>
          </div>
          <div>
            <h3>Thời gian</h3>
            <div className="radio-list" style={{ marginBottom: 6 }}>
              <label>
                <input type="radio" name="tf-date" checked={dateField === 'ship'} onChange={() => setDateField('ship')} /> Ngày chuyển
              </label>
              <label>
                <input type="radio" name="tf-date" checked={dateField === 'receive'} onChange={() => setDateField('receive')} /> Ngày nhận
              </label>
            </div>
            <label className="inv-time">
              <input type="radio" name="tf-tg" checked={timeMode === 'preset'} onChange={() => setTimeMode('preset')} />
              <Select aria-label="Khoảng thời gian" value={period} onChange={(e) => (setPeriod(e.target.value as typeof period), setTimeMode('preset'))}>
                {PERIODS.map(([k, l]) => (
                  <option key={k} value={k}>
                    {l}
                  </option>
                ))}
              </Select>
            </label>
            <label className="inv-time">
              <input type="radio" name="tf-tg" checked={timeMode === 'custom'} onChange={() => setTimeMode('custom')} />
              <span>Tùy chỉnh</span>
            </label>
            {timeMode === 'custom' && (
              <div className="row">
                <Input type="date" aria-label="Từ ngày" value={from} onChange={(e) => setFrom(e.target.value)} />
                <Input type="date" aria-label="Đến ngày" value={to} onChange={(e) => setTo(e.target.value)} />
              </div>
            )}
          </div>
          <div>
            <h3>Tình trạng nhận hàng</h3>
            <div className="chips">
              {(
                [
                  ['', 'Tất cả'],
                  ['mismatch', 'Không khớp'],
                  ['ok', 'Khớp'],
                ] as const
              ).map(([k, l]) => (
                <button key={k} type="button" className={`chip${match === k ? ' on' : ''}`} onClick={() => setMatch(k)}>
                  {l}
                </button>
              ))}
            </div>
          </div>
          <Button kind="ghost" onClick={clear}>
            Bỏ hết lọc
          </Button>
        </aside>
        <div>
          <div className="row">
            <div className="inv-search">
              <Search size={18} strokeWidth={1.75} aria-hidden />
              <input aria-label="Tìm phiếu chuyển" placeholder="Theo mã phiếu chuyển, mã / tên hàng, số khung, chi nhánh, người giao, ghi chú…" value={text} onChange={(e) => setText(e.target.value)} />
              <button type="button" aria-label="Tìm theo điều kiện" title="Tìm theo điều kiện" className={adv ? 'on' : ''} onClick={() => setAdv((a) => !a)}>
                <SlidersHorizontal size={18} strokeWidth={1.75} aria-hidden />
              </button>
            </div>
            {can('transfer.create') && (
              <Link to="/transfers/new" className="btn btn-primary">
                + Chuyển hàng
              </Link>
            )}
          </div>
          {adv && (
            <div className="inv-adv card">
              <Input aria-label="Tìm theo hàng" placeholder="Mã hàng, tên hàng, số khung trong phiếu" value={product} onChange={(e) => setProduct(e.target.value)} />
            </div>
          )}
          <ErrorBox error={r.error} onRetry={r.reload} />
          {r.loading && !r.data && <Loading />}
          {r.data && (
            <div className="inv-table card">
              <table className="table">
                <thead>
                  <tr>
                    <th>Mã chuyển hàng</th>
                    <th>Ngày chuyển</th>
                    <th>Ngày nhận</th>
                    <th>Từ chi nhánh</th>
                    <th>Tới chi nhánh</th>
                    <th className="num">Giá trị chuyển</th>
                    <th>Trạng thái</th>
                  </tr>
                </thead>
                <tbody>
                  <tr className="inv-total">
                    <td>{r.data.summary.count} phiếu</td>
                    <td colSpan={4} className="small">
                      Tổng số lượng {fmtQty(r.data.summary.qty)}
                    </td>
                    <td className="num">{fmtMoney(r.data.summary.value)}</td>
                    <td />
                  </tr>
                  {view.length === 0 && (
                    <tr>
                      <td colSpan={7} className="muted">
                        Không có phiếu chuyển nào khớp.
                      </td>
                    </tr>
                  )}
                  {view.map((x) => [
                    <tr key={x.id} className="clickable" onClick={() => setOpen(open === x.id ? null : x.id)}>
                      <td>
                        <strong>{x.code}</strong>
                      </td>
                      <td>{x.shippedAt ? fmtDateTime(x.shippedAt) : <span className="muted">chưa chuyển</span>}</td>
                      <td>{x.receivedAt ? fmtDateTime(x.receivedAt) : ''}</td>
                      <td>{x.fromBranch}</td>
                      <td>{x.toBranch}</td>
                      <td className="num">{x.status === 'draft' ? <span className="muted">—</span> : fmtMoney(x.value)}</td>
                      <td>
                        <span className={ST_TONE[x.status]}>{ST_LABEL[x.status]}</span>
                        {x.mismatch && <span className="tag tag-warn"> Nhận thiếu</span>}
                      </td>
                    </tr>,
                    open === x.id && (
                      <tr key={`${x.id}-d`} className="inv-detail">
                        <td colSpan={7}>
                          <TransferDetail id={x.id} onChange={r.reload} />
                        </td>
                      </tr>
                    ),
                  ])}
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
                  Trang {page + 1} / {pages} · {rows.length} phiếu
                </span>
                <Button kind="ghost" disabled={page + 1 >= pages} onClick={() => setPage((p) => p + 1)}>
                  ›
                </Button>
              </div>
            </div>
          )}
        </div>
      </div>
    </Page>
  );
}

/** Chi tiết một phiếu: thông tin, dòng hàng; bên nhận nhận hàng; phiếu tạm mở để sửa / hoàn thành. */
function TransferDetail({ id, onChange }: { id: string; onChange: () => void }) {
  const { branch, can } = useSession();
  const [err, setErr] = useState<Error | null>(null);
  const r = useApi<Detail>(`/inventory/transfers/${id}`);
  if (!r.data) return <ErrorBox error={r.error} onRetry={r.reload} />;
  const t = r.data;
  const incoming = t.status === 'in_transit' && t.toBranchId === branch?.branchId;
  /** Kiểm tra 13/12: bên gửi nhận lại phần hàng còn treo ở "Đang chuyển" (bên nhận không nhận / nhận thiếu). */
  const outgoing = t.status === 'in_transit' && t.fromBranchId === branch?.branchId && can('transfer.cancel');
  const takeBack = async () => {
    const reason = window.prompt('Lý do nhận lại hàng chưa tới (ít nhất 5 ký tự):');
    if (!reason || reason.trim().length < 5) return;
    setErr(null);
    try {
      await api(`/inventory/transfers/${id}/return`, { body: { reason: reason.trim() }, idempotencyKey: crypto.randomUUID() });
      r.reload();
      onChange();
    } catch (e) {
      setErr(e as Error);
    }
  };
  return (
    <div className="stack">
      <div className="tf-info">
        <span>
          Mã: <b>{t.code}</b>
        </span>
        <span>
          {t.fromBranchName} → {t.toBranchName}
        </span>
        <span>Chứng từ xuất: {t.shipDocNo ?? '—'}</span>
        {t.needsDms && <span className="error">Xe sang Mã đại lý khác: làm Điều chuyển trên DMS</span>}
      </div>
      <TransferPeople t={{ ...t, lines: t.rawLines, status: t.status === 'received' ? 'received' : 'in_transit' }} />
      <table className="mini">
        <thead>
          <tr>
            <th>STT</th>
            <th>Mã hàng</th>
            <th>Tên hàng</th>
            <th>ĐVT</th>
            <th>Thông số</th>
            <th>Vị trí</th>
            <th>Số khung / serial</th>
            <th className="num">SL chuyển</th>
            <th className="num">Giá trị</th>
          </tr>
        </thead>
        <tbody>
          {t.lines.map((l, i) => (
            <tr key={i}>
              <td>{i + 1}</td>
              <td className="mono">{l.productCode}</td>
              <td>{l.name}</td>
              <td>{l.uom ?? ''}</td>
              <td className="small">{l.spec ?? ''}</td>
              <td>{l.location ?? ''}</td>
              <td className="mono">{l.serial ?? ''}</td>
              <td className="num">{fmtQty(l.qty)}</td>
              <td className="num">{l.value ? fmtMoney(l.value) : ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {t.status === 'draft' && t.fromBranchId === branch?.branchId && (
        <div className="row">
          <Button onClick={() => navigate(`/transfers/${t.id}`)}>Mở phiếu tạm</Button>
        </div>
      )}
      {outgoing && (
        <div className="row">
          <Button kind="secondary" onClick={() => void takeBack()}>
            Nhận lại hàng chưa tới
          </Button>
        </div>
      )}
      <ErrorBox error={err} />
      {incoming && <Incoming t={{ ...t, lines: t.rawLines, status: 'in_transit', shipDocNo: t.code }} onDone={() => (r.reload(), onChange())} />}
    </div>
  );
}

interface EdLine {
  productCode: string;
  name: string;
  uom: string | null;
  /** W32: thông số (nhóm · loại xe · màu) và vị trí lấy từ Hàng hóa. */
  spec?: string;
  location?: string | null;
  serialTracked: boolean;
  qty: string;
  serials: string[];
}

/** Màn tạo / sửa phiếu chuyển (ảnh 2 anh gửi): tìm hàng trên cùng, bảng hàng, cột bên phải: mã phiếu, trạng thái, tổng SL, chuyển tới, ghi chú, Lưu tạm / Hoàn thành. */
// eslint-disable-next-line complexity -- nợ kỹ thuật W51 (docs/no-ky-thuat.md)
export function TransferEditor({ id }: { id?: string }) {
  const { branch, user, can } = useSession();
  const w = useWarehouses();
  const brs = useBranches();
  const draft = useApi<Detail>(id ? `/inventory/transfers/${id}` : null);
  const [fromWh, setFromWh] = useState('');
  const [toBranch, setToBranch] = useState('');
  const [receiver, setReceiver] = useState('');
  const [note, setNote] = useState('');
  const [docs, setDocs] = useState<{ ref: string; name: string }[]>([]);
  const [lines, setLines] = useState<EdLine[]>([]);
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const fromW = w.mine.find((x) => x.id === fromWh) as Warehouse | undefined;
  const kind = fromW?.kind === 'showroom' || fromW?.kind === 'gift' ? fromW.kind : 'main';
  // W42: chỉ người được tạo / sửa phiếu chuyển mới tải dữ liệu soạn phiếu (tồn kho, người nhận).
  const canEdit = can(['transfer.create', 'transfer.update']);
  const stock = useApi<{ productCode: string; qty: string; serials: string[]; value?: string }[]>(canEdit && fromWh ? '/inventory/stock' : null, { warehouseId: fromWh });
  const codes = lines.map((l) => l.productCode).join(',');
  const recv = useApi<Record<string, string>>(canEdit && toBranch && codes ? '/inventory/transfers/stock' : null, { branchId: toBranch, kind, codes });
  const people = useApi<{ id: string; name: string }[]>(canEdit && toBranch ? '/inventory/branch-users' : null, { branchId: toBranch });
  const stockOf = (c: string) => stock.data?.find((s) => s.productCode === c);
  const costOf = (c: string) => {
    const s = stockOf(c);
    // W51 vòng 4: giá vốn bình quân tính bằng Decimal (làm tròn như sổ), không dùng Number.
    return s?.value && new Decimal(s.qty).gt(0) ? new Decimal(s.value).div(s.qty).toDecimalPlaces(0, Decimal.ROUND_HALF_UP) : null;
  };
  // Kho đi mặc định Kho phụ tùng.
  useEffect(() => {
    if (!fromWh && !id && w.main) setFromWh(w.main.id);
  }, [w.main, fromWh, id]);
  // Mở phiếu tạm: nạp lại nội dung.
  useEffect(() => {
    const t = draft.data;
    if (!t) return;
    setFromWh(t.fromWarehouseId);
    setToBranch(t.toBranchId);
    setReceiver(((t as unknown as { receiverId?: string | null }).receiverId ?? '') || '');
    setNote(t.note ?? '');
    setDocs(t.docs ?? []);
    const m = new Map<string, EdLine>();
    for (const l of t.lines) {
      const cur = m.get(l.productCode) ?? { productCode: l.productCode, name: l.name, uom: l.uom, location: l.location, spec: l.spec ?? '', serialTracked: !!l.serial, qty: '0', serials: [] };
      if (l.serial) cur.serials.push(l.serial);
      else cur.qty = String(Number(cur.qty) + Number(l.qty));
      m.set(l.productCode, cur);
    }
    setLines([...m.values()]);
  }, [draft.data]);
  const add = (p: ProductRow) => {
    setLines((ls) => (ls.some((l) => l.productCode === p.productCode) ? ls : [...ls, { productCode: p.productCode, name: p.name, uom: p.uom, spec: specOf(p), location: p.location ?? null, serialTracked: p.tracking === 'serial', qty: p.tracking === 'serial' ? '0' : '1', serials: [] }]));
  };
  const addSerial = (s: string) => {
    setErr(null);
    const hit = stock.data?.find((x) => x.serials.includes(s));
    if (!hit) return setErr(new Error(`${s} không có trong ${fromW?.name ?? 'kho đi'}.`));
    setLines((ls) => {
      const cur = ls.find((l) => l.productCode === hit.productCode);
      if (cur) return ls.map((l) => (l.productCode === hit.productCode && !l.serials.includes(s) ? { ...l, serials: [...l.serials, s] } : l));
      return [...ls, { productCode: hit.productCode, name: hit.productCode, uom: null, serialTracked: true, qty: '0', serials: [s] }];
    });
  };
  const qtyOf = (l: EdLine) => (l.serialTracked ? l.serials.length : Number(l.qty) || 0);
  const totalQty = lines.reduce((s, l) => s + qtyOf(l), 0);
  const totalValue = lines.reduce((s, l) => s.plus((costOf(l.productCode) ?? new Decimal(0)).mul(qtyOf(l))), new Decimal(0));
  const over = lines.filter((l) => !l.serialTracked && qtyOf(l) > Number(stockOf(l.productCode)?.qty ?? 0));
  const body = () => ({
    fromWarehouseId: fromWh,
    toBranchId: toBranch,
    lines: lines.flatMap((l): ({ serial: string } | { productCode: string; qty: string })[] => (l.serialTracked ? l.serials.map((s) => ({ serial: s })) : qtyOf(l) > 0 ? [{ productCode: l.productCode, qty: String(qtyOf(l)) }] : [])),
    note: note.trim() || undefined,
    receiverId: receiver || undefined,
    docs,
  });
  const ok = !!fromWh && !!toBranch && totalQty > 0;
  const save = async (complete: boolean) => {
    setBusy(true);
    setErr(null);
    setDone(null);
    try {
      let tid = id;
      if (!tid) {
        const r = await api<{ transfer: { id: string; code: string } }>('/inventory/transfers', { body: { ...body(), draft: !complete }, idempotencyKey: key });
        tid = r.transfer.id;
        if (!complete) return navigate(`/transfers/${tid}`), setDone(`Đã lưu tạm phiếu ${r.transfer.code}.`);
        return navigate('/transfers');
      }
      if (complete) {
        await api(`/inventory/transfers/${tid}/complete`, { body: body(), idempotencyKey: key });
        return navigate('/transfers');
      }
      await api(`/inventory/transfers/${tid}`, { method: 'PUT', body: body() });
      setDone('Đã lưu tạm.');
      draft.reload();
    } catch (e) {
      // W43 (Gemini vòng 6): rớt mạng / máy chủ lỗi thì có thể phiếu ĐÃ lưu → giữ khóa, bấm lại không tạo phiếu thứ hai.
      // Chỉ đổi khóa khi máy chủ đã từ chối rõ ràng (4xx).
      if (e instanceof ApiError && e.status >= 400 && e.status < 500) setKey(crypto.randomUUID());
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };
  const cancel = async () => {
    if (!id) return navigate('/transfers');
    setBusy(true);
    try {
      await api(`/inventory/transfers/${id}/cancel`, { method: 'POST' });
      navigate('/transfers');
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };
  if (id && draft.data && draft.data.status !== 'draft')
    return (
      <Page title="Chuyển chi nhánh">
        <Notice>Phiếu {draft.data.code} đã chuyển, không sửa được nữa.</Notice>
        <Link to="/transfers" className="m-dup">← Danh sách phiếu chuyển</Link>
      </Page>
    );
  const sources = w.mine.filter((x) => x.kind === 'main' || x.kind === 'showroom' || x.kind === 'gift');
  return (
    <Page title="Chuyển chi nhánh">
      <div className="tf-grid">
        <div className="card stack">
          <DocBar>
            <div className="row">
              <Link to="/transfers">←</Link>
              <strong>Chuyển chi nhánh</strong>
              <ItemSearch label="Tìm hàng chuyển" placeholder={`Tìm hàng trong ${fromW?.name ?? 'kho'}: mã, tên, mã vạch, nhóm, loại xe, màu, vị trí…`} warehouseId={fromWh || undefined} inStock disabled={!fromWh} onPick={add} />
            </div>
            {kind === 'showroom' && <ScanInput mode="code" continuous label="Quét / gõ số khung xe chuyển" onScan={addSerial} />}
          </DocBar>
          <div className="inv-table doc-lines">
          <table className="table">
            <thead>
              <tr>
                <th>STT</th>
                <th>Mã hàng</th>
                <th>Tên hàng</th>
                <th>ĐVT</th>
                <th>Thông số</th>
                <th>Vị trí</th>
                <th className="num">Tồn kho</th>
                <th className="num">Tồn kho nhận</th>
                <th>SL chuyển</th>
                <th className="num">Giá chuyển</th>
                <th className="num">Thành tiền</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {lines.length === 0 && (
                <tr>
                  <td colSpan={12} className="muted">
                    Tìm hàng ở ô trên để thêm vào phiếu.
                  </td>
                </tr>
              )}
              {lines.map((l, i) => {
                const s = stockOf(l.productCode);
                const cost = costOf(l.productCode);
                return (
                  <tr key={l.productCode} className={over.includes(l) ? 'row-warn' : ''}>
                    <td>{i + 1}</td>
                    <td className="mono">{l.productCode}</td>
                    <td>{l.name}</td>
                    <td>{l.uom ?? ''}</td>
                    <td className="small">{l.spec ?? ''}</td>
                    <td className="small">{l.location ?? ''}</td>
                    <td className="num">{fmtQty(s?.qty ?? '0')}</td>
                    <td className="num">{toBranch ? fmtQty(recv.data?.[l.productCode] ?? '0') : ''}</td>
                    <td>
                      {l.serialTracked ? (
                        <div className="tf-serials">
                          {(s?.serials ?? l.serials).map((v) => (
                            <label key={v} className="small mono">
                              <input type="checkbox" checked={l.serials.includes(v)} onChange={(e) => setLines((ls) => ls.map((x) => (x.productCode === l.productCode ? { ...x, serials: e.target.checked ? [...x.serials, v] : x.serials.filter((y) => y !== v) } : x)))} /> {v}
                            </label>
                          ))}
                        </div>
                      ) : (
                        <Input aria-label={`SL chuyển ${l.productCode}`} inputMode="numeric" value={l.qty} style={{ width: 70, textAlign: 'center' }} onChange={(e) => setLines((ls) => ls.map((x) => (x.productCode === l.productCode ? { ...x, qty: e.target.value.replace(/\D/g, '') } : x)))} />
                      )}
                    </td>
                    <td className="num">{cost !== null ? fmtMoney(cost.toFixed(0)) : ''}</td>
                    <td className="num">{cost !== null ? fmtMoney(cost.mul(qtyOf(l)).toFixed(0)) : ''}</td>
                    <td>
                      <button type="button" className="x-btn" aria-label={`Bỏ ${l.productCode}`} onClick={() => setLines((ls) => ls.filter((x) => x.productCode !== l.productCode))}>
                        ×
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          </div>
          {over.length > 0 && <Notice tone="warn">Chuyển nhiều hơn tồn: {over.map((l) => l.productCode).join(', ')}.</Notice>}
          <p className="small muted">Thông tin hàng (tên, ĐVT, vị trí, thông số) dùng chung mọi chi nhánh. Phiếu chỉ trừ số lượng ở chi nhánh chuyển và cộng ở chi nhánh nhận khi bên nhận bấm nhận.</p>
        </div>
        <aside className="card stack tf-side">
          <div className="small muted">
            {branch?.name} · {user?.username}
          </div>
          <dl className="tf-dl">
            <dt>Mã chuyển hàng</dt>
            <dd>{draft.data?.code ?? <span className="muted">Mã phiếu tự động</span>}</dd>
            <dt>Trạng thái</dt>
            <dd>Phiếu tạm</dd>
            <dt>Tổng số lượng</dt>
            <dd>{totalQty}</dd>
            <dt>Giá trị chuyển</dt>
            <dd>{fmtMoney(totalValue.toFixed(0))}</dd>
          </dl>
          <label className="field">
            <span className="field-label">Chuyển từ kho</span>
            <Select aria-label="Chuyển từ kho" value={fromWh} onChange={(e) => {
                // W43 (Gemini vòng 7): đổi kho đi xóa dòng đã chọn (tồn khác kho) → hỏi trước khi đang có dòng.
                if (lines.length && !window.confirm('Đổi kho đi sẽ bỏ các dòng hàng đã chọn. Đổi?')) return;
                setFromWh(e.target.value);
                setLines([]);
              }}>
              {sources.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </Select>
          </label>
          <label className="field">
            <span className="field-label">Chuyển tới</span>
            <Select aria-label="Chuyển tới" value={toBranch} onChange={(e) => (setToBranch(e.target.value), setReceiver(''))}>
              <option value="">Chọn chi nhánh</option>
              {brs
                .filter((b) => b.id !== branch?.branchId)
                .map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
            </Select>
          </label>
          {toBranch && <span className="small muted">Hàng vào {WAREHOUSE_KIND[kind]} của chi nhánh nhận.</span>}
          {toBranch && (
            <label className="field">
              <span className="field-label">Người nhận</span>
              <Select aria-label="Người nhận" value={receiver} onChange={(e) => setReceiver(e.target.value)}>
                <option value="">Chọn người nhận</option>
                {(people.data ?? []).map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
              </Select>
            </label>
          )}
          <Textarea aria-label="Ghi chú" placeholder="Ghi chú" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
          <DocInput value={docs} onChange={setDocs} hint="Phiếu giao hàng, biên bản bàn giao, ảnh hàng" />
          <ErrorBox error={err} />
          {done && <Notice tone="ok">{done}</Notice>}
          <div className="pay-actions m-actbar">
            <Button kind="secondary" busy={busy} disabled={!ok} onClick={() => save(false)}>
              Lưu tạm
            </Button>
            <Button busy={busy} disabled={!ok || over.length > 0} onClick={() => save(true)}>
              Hoàn thành
            </Button>
          </div>
          {id && (
            <Button kind="ghost" busy={busy} onClick={cancel}>
              Hủy phiếu tạm
            </Button>
          )}
          <p className="small muted">Lưu tạm: chưa trừ kho, sửa tiếp được. Hoàn thành: xuất kho, hàng nằm "Đang chuyển" tới khi chi nhánh nhận bấm nhận.</p>
        </aside>
      </div>
    </Page>
  );
}

