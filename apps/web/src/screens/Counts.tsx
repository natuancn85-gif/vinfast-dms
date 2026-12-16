/**
 * Kiểm kê trên điện thoại (T04): quét xe cả kho (thứ Hai), đếm phụ tùng xoay vòng theo kệ đến lượt.
 * Đếm phụ tùng là đếm mù: không hiện số sổ trước khi gửi. Mỗi lần quét lưu ngay (mất mạng thì vào hàng đợi).
 */
import { useEffect, useRef, useState } from 'react';
import { CheckList, FilterGroup, ListLayout, SearchBar, TimeFilter, inTime, matchText, timeDefault, usePager } from '../components/ListKit';
import { Queued } from '../components/QueueResult';
import { ScanInput } from '../components/ScanInput';
import { DocBar } from '../components/StickyKit';
import { Button, DataTable, Empty, ErrorBox, Input, Loading, Notice, Page, Select } from '../components/ui';
import { api, ApiError } from '../lib/api';
import { fmtDateTime, fmtQty } from '../lib/format';
import { dropQueued, sendOrQueue } from '../lib/offline-queue';
import { Link, navigate } from '../lib/router';
import { useSession } from '../lib/session';
import { useApi } from '../lib/use-api';
import { useWarehouses } from '../lib/warehouses';

interface Count {
  id: string;
  warehouseId: string;
  kind: 'vehicle_scan' | 'cycle';
  status: 'open' | 'submitted' | 'approved' | 'rejected';
  locationIds: string[];
  createdAt: string;
  submittedAt: string | null;
}
interface CountDetail extends Count {
  lines: { productCode: string; serial: string | null; locationId: string | null; expected: string | null; counted: string | null }[];
  /** W42: vai trò không tick "Kiểm kho: xem tồn kho" = kiểm mù (máy chủ không gửi số trên sổ). */
  blind?: boolean;
}
interface Due {
  shelves: { id: string; code: string; lastCounted: string | null }[];
  fastMovers: { productCode: string; out4w: string }[];
}
const KIND = { vehicle_scan: 'Quét xe cả kho', cycle: 'Đếm phụ tùng theo kệ' };
const STATUS = { open: 'Đang đếm', submitted: 'Đã gửi, chờ duyệt', approved: 'Đã duyệt', rejected: 'Không duyệt' };

export function Counts({ mode }: { mode?: 'new' } = {}) {
  const w = useWarehouses();
  const list = useApi<Count[]>('/inventory/counts');
  const [wh, setWh] = useState('');
  const [kind, setKind] = useState<Count['kind']>('cycle');
  const due = useApi<Due>(wh && kind === 'cycle' ? '/inventory/counts/due' : null, { warehouseId: wh });
  const [shelves, setShelves] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const [key] = useState(() => crypto.randomUUID());
  const [text, setText] = useState('');
  const [fWh, setFWh] = useState<string[]>([]);
  const [fStatus, setFStatus] = useState<Count['status'][]>([]);
  const [fKind, setFKind] = useState<Count['kind'][]>([]);
  const [time, setTime] = useState(timeDefault('all'));
  useEffect(() => {
    if (!wh && w.main) setWh(w.main.id);
  }, [wh, w.main]);
  useEffect(() => setShelves((due.data?.shelves ?? []).map((s) => s.id)), [due.data]);
  const whName = (id: string) => w.all.find((x) => x.id === id)?.name ?? '';
  const locs = w.all.find((x) => x.id === wh)?.locations ?? [];

  const start = async () => {
    setBusy(true);
    setErr(null);
    try {
      const c = await api<Count>('/inventory/counts', { body: { warehouseId: wh, kind, locationIds: kind === 'cycle' && shelves.length ? shelves : undefined }, idempotencyKey: key });
      navigate(`/counts/${c.id}`);
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };

  const shelfCodes = (c: Count) => {
    const ls = w.all.find((x) => x.id === c.warehouseId)?.locations ?? [];
    return c.locationIds.map((id) => ls.find((l) => l.id === id)?.code ?? '').filter(Boolean).join(', ');
  };
  // W31: danh sách phiếu như KiotViet: lọc bên trái, tìm, dòng tổng, nút "+ Kiểm kho" góc trên.
  const all = list.data ?? [];
  const rows = all.filter(
    (c) =>
      (!fStatus.length || fStatus.includes(c.status)) &&
      (!fWh.length || fWh.includes(c.warehouseId)) &&
      (!fKind.length || fKind.includes(c.kind)) &&
      inTime(c.createdAt, time) &&
      matchText(text, [KIND[c.kind], whName(c.warehouseId), STATUS[c.status], shelfCodes(c)]),
  );
  const { view, pager } = usePager(rows, 'phiếu', JSON.stringify([text, fStatus, fWh, fKind, time]));
  // W43 (người thử 09/12): mọi hook phải gọi TRƯỚC lệnh return sớm. Trước đây usePager nằm sau,
  // từ danh sách bấm "+ Kiểm kho" (cùng khung) làm React lệch số hook → trắng cả app.
  if (mode === 'new')
    return (
      <Page title="Kiểm kho">
        <div className="row">
          <Link to="/counts" className="m-dup">← Danh sách phiếu kiểm kho</Link>
        </div>
      <div className="card stack">
        <h2>Tạo phiếu kiểm kho</h2>
        <span className="field-label">Kiểm kho nào (W28: mỗi kho của chi nhánh một phiếu)</span>
        <div className="wh-tabs" role="group" aria-label="Kho">
          {w.mine.map((x) => (
            <button
              key={x.id}
              type="button"
              className={`wh-tab${wh === x.id ? ' on' : ''}`}
              onClick={() => {
                setWh(x.id);
                // Kho xe: quét số khung; kho khác: đếm theo mã.
                setKind(x.kind === 'showroom' ? 'vehicle_scan' : 'cycle');
              }}
            >
              <strong>{x.name}</strong>
              <span className="small">{x.kind === 'showroom' ? 'Quét số khung từng xe' : 'Đếm theo mã hàng'}</span>
            </button>
          ))}
        </div>
        <Select
          value={kind}
          onChange={(e) => {
            const k = e.target.value as Count['kind'];
            setKind(k);
            // W26: quét xe thì mặc định Kho xe; đếm phụ tùng thì Kho phụ tùng.
            const to = k === 'vehicle_scan' ? w.vehicles : w.main;
            if (to) setWh(to.id);
          }}
          aria-label="Loại kiểm kê"
        >
          <option value="cycle">{KIND.cycle}</option>
          <option value="vehicle_scan">{KIND.vehicle_scan}</option>
        </Select>
        {kind === 'cycle' && (
          <>
            {due.data && (
              <p className="small muted">
                Hôm nay đến lượt: {due.data.shelves.map((s) => s.code).join(', ') || 'không có kệ nào'}
                {due.data.fastMovers.length > 0 && `. Mã bán chạy nên đếm: ${due.data.fastMovers.map((m) => m.productCode).join(', ')}`}
              </p>
            )}
            {locs.length > 0 && (
              <div className="chips">
                {locs.map((l) => (
                  <button
                    key={l.id}
                    type="button"
                    className={`chip${shelves.includes(l.id) ? ' on' : ''}`}
                    onClick={() => setShelves((s) => (s.includes(l.id) ? s.filter((x) => x !== l.id) : [...s, l.id]))}
                  >
                    {l.code}
                  </button>
                ))}
              </div>
            )}
            {!locs.length && <p className="small muted">Kho này chưa chia kệ: đếm cả kho.</p>}
          </>
        )}
        <ErrorBox error={err} />
        <Button busy={busy} disabled={!wh} onClick={start}>
          Bắt đầu đếm
        </Button>
      </div>
      </Page>
    );
  return (
    <Page title="Kiểm kho">
      <ListLayout
        filters={
          <>
            <FilterGroup title="Trạng thái">
              <CheckList options={Object.entries(STATUS) as [Count['status'], string][]} value={fStatus} onChange={setFStatus} />
            </FilterGroup>
            <FilterGroup title="Kho">
              <CheckList options={w.mine.map((x) => [x.id, x.name] as const)} value={fWh} onChange={setFWh} />
            </FilterGroup>
            <FilterGroup title="Loại kiểm">
              <CheckList options={Object.entries(KIND) as [Count['kind'], string][]} value={fKind} onChange={setFKind} />
            </FilterGroup>
            <FilterGroup title="Thời gian">
              <TimeFilter value={time} onChange={setTime} />
            </FilterGroup>
            <Button kind="ghost" onClick={() => (setFStatus([]), setFWh([]), setFKind([]), setText(''), setTime(timeDefault('all')))}>
              Bỏ hết lọc
            </Button>
          </>
        }
        search={<SearchBar label="Tìm phiếu kiểm" placeholder="Theo kho, kệ, loại, trạng thái…" value={text} onChange={setText} />}
        actions={
          <Link to="/counts/new" className="btn btn-primary">
            + Kiểm kho
          </Link>
        }
      >
        {list.loading && !list.data && <Loading />}
        <ErrorBox error={list.error} onRetry={list.reload} />
        {list.data && (
          <div className="inv-table card">
            <table className="table">
              <thead>
                <tr>
                  <th>Thời gian tạo</th>
                  <th>Ngày gửi</th>
                  <th>Loại</th>
                  <th>Kho</th>
                  <th>Kệ</th>
                  <th>Trạng thái</th>
                </tr>
              </thead>
              <tbody>
                <tr className="inv-total">
                  <td>{rows.length} phiếu</td>
                  <td colSpan={4} className="small">
                    Đang đếm {rows.filter((c) => c.status === 'open').length} · Chờ duyệt {rows.filter((c) => c.status === 'submitted').length}
                  </td>
                  <td />
                </tr>
                {view.length === 0 && (
                  <tr>
                    <td colSpan={6} className="muted">
                      Không có phiếu nào khớp điều kiện tìm.
                    </td>
                  </tr>
                )}
                {view.map((c) => (
                  <tr key={c.id} className="clickable" onClick={() => navigate(`/counts/${c.id}`)}>
                    <td>{fmtDateTime(c.createdAt)}</td>
                    <td>{c.submittedAt ? fmtDateTime(c.submittedAt) : ''}</td>
                    <td>{KIND[c.kind]}</td>
                    <td>{whName(c.warehouseId)}</td>
                    <td>{shelfCodes(c) || 'Cả kho'}</td>
                    <td>{STATUS[c.status]}</td>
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

export function CountSession({ id }: { id: string }) {
  const { branch } = useSession();
  const w = useWarehouses();
  const d = useApi<CountDetail>(`/inventory/counts/${id}`);
  const [seen, setSeen] = useState<string[]>([]);
  const [qty, setQty] = useState<Record<string, string>>({});
  const chain = useRef<Promise<void>>(Promise.resolve());
  const latest = useRef<unknown>(null);
  const [shelf, setShelf] = useState<string>('');
  const [queued, setQueued] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [result, setResult] = useState<{ status: string; diffs: { productCode: string; serial: string | null; expected: string; counted: string; diff: string }[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const loaded = useRef(false);

  useEffect(() => {
    if (!d.data || loaded.current) return;
    loaded.current = true;
    setSeen(d.data.lines.filter((l) => l.serial && l.counted === '1').map((l) => l.serial!));
    const q: Record<string, string> = {};
    for (const l of d.data.lines) if (!l.serial && l.counted !== null) q[`${l.locationId ?? ''}|${l.productCode}`] = l.counted;
    setQty(q);
    setShelf(d.data.locationIds[0] ?? '');
  }, [d.data]);

  if (d.loading && !d.data) return <Loading />;
  if (!d.data) return <ErrorBox error={d.error} onRetry={d.reload} />;
  const c = d.data;
  const locs = w.all.find((x) => x.id === c.warehouseId)?.locations ?? [];
  const shelfCode = (lid: string | null) => locs.find((l) => l.id === lid)?.code ?? '';
  const editable = c.status === 'open';

  // W20: lưu lần lượt, chỉ gửi bản MỚI NHẤT (quét nhanh hai lần không để lần cũ về sau ghi đè lần mới).
  const save = (entry: unknown) => {
    latest.current = entry;
    chain.current = chain.current.then(async () => {
      if (latest.current !== entry) return; // đã có bản mới hơn, bản này bỏ qua
      setErr(null);
      try {
        const r = await sendOrQueue({ method: 'PUT', path: `/inventory/counts/${id}/entries`, key: `count-${id}`, label: 'Lưu số đếm', branchId: branch!.branchId, body: entry });
        setQueued(r.queued);
      } catch (e) {
        setErr(e instanceof Error ? e.message : String(e));
      }
    });
    return chain.current;
  };
  const partsEntry = (q: Record<string, string>) => ({
    // W43 (Gemini H3): ô xóa trắng gửi null để máy chủ bỏ số đã đếm trước đó.
    counts: Object.entries(q).map(([k, v]) => {
      const [loc, code] = k.split('|');
      return { productCode: code!, locationId: loc || null, qty: v === '' ? null : v };
    }),
  });

  const onVehicle = (s: string) => {
    if (seen.includes(s)) return;
    const next = [...seen, s];
    setSeen(next);
    void save({ serials: next });
  };
  const onPart = (code: string) => {
    const k = `${shelf}|${code}`;
    const next = { ...qty, [k]: String(Number(qty[k] ?? '0') + 1) };
    setQty(next);
    void save(partsEntry(next));
  };
  const submit = async () => {
    setBusy(true);
    setErr(null);
    try {
      // Gửi chắc chắn số mới nhất trước khi chốt. W20: chờ lần lưu đang chạy, bỏ bản lưu cũ còn trong hàng đợi (không gửi đè sau khi chốt).
      await chain.current;
      dropQueued(`count-${id}`);
      await api(`/inventory/counts/${id}/entries`, { method: 'PUT', body: c.kind === 'vehicle_scan' ? { serials: seen } : partsEntry(qty) });
      try {
        setResult(await api(`/inventory/counts/${id}/submit`, { body: {} }));
      } catch (e) {
        // W23: còn mã chưa đếm: hỏi rõ không thấy = 0 hay chỉ đếm một phần (không lặng lẽ coi là khớp).
        if (!(e instanceof ApiError) || e.code !== 'COUNT_BLANK_LINES') throw e;
        const zero = window.confirm(`${e.message}\n\nBấm OK: các mã chưa đếm tính là 0 (ghi thiếu).\nBấm Hủy: để chọn bỏ qua các mã đó.`);
        if (!zero && !window.confirm('Bỏ qua các mã chưa đếm (chỉ chốt các mã đã đếm)?')) return;
        setResult(await api(`/inventory/counts/${id}/submit`, { body: { blank: zero ? 'zero' : 'skip' } }));
      }
      d.reload();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const vehicles = c.lines.filter((l) => l.serial);
  const partKeys = [...new Set([...c.lines.filter((l) => !l.serial).map((l) => `${l.locationId ?? ''}|${l.productCode}`), ...Object.keys(qty)])].filter(
    (k) => !shelf || k.startsWith(`${shelf}|`) || !c.locationIds.length,
  );

  return (
    <Page title={`${KIND[c.kind]} · ${w.all.find((x) => x.id === c.warehouseId)?.name ?? ''}`} actions={<Link to="/counts">Kiểm kê</Link>}>
      <p className="muted small">
        {STATUS[c.status]} · mở {fmtDateTime(c.createdAt)}
      </p>
      {editable && c.kind === 'vehicle_scan' && (
        <>
          <DocBar className="doc-bar--plain">
          <ScanInput mode="vin" label="Quét số khung" onScan={onVehicle} autoFocus />
          <p style={{ margin: 0 }}>
            {c.blind ? (
              <>
                Đã quét <strong>{seen.length}</strong> xe <span className="small muted">(kiểm mù: không hiện số trên sổ)</span>
              </>
            ) : (
              <>
                Đã quét <strong>{seen.length}</strong> / sổ kho {vehicles.filter((l) => l.expected !== '0').length} xe
              </>
            )}
          </p>
          </DocBar>
          <ul className="scan-list">
            {vehicles
              .filter((l) => l.expected !== '0')
              .map((l) => (
                <li key={l.serial} className={seen.includes(l.serial!) ? 'ok' : undefined}>
                  <span className="mono">{l.serial}</span>
                  <span className="small">{seen.includes(l.serial!) ? '✓' : 'chưa thấy'}</span>
                </li>
              ))}
            {seen
              .filter((s) => !vehicles.some((l) => l.serial === s && l.expected !== '0'))
              .map((s) => (
                <li key={s} className="warn">
                  <span className="mono">{s}</span>
                  <span className="small">thấy thêm (sổ kho này không có)</span>
                </li>
              ))}
          </ul>
        </>
      )}
      {editable && c.kind === 'cycle' && (
        <>
          <DocBar className="doc-bar--plain">
          {c.locationIds.length > 0 && (
            <div className="chips">
              {c.locationIds.map((lid) => (
                <button key={lid} type="button" className={`chip${shelf === lid ? ' on' : ''}`} onClick={() => setShelf(lid)}>
                  Kệ {shelfCode(lid)}
                </button>
              ))}
            </div>
          )}
          <ScanInput mode="code" label="Quét mã phụ tùng (mỗi lần quét +1)" onScan={onPart} autoFocus />
          </DocBar>
          {partKeys.length ? (
            <ul className="scan-list">
              {partKeys.map((k) => {
                const code = k.split('|')[1]!;
                return (
                  <li key={k}>
                    <span className="mono">{code}</span>
                    <Input
                      type="number"
                      inputMode="decimal"
                      min={0}
                      aria-label={`Số đếm ${code}`}
                      value={qty[k] ?? ''}
                      placeholder="đếm"
                      onChange={(e) => setQty((q) => ({ ...q, [k]: e.target.value }))}
                      onBlur={() => void save(partsEntry(qty))}
                      style={{ width: 90 }}
                    />
                  </li>
                );
              })}
            </ul>
          ) : (
            <Empty>Kệ này trên sổ không có mã nào. Quét mã thấy trên kệ.</Empty>
          )}
        </>
      )}
      {queued && <Queued />}
      {err && <ErrorBox error={err} />}
      {editable && (
        <div className="m-actbar">
          <Button busy={busy} onClick={submit}>
            Gửi kết quả đếm
          </Button>
        </div>
      )}
      {result && <Notice tone={result.diffs.length ? 'warn' : 'ok'}>{result.diffs.length ? `Lệch ${result.diffs.length} dòng, đã gửi quản lý duyệt.` : 'Khớp sổ. Xong.'}</Notice>}
      {!editable && (
        <DataTable
          rows={c.blind ? c.lines : c.lines.filter((l) => (l.counted ?? '0') !== l.expected)}
          rowKey={(l) => `${l.locationId}|${l.productCode}|${l.serial}`}
          columns={[
            { key: 'c', label: 'Mã / số khung', render: (l) => <span className="mono">{l.serial ?? l.productCode}</span> },
            { key: 'k', label: 'Kệ', render: (l) => shelfCode(l.locationId) },
            ...(c.blind ? [] : [{ key: 'e', label: 'Sổ', align: 'right' as const, render: (l: CountDetail['lines'][number]) => fmtQty(l.expected ?? '0') }]),
            { key: 'n', label: 'Đếm', align: 'right', render: (l) => fmtQty(l.counted ?? '0') },
          ]}
        />
      )}
    </Page>
  );
}
