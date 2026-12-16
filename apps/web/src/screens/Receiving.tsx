/**
 * Nhận hàng trên điện thoại (T05): quét số khung liên tục rồi bấm Nhận; DO phụ tùng nhận đủ một chạm hoặc sửa dòng lệch.
 * Mất mạng: lệnh nằm ở hàng đợi, tự gửi lại (cùng Idempotency-Key, không ra hai phiếu).
 */
import { useEffect, useRef, useState } from 'react';
import { CancelDoc } from '../components/CancelDoc';
import { Queued } from '../components/QueueResult';
import { ScanInput } from '../components/ScanInput';
import { DocBar } from '../components/StickyKit';
import { Button, Empty, ErrorBox, Field, Input, Loading, Notice, Page, Select } from '../components/ui';
import { api, ApiError, newKey } from '../lib/api';
import { fmtDate, fmtDateTime, fmtMoney, fmtQty } from '../lib/format';
import { sendOrQueue } from '../lib/offline-queue';
import { useSession } from '../lib/session';
import { CheckList, FilterGroup, ListLayout, SearchBar, TimeFilter, inTime, matchText, timeDefault, usePager } from '../components/ListKit';
import { Link } from '../lib/router';
import { useApi } from '../lib/use-api';
import { SupplierPick } from '../components/SupplierForm';
import { Decimal } from '@vin/shared';
import { ItemSearch, specOf } from '../components/ItemSearch';
import type { ProductRow } from './Products';
import { useWarehouses, whLabel } from '../lib/warehouses';
import { NewItem } from './Catalog';
import { moneyPaste } from '../components/Payments';

interface ScannedVehicle {
  vin: string;
  status: 'in_stock' | 'on_do' | 'stub';
  dmsDoNo: string | null;
  productCode: string | null;
  productName: string | null;
  uom?: string | null;
  spec?: string;
  unitCost: string | null;
  engineNo: string | null;
  batterySerials: string[];
}
interface DoLineView {
  productCode: string;
  productName: string | null;
  /** Tên trên file DMS (khi khác tên trong Hàng hóa). */
  dmsName?: string | null;
  uom?: string | null;
  spec?: string;
  location?: string | null;
  qty: number;
  /** W45: đã nhận ở các phiếu trước (DO nhận thiếu, nhận tiếp). */
  qtyReceived?: string;
}
interface PendingDo {
  dmsDoNo: string;
  pgiAt: string | null;
  received: boolean;
  remaining?: boolean;
  dmsConfirmed: boolean;
  lines: DoLineView[];
}

const STATUS: Record<ScannedVehicle['status'], string> = { on_do: 'Có trên DO', stub: 'Chưa có trên file DMS: nhập tay', in_stock: 'Đã ở trong kho' };
/** W52: giá nhập dạng số đồng (bỏ phần lẻ của giá trên DO). */
const costDigits = (x: string | null | undefined) => (x && Number(x) > 0 ? new Decimal(x).toFixed(0) : '');

/** W26: xe nhập vào Kho xe, phụ tùng / pin / phụ kiện vào Kho phụ tùng; quà, hàng ngoài chọn kho (có Kho quà tặng). */
export function WarehousePick({ value, onChange, prefer = 'main', verb = 'Nhập vào' }: { value: string; onChange: (v: string) => void; prefer?: 'main' | 'showroom' | 'gift'; verb?: string }) {
  const w = useWarehouses();
  const mainId = (w.of(prefer) ?? w.main)?.id;
  useEffect(() => {
    if (!value && mainId) onChange(mainId);
  }, [value, mainId, onChange]);
  return (
    <Select value={value} onChange={(e) => onChange(e.target.value)} aria-label={`${verb} kho`}>
      {w.mine.map((x) => (
        <option key={x.id} value={x.id}>
          {verb}: {whLabel(x)}
        </option>
      ))}
    </Select>
  );
}

type Tab = 'veh' | 'parts' | 'manual';
const TABS: [Tab, string][] = [
  ['veh', 'Xe (quét số khung)'],
  ['parts', 'Phụ tùng theo DO'],
  ['manual', 'Hàng ngoài'],
];

/** Phần trên của phiếu nhập: quay lại, tiêu đề, loại phiếu, ô tìm/quét. */
function Head({ tab, setTab, children }: { tab: Tab; setTab: (t: Tab) => void; children?: React.ReactNode }) {
  // W52: ô tìm / quét / thêm hàng dính trên cùng khi kéo danh sách dài xuống.
  return (
    <DocBar>
      <div className="row">
        {/* W49: điện thoại đã có nút X + tiêu đề ở trên: ẩn bản trùng (m-dup). */}
        <Link to="/receiving" aria-label="Quay lại danh sách" className="m-dup">
          ←
        </Link>
        <strong className="m-dup">Nhập hàng</strong>
        <div className="chips" style={{ margin: 0 }}>
          {TABS.map(([k, l]) => (
            <button key={k} type="button" className={`chip${tab === k ? ' on' : ''}`} onClick={() => setTab(k)}>
              {l}
            </button>
          ))}
        </div>
      </div>
      {children}
    </DocBar>
  );
}

function SideTop() {
  const { branch, user } = useSession();
  return (
    <div className="small muted">
      {branch?.name} · {user?.username}
    </div>
  );
}

/** W37: một dòng xe trên phiếu: chọn dòng xe (mã hàng) rồi gõ số khung, hoặc quét số khung lấy từ DMS. */
interface VehLine extends ScannedVehicle {
  key: string;
  /** Đang chờ gõ số khung (dòng xe đã chọn, chưa có số khung). */
  draft?: boolean;
  warn?: string;
  /** Số khung không nhận được (sai, trùng, đã trong kho…). */
  bad?: boolean;
  /** W52 (anh dặn 16/12/2026): giá nhập gõ tay (số đồng). Có giá trên DO thì điền sẵn, sửa được. Trống = nhận tạm. */
  cost: string;
}
const lineKey = () => crypto.randomUUID();
const VIN_RE = /^[A-HJ-NPR-Z0-9]{17}$/;

function Vehicles({ tab, setTab }: { tab: Tab; setTab: (t: Tab) => void }) {
  const { branch } = useSession();
  const [wh, setWh] = useState('');
  const [list, setList] = useState<VehLine[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [queued, setQueued] = useState(false);
  const [adding, setAdding] = useState(false);
  const focusKey = useRef<string | null>(null);

  /** Hỏi máy chủ số khung: có trên DO / chưa có trên DMS / đã ở trong kho. */
  const lookup = async (vin: string): Promise<ScannedVehicle | string> => {
    try {
      const v = await api<ScannedVehicle>(`/receiving/vehicles/${encodeURIComponent(vin)}`);
      if (v.status === 'in_stock') return `${vin}: xe đã ở trong kho, không nhận lại.`;
      return v;
    } catch (e) {
      // Mất mạng lúc quét: vẫn cho nhận tạm, máy chủ kiểm lại khi gửi.
      if (e instanceof ApiError && e.code === 'NETWORK') return { vin, status: 'stub', dmsDoNo: null, productCode: null, productName: null, unitCost: null, engineNo: null, batterySerials: [] };
      return e instanceof Error ? e.message : String(e);
    }
  };

  const scan = async (vin: string) => {
    setErr(null);
    setDone(null);
    setQueued(false);
    if (list.some((v) => v.vin === vin)) return setErr(`${vin} đã có trên phiếu.`);
    const v = await lookup(vin);
    if (typeof v === 'string') return setErr(v);
    if (v.status === 'stub' && !v.productCode) return setErr(`${vin} chưa có trên file DMS. Tìm dòng xe ở ô trên, chọn, rồi gõ số khung vào dòng đó để nhận tạm.`);
    setList((l) => [...l, { ...v, key: lineKey(), cost: costDigits(v.unitCost) || sameCost(l, v.productCode) }]);
  };

  /** W52: giá đã gõ ở một xe cùng dòng trên phiếu (để khỏi gõ lại từng xe). */
  const sameCost = (l: VehLine[], code: string | null) => (code ? (l.find((x) => x.productCode === code && x.cost)?.cost ?? '') : '');

  /** Chọn dòng xe: thêm một dòng chờ gõ số khung. Giá nhập điền sẵn: giá xe cùng dòng trên phiếu, không có thì giá nhập lần trước. */
  const pick = (p: ProductRow) => {
    setErr(null);
    setDone(null);
    const k = lineKey();
    focusKey.current = k;
    setList((l) => [
      ...l,
      { key: k, draft: true, vin: '', status: 'stub', dmsDoNo: null, productCode: p.productCode, productName: p.name, uom: p.uom, spec: specOf(p), unitCost: null, engineNo: null, batterySerials: [], cost: sameCost(l, p.productCode) || costDigits(p.lastCost) },
    ]);
  };

  /** W52: gõ giá một xe → các xe cùng dòng chưa có giá điền theo. */
  const setCost = (k: string, cost: string) =>
    setList((l) => {
      const me = l.find((x) => x.key === k);
      return l.map((x) => (x.key === k ? { ...x, cost } : me?.productCode && x.productCode === me.productCode && !x.cost && cost ? { ...x, cost } : x));
    });

  const set = (k: string, patch: Partial<VehLine>) => setList((l) => l.map((x) => (x.key === k ? { ...x, ...patch } : x)));

  /** Gõ xong số khung ở dòng đã chọn dòng xe: kiểm với DMS. */
  const confirmVin = async (line: VehLine, raw: string) => {
    const vin = raw.trim().toUpperCase();
    if (!vin) return;
    if (!VIN_RE.test(vin)) return set(line.key, { vin, bad: true, warn: 'Số khung 17 ký tự, không có I, O, Q.' });
    if (list.some((x) => x.key !== line.key && x.vin === vin)) return set(line.key, { vin, bad: true, warn: 'Số khung này đã có ở dòng khác.' });
    const v = await lookup(vin);
    if (typeof v === 'string') return set(line.key, { vin, bad: true, warn: v });
    const other = v.productCode && v.productCode !== line.productCode;
    set(line.key, {
      ...v,
      productCode: v.productCode ?? line.productCode,
      productName: v.productCode ? v.productName : line.productName,
      uom: v.uom ?? line.uom,
      spec: v.spec || line.spec,
      // Xe chưa có trên DMS: giữ số máy, pin anh gõ tay.
      engineNo: v.engineNo ?? line.engineNo,
      batterySerials: v.batterySerials.length ? v.batterySerials : line.batterySerials,
      // W52: giá đã gõ giữ nguyên; chưa gõ mà DO có giá thì điền giá DO.
      cost: line.cost || costDigits(v.unitCost),
      draft: false,
      bad: false,
      warn: other ? `DMS ghi xe này là ${v.productCode}, đã đổi theo DMS.` : undefined,
    });
  };

  const receive = async () => {
    setBusy(true);
    setErr(null);
    try {
      const ok = list.filter((v) => !v.draft && !v.bad && VIN_RE.test(v.vin));
      const r = await sendOrQueue<{ receipt: { docNo?: string } }>({
        path: '/receiving/vehicles',
        key,
        label: `Nhận ${ok.length} xe`,
        branchId: branch!.branchId,
        body: { warehouseId: wh, vehicles: ok.map((v) => ({ vin: v.vin, engineNo: v.engineNo || undefined, batterySerial: v.batterySerials[0] || undefined, productCode: v.productCode ?? undefined, unitCost: v.cost || undefined })) },
      });
      if (r.queued) setQueued(true);
      else setDone(`Đã nhận ${ok.length} xe.`);
      setList([]);
      setKey(crypto.randomUUID());
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const ready = list.filter((v) => !v.draft && !v.bad && VIN_RE.test(v.vin));
  const pending = list.filter((v) => v.draft || v.bad || !VIN_RE.test(v.vin));
  const total = ready.reduce((s, v) => s.plus(v.cost || 0), new Decimal(0));
  // Xe có trên DO mà ô giá trống (người không được xem giá nhập): máy chủ lấy giá trên DO.
  const noCost = ready.filter((v) => !v.cost && v.status !== 'on_do').length;
  const dos = [...new Set(list.map((v) => v.dmsDoNo).filter(Boolean))];

  return (
    <div className="tf-grid">
      <div className="card stack">
        <Head tab={tab} setTab={setTab}>
          <div className="rcv-find">
            <ItemSearch label="Tìm dòng xe" placeholder="Tìm xe theo tên, mã hàng, dòng xe, màu, số khung…" kinds="vehicle" showPrice onPick={pick} />
            <button type="button" className="btn btn-secondary rcv-plus" title="Thêm mã xe mới vào Hàng hóa" aria-label="Thêm hàng hóa mới" onClick={() => setAdding(true)}>
              +
            </button>
            <ScanInput mode="vin" label="Quét số khung" onScan={scan} />
          </div>
          <p className="small muted" style={{ margin: 0 }}>
            Tìm dòng xe, chọn, rồi gõ số khung, số máy, số pin và giá nhập của từng xe (gõ giá một xe, các xe cùng dòng tự điền theo). Xe có trên file DMS thì quét số khung là tự điền.
          </p>
        </Head>
        {adding && <NewItem kinds={['vehicle']} onCancel={() => setAdding(false)} onSaved={(it) => (setAdding(false), pick({ ...(it as ProductRow), onHand: '0', byWarehouse: {} } as ProductRow))} />}
        {err && <Notice tone="warn">{err}</Notice>}
        <div className="inv-table doc-lines">
          <table className="table">
            <thead>
              <tr>
                <th>STT</th>
                <th>Hàng</th>
                <th>Số khung</th>
                <th>Số máy</th>
                <th>Số pin</th>
                <th>Số DO</th>
                <th className="num">Giá nhập</th>
                <th>Trạng thái</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {list.length === 0 && (
                <tr>
                  <td colSpan={9} className="muted">
                    Chưa có xe. Tìm dòng xe ở ô trên (tên, mã, màu…) hoặc quét số khung.
                  </td>
                </tr>
              )}
              {list.map((v, i) => {
                const fromDms = v.status === 'on_do';
                return (
                  <tr key={v.key} className={v.bad ? 'warn' : undefined}>
                    <td>{i + 1}</td>
                    <td>
                      {v.productName ?? ''}
                      <div className="small muted">
                        <span className="mono">{v.productCode ?? ''}</span>
                        {v.spec ? ` · ${v.spec}` : ''}
                      </div>
                    </td>
                    <td>
                      {v.draft || !fromDms ? (
                        <Input
                          aria-label={`Số khung dòng ${i + 1}`}
                          className="mono rcv-vin"
                          autoFocus={focusKey.current === v.key}
                          placeholder="Gõ 17 ký tự số khung"
                          defaultValue={v.vin}
                          maxLength={17}
                          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
                          onBlur={(e) => void confirmVin(v, e.target.value)}
                        />
                      ) : (
                        <span className="mono">{v.vin}</span>
                      )}
                      {v.warn && <div className="small warn-text">{v.warn}</div>}
                    </td>
                    <td>
                      {fromDms && v.engineNo ? (
                        <span className="mono small">{v.engineNo}</span>
                      ) : (
                        <Input aria-label={`Số máy dòng ${i + 1}`} className="mono rcv-sm" value={v.engineNo ?? ''} maxLength={40} onChange={(e) => set(v.key, { engineNo: e.target.value.toUpperCase() })} />
                      )}
                    </td>
                    <td>
                      {fromDms && v.batterySerials.length ? (
                        <span className="mono small">{v.batterySerials.join(', ')}</span>
                      ) : (
                        <Input aria-label={`Số pin dòng ${i + 1}`} className="mono rcv-sm" value={v.batterySerials[0] ?? ''} maxLength={40} onChange={(e) => set(v.key, { batterySerials: e.target.value ? [e.target.value.toUpperCase()] : [] })} />
                      )}
                    </td>
                    <td>{v.dmsDoNo ?? ''}</td>
                    <td className="num">
                      <Input
                        aria-label={`Giá nhập dòng ${i + 1}`}
                        inputMode="numeric"
                        placeholder="Giá nhập"
                        value={v.cost}
                        onChange={(e) => setCost(v.key, e.target.value.replace(/\D/g, ''))}
                        onPaste={moneyPaste((x) => setCost(v.key, x))}
                        style={{ width: 130, textAlign: 'right' }}
                      />
                      {v.cost && <div className="small muted">{fmtMoney(v.cost)}</div>}
                      {v.unitCost && costDigits(v.unitCost) !== v.cost && <div className="small warn-text">DO: {fmtMoney(v.unitCost)}</div>}
                    </td>
                    <td className="small">{v.draft ? 'Chờ gõ số khung' : !v.cost && v.status !== 'on_do' ? 'Chưa có giá: nhận tạm' : STATUS[v.status]}</td>
                    <td className="nowrap">
                      {v.productCode && (
                        <button type="button" className="link-btn" title="Thêm một xe cùng dòng" onClick={() => pick({ productCode: v.productCode!, name: v.productName ?? '', uom: v.uom ?? null, model: null, color: null, lastCost: v.cost || null } as ProductRow)}>
                          +1
                        </button>
                      )}
                      <button type="button" className="x-btn" aria-label={`Bỏ dòng ${i + 1}`} onClick={() => setList((l) => l.filter((x) => x.key !== v.key))}>
                        ×
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
      <aside className="card stack tf-side">
        <SideTop />
        <span className="field-label">Kho nhập</span>
        <WarehousePick value={wh} onChange={setWh} prefer="showroom" />
        <dl className="tf-dl">
          <dt>Mã phiếu nhập</dt>
          <dd className="muted">Mã phiếu tự động</dd>
          <dt>Nhà cung cấp</dt>
          <dd>VinFast</dd>
          <dt>Số DO</dt>
          <dd>{dos.join(', ') || '—'}</dd>
          <dt>Số xe</dt>
          <dd>{ready.length}</dd>
          <dt>Tổng giá nhập</dt>
          <dd>{fmtMoney(total.toFixed(0))}</dd>
        </dl>
        {pending.length > 0 && <Notice tone="warn">Còn {pending.length} dòng chưa có số khung đúng.</Notice>}
        {noCost > 0 && <Notice tone="warn">{noCost} xe chưa có giá nhập: vẫn nhận vào kho (nhận tạm) nhưng chưa giao cho khách được tới khi gõ giá ở phiếu nhập.</Notice>}
        {done && <Notice tone="ok">{done}</Notice>}
        {queued && <Queued />}
        <div className="m-actbar">
          <Button busy={busy} disabled={!wh || !ready.length || pending.length > 0} onClick={receive}>
            Hoàn thành ({ready.length} xe)
          </Button>
        </div>
      </aside>
    </div>
  );
}

function Parts({ tab, setTab }: { tab: Tab; setTab: (t: Tab) => void }) {
  const { branch } = useSession();
  const [wh, setWh] = useState('');
  const dos = useApi<PendingDo[]>('/receiving/dos');
  // W45 (kiểm tra vòng 2, lỗi 6): DO đã nhận thiếu vẫn hiện (xếp sau) để nhận tiếp phần về sau; chỉ hiện dòng còn thiếu, số = phần còn lại.
  const todo = (dos.data ?? [])
    .filter((d) => !d.received || d.remaining)
    // Vòng 15, lỗi 1: DO chưa nhận xong mà có dòng đã nhận (file DO về thêm dòng sau) cũng chỉ hiện phần còn lại, khớp với máy chủ.
    .map((d) => ({ ...d, lines: d.lines.map((l) => ({ ...l, qty: l.qty - Number(l.qtyReceived ?? 0) })).filter((l) => l.qty > 0) }))
    .filter((d) => d.lines.length > 0)
    .sort((a, b) => Number(a.received) - Number(b.received));
  const [pick, setPick] = useState('');
  const d = todo.find((x) => x.dmsDoNo === pick) ?? todo[0];
  const [qty, setQty] = useState<Record<string, string>>({});
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [queued, setQueued] = useState(false);
  const [q, setQ] = useState('');
  const choose = (no: string) => (setPick(no), setQty({}), setKey(crypto.randomUUID()), setOk(null), setErr(null));
  const lines = d ? d.lines.filter((l) => matchText(q, [l.productCode, l.productName, l.dmsName, l.spec, l.location])) : [];
  const edits = d ? d.lines.filter((l) => qty[l.productCode] !== undefined && qty[l.productCode] !== String(l.qty)).map((l) => ({ productCode: l.productCode, qty: qty[l.productCode] || '0', reason: 'Nhận lệch DO' })) : [];
  const totalDo = d ? d.lines.reduce((s, l) => s + l.qty, 0) : 0;
  const totalGot = d ? d.lines.reduce((s, l) => s + Number(qty[l.productCode] ?? l.qty), 0) : 0;
  const go = async () => {
    if (!d) return;
    setBusy(true);
    setErr(null);
    try {
      const r = await sendOrQueue({ path: `/receiving/dos/${encodeURIComponent(d.dmsDoNo)}`, key, label: `Nhận DO ${d.dmsDoNo}`, branchId: branch!.branchId, body: { warehouseId: wh, edits } });
      if (r.queued) setQueued(true);
      else {
        setOk(`Đã nhận DO ${d.dmsDoNo}.`);
        setQty({});
        setPick('');
        setKey(crypto.randomUUID());
        dos.reload();
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="tf-grid">
      <div className="card stack">
        <Head tab={tab} setTab={setTab}>
          <div className="row">
            <Select aria-label="Chọn DO" value={d?.dmsDoNo ?? ''} onChange={(e) => choose(e.target.value)} style={{ maxWidth: 360 }}>
              {!todo.length && <option value="">Không có DO chờ nhận</option>}
              {todo.map((x) => (
                <option key={x.dmsDoNo} value={x.dmsDoNo}>
                  DO {x.dmsDoNo}
                  {x.pgiAt ? ` · xuất ${fmtDate(x.pgiAt)}` : ''} · {x.lines.length} mã{x.received ? ' · nhận thiếu, nhận tiếp' : ''}
                </option>
              ))}
            </Select>
            <Input aria-label="Tìm hàng trong DO" placeholder="Tìm mã, tên, thông số trong DO" value={q} onChange={(e) => setQ(e.target.value)} style={{ flex: 1 }} />
          </div>
        </Head>
        <ErrorBox error={dos.error} onRetry={dos.reload} />
        {dos.loading && !dos.data && <Loading />}
        {dos.data && !todo.length && <Empty>Không có DO phụ tùng nào đang chờ nhận. Thả file Đơn giao hàng ở "Việc DMS hôm nay" để cập nhật.</Empty>}
        {d && (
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
                  <th className="num">{d.received ? 'SL còn thiếu' : 'SL trên DO'}</th>
                  <th style={{ width: 100 }}>SL nhận</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((l, i) => {
                  const v = qty[l.productCode] ?? String(l.qty);
                  return (
                    <tr key={l.productCode} className={v !== String(l.qty) ? 'warn' : undefined}>
                      <td>{i + 1}</td>
                      <td className="mono">{l.productCode}</td>
                      <td>
                        {l.productName ?? ''}
                        {l.dmsName && l.dmsName !== l.productName ? <div className="small muted">DMS: {l.dmsName}</div> : null}
                      </td>
                      <td>{l.uom ?? ''}</td>
                      <td className="small">{l.spec ?? ''}</td>
                      <td>{l.location ?? ''}</td>
                      <td className="num">{l.qty}</td>
                      <td>
                        <Input type="number" inputMode="decimal" min={0} aria-label={`Số nhận ${l.productCode}`} value={v} onChange={(e) => setQty((x) => ({ ...x, [l.productCode]: e.target.value }))} style={{ width: 80, textAlign: 'center' }} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <aside className="card stack tf-side">
        <SideTop />
        <span className="field-label">Kho nhập</span>
        <WarehousePick value={wh} onChange={setWh} />
        <dl className="tf-dl">
          <dt>Mã phiếu nhập</dt>
          <dd className="muted">Mã phiếu tự động</dd>
          <dt>Nhà cung cấp</dt>
          <dd>VinFast</dd>
          <dt>Số DO</dt>
          <dd>{d?.dmsDoNo ?? '—'}</dd>
          <dt>Số mã</dt>
          <dd>{d?.lines.length ?? 0}</dd>
          <dt>SL trên DO</dt>
          <dd>{totalDo}</dd>
          <dt>SL nhận</dt>
          <dd>{totalGot}</dd>
          <dt>Dòng lệch</dt>
          <dd>{edits.length}</dd>
        </dl>
        {err && <ErrorBox error={err} />}
        {ok && <Notice tone="ok">{ok}</Notice>}
        {queued ? (
          <Queued />
        ) : (
          <Button busy={busy} disabled={!wh || !d} onClick={go}>
            {edits.length ? `Hoàn thành, ghi lệch ${edits.length} dòng` : 'Hoàn thành (nhận đủ)'}
          </Button>
        )}
      </aside>
    </div>
  );
}

interface ManualLine {
  productCode: string;
  name: string;
  uom: string | null;
  spec: string;
  onHand: string;
  qty: string;
  unitCost: string;
}

/** Hàng ngoài VinFast (mũ, áo mưa, phụ kiện mua ngoài): nhà cung cấp, mã, số lượng, giá nhập. Ghi phải trả nhà cung cấp. */
function Manual({ tab, setTab }: { tab: Tab; setTab: (t: Tab) => void }) {
  const [wh, setWh] = useState('');
  const [addingItem, setAddingItem] = useState(false);
  const [supplier, setSupplier] = useState('');
  const [supplierId, setSupplierId] = useState('');
  const [note, setNote] = useState('');
  const [lines, setLines] = useState<ManualLine[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const key = useRef(newKey());
  const add = (p: ProductRow) => {
    setErr(null);
    setOk(null);
    setLines((ls) => (ls.some((l) => l.productCode === p.productCode) ? ls : [...ls, { productCode: p.productCode, name: p.name, uom: p.uom, spec: specOf(p), onHand: p.onHand, qty: '1', unitCost: p.lastCost ? String(Math.round(Number(p.lastCost))) : '' }]));
  };
  const scan = async (code: string) => {
    setErr(null);
    try {
      const it = await api<{ productCode: string; name: string; kind: string }>(`/catalog/items/lookup/${encodeURIComponent(code)}`);
      if (it.kind === 'vehicle' || it.kind === 'battery') throw new Error(`${it.productCode} là hàng VinFast theo số khung/serial: nhận theo đơn giao hàng.`);
      if (it.kind === 'labor') throw new Error(`${it.productCode} là công việc xưởng, không nhập kho.`);
      const r = await api<{ rows: ProductRow[] }>('/catalog/products', { query: { code: it.productCode, limit: '1', ...(wh ? { warehouseId: wh } : {}) } });
      const p = r.rows.find((x) => x.productCode === it.productCode);
      if (p) add(p);
    } catch (e) {
      setErr(e as Error);
    }
  };
  const set = (i: number, patch: Partial<ManualLine>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const lineValue = (l: ManualLine) => (l.unitCost && /^\d+(\.\d+)?$/.test(l.qty) ? new Decimal(l.unitCost).times(l.qty) : new Decimal(0));
  const total = lines.reduce((s, l) => s.plus(lineValue(l)), new Decimal(0));
  const totalQty = lines.reduce((s, l) => s.plus(/^\d+(\.\d+)?$/.test(l.qty) ? l.qty : 0), new Decimal(0));
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = await api<{ docNo: string }>('/receiving/manual', {
        method: 'POST',
        idempotencyKey: key.current,
        body: { warehouseId: wh, supplier: supplier.trim(), supplierId: supplierId || undefined, note: note.trim() || undefined, lines: lines.map((l) => ({ productCode: l.productCode, qty: l.qty, unitCost: l.unitCost })) },
      });
      key.current = newKey();
      setOk(`Đã nhập kho, phiếu ${r.docNo}.`);
      setLines([]);
      setNote('');
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };
  const ready = !!wh && supplier.trim() && lines.length > 0 && lines.every((l) => /^\d+(\.\d{1,3})?$/.test(l.qty) && Number(l.qty) > 0 && /^\d+$/.test(l.unitCost));
  return (
    <div className="tf-grid">
      <div className="card stack">
        <Head tab={tab} setTab={setTab}>
          <div className="row">
            <ItemSearch label="Tìm hàng nhập" placeholder="Tìm theo mã, tên, mã vạch, nhóm, thương hiệu, vị trí…" warehouseId={wh || undefined} anyItem kinds="part,accessory,external" showPrice onPick={add} />
            <button type="button" className="btn btn-secondary rcv-plus" title="Thêm hàng hóa mới" aria-label="Thêm hàng hóa mới" onClick={() => setAddingItem(true)}>
              +
            </button>
            <ScanInput label="Quét mã vạch" onScan={(c) => void scan(c)} />
          </div>
        </Head>
        {addingItem && <NewItem onCancel={() => setAddingItem(false)} onSaved={(it) => (setAddingItem(false), add({ ...(it as ProductRow), onHand: '0', byWarehouse: {}, lastCost: null } as ProductRow))} />}
        <ErrorBox error={err} />
        <div className="inv-table doc-lines">
          <table className="table">
            <thead>
              <tr>
                <th>STT</th>
                <th>Mã hàng</th>
                <th>Tên hàng</th>
                <th>ĐVT</th>
                <th>Thông số</th>
                <th className="num">Tồn kho</th>
                <th style={{ width: 90 }}>Số lượng</th>
                <th style={{ width: 130 }}>Đơn giá</th>
                <th className="num">Thành tiền</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {lines.length === 0 && (
                <tr>
                  <td colSpan={10} className="muted">
                    Tìm hoặc quét hàng ở ô trên. Mã chưa có: thêm ở Hàng hóa.
                  </td>
                </tr>
              )}
              {lines.map((l, i) => (
                <tr key={l.productCode}>
                  <td>{i + 1}</td>
                  <td className="mono">{l.productCode}</td>
                  <td>{l.name}</td>
                  <td>{l.uom ?? ''}</td>
                  <td className="small">{l.spec}</td>
                  <td className="num">{fmtQty(l.onHand)}</td>
                  <td>
                    <Input aria-label={`Số lượng ${l.productCode}`} inputMode="decimal" value={l.qty} onChange={(e) => set(i, { qty: e.target.value.replace(/[^\d.]/g, '') })} style={{ width: 80, textAlign: 'center' }} />
                  </td>
                  <td>
                    <Input aria-label={`Giá nhập ${l.productCode}`} inputMode="numeric" placeholder="Giá nhập" value={l.unitCost} onChange={(e) => set(i, { unitCost: e.target.value.replace(/\D/g, '') })} onPaste={moneyPaste((v) => set(i, { unitCost: v }))} style={{ width: 120, textAlign: 'right' }} />
                  </td>
                  <td className="num">{fmtMoney(lineValue(l).toFixed(0))}</td>
                  <td>
                    <button type="button" className="x-btn" aria-label={`Bỏ ${l.productCode}`} onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}>
                      ×
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <aside className="card stack tf-side">
        <SideTop />
        <span className="field-label">Kho nhập</span>
        <WarehousePick value={wh} onChange={setWh} />
        <Field label="Nhà cung cấp" hint="Chọn trong danh mục để công nợ NCC tự cộng. NCC chưa có: chọn «+ Thêm nhà cung cấp mới».">
          <SupplierPick value={supplierId} allowNew onChange={(id, s) => (setSupplierId(id), setSupplier(s?.name ?? ''))} />
        </Field>
        <dl className="tf-dl">
          <dt>Mã phiếu nhập</dt>
          <dd className="muted">Mã phiếu tự động</dd>
          <dt>Số mã</dt>
          <dd>{lines.length}</dd>
          <dt>Tổng số lượng</dt>
          <dd>{fmtQty(totalQty.toString())}</dd>
          <dt>Tổng tiền hàng</dt>
          <dd>{fmtMoney(total.toFixed(0))}</dd>
          <dt>Cần trả nhà cung cấp</dt>
          <dd>{fmtMoney(total.toFixed(0))}</dd>
        </dl>
        <Field label="Ghi chú (số hóa đơn nhà cung cấp…)">
          <Input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
        </Field>
        {ok && <Notice tone="ok">{ok}</Notice>}
        <div className="m-actbar">
          <Button busy={busy} disabled={!ready} onClick={save}>
            Hoàn thành
          </Button>
        </div>
      </aside>
    </div>
  );
}

export function ReceivingNew() {
  const [tab, setTab] = useState<Tab>('veh');
  return (
    <Page title="Nhập hàng">
      {tab === 'veh' ? <Vehicles tab={tab} setTab={setTab} /> : tab === 'parts' ? <Parts tab={tab} setTab={setTab} /> : <Manual tab={tab} setTab={setTab} />}
    </Page>
  );
}

interface ReceiptRow {
  id: string;
  docNo: string | null;
  kind: 'do_vehicle' | 'do_parts' | 'manual';
  createdAt: string;
  warehouse: string;
  supplier: string | null;
  note: string | null;
  createdByName: string | null;
  dos: string | null;
  qty: string;
  value: string;
  cancelledAt?: string | null;
  cancelReason?: string | null;
  lines: { id?: string; productCode: string; name: string | null; uom?: string | null; spec?: string | null; serial: string | null; qtyExpected: string | null; qty: string; unitCost: string; value: string; stub: boolean }[];
}
const RKIND = [
  ['do_vehicle', 'Xe theo DO'],
  ['do_parts', 'Phụ tùng theo DO'],
  ['manual', 'Hàng ngoài'],
] as const;
const RKIND_LABEL = Object.fromEntries(RKIND) as Record<ReceiptRow['kind'], string>;

/** W52 (anh dặn 16/12/2026): xe "nhận tạm" gõ giá nhập ngay ở phiếu, không chờ file DO. */
export function StubCost({ lineId, serial, onDone }: { lineId: string; serial: string; onDone: () => void }) {
  const [v, setV] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // Một khóa cho mỗi giá gõ: bấm lại (rớt mạng) không ghi hai lần; đổi giá thì khóa mới.
  const [key, setKey] = useState(newKey);
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      await api(`/receiving/lines/${lineId}/cost`, { body: { unitCost: v }, idempotencyKey: key });
      onDone();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="row" style={{ justifyContent: 'flex-end', gap: 4 }}>
      <Input aria-label={`Giá nhập xe ${serial}`} inputMode="numeric" placeholder="Gõ giá nhập" value={v} onChange={(e) => (setV(e.target.value.replace(/\D/g, '')), setKey(newKey()))} onPaste={moneyPaste((x) => (setV(x), setKey(newKey())))} style={{ width: 120, textAlign: 'right' }} />
      <Button kind="secondary" busy={busy} disabled={!/^[1-9]\d*$/.test(v)} onClick={save}>
        Lưu giá
      </Button>
      {err && <div className="small warn-text">{err}</div>}
    </div>
  );
}

/** W31: danh sách phiếu nhập hàng như KiotViet: lọc loại, kho, thời gian, nhà cung cấp, người nhập; dòng tổng; nút "+ Nhập hàng". */
export function Receiving() {
  const { can } = useSession();
  const r = useApi<ReceiptRow[]>('/receiving/receipts');
  const [text, setText] = useState('');
  const [kinds, setKinds] = useState<ReceiptRow['kind'][]>([]);
  const [whs, setWhs] = useState<string[]>([]);
  const [sups, setSups] = useState<string[]>([]);
  const [people, setPeople] = useState<string[]>([]);
  const [time, setTime] = useState(timeDefault('month'));
  const [open, setOpen] = useState<string | null>(null);
  const all = r.data ?? [];
  const opts = (f: (x: ReceiptRow) => string | null) => [...new Set(all.map(f).filter((v): v is string => !!v))].map((v) => [v, v] as const);
  const rows = all.filter(
    (x) =>
      (!kinds.length || kinds.includes(x.kind)) &&
      (!whs.length || whs.includes(x.warehouse)) &&
      (!sups.length || sups.includes(x.supplier ?? '')) &&
      (!people.length || people.includes(x.createdByName ?? '')) &&
      inTime(x.createdAt, time) &&
      matchText(text, [x.docNo, x.supplier, x.note, x.dos, x.warehouse, x.createdByName, ...x.lines.flatMap((l) => [l.productCode, l.name, l.serial])]),
  );
  const total = rows.filter((x) => !x.cancelledAt).reduce((a, x) => a + BigInt(x.value || '0'), 0n);
  const qty = rows.filter((x) => !x.cancelledAt).reduce((a, x) => a + Number(x.qty || 0), 0);
  const { view, pager } = usePager(rows, 'phiếu', JSON.stringify([text, kinds, whs, sups, people, time]));
  return (
    <Page title="Nhập hàng">
      <ListLayout
        filters={
          <>
            <FilterGroup title="Loại phiếu">
              <CheckList options={RKIND} value={kinds} onChange={setKinds} />
            </FilterGroup>
            <FilterGroup title="Thời gian">
              <TimeFilter value={time} onChange={setTime} />
            </FilterGroup>
            <FilterGroup title="Kho nhập">
              <CheckList options={opts((x) => x.warehouse)} value={whs} onChange={setWhs} />
            </FilterGroup>
            <FilterGroup title="Nhà cung cấp">
              <CheckList options={opts((x) => x.supplier)} value={sups} onChange={setSups} />
            </FilterGroup>
            <FilterGroup title="Người nhập">
              <CheckList options={opts((x) => x.createdByName)} value={people} onChange={setPeople} />
            </FilterGroup>
            <Button kind="ghost" onClick={() => (setKinds([]), setWhs([]), setSups([]), setPeople([]), setText(''), setTime(timeDefault('month')))}>
              Bỏ hết lọc
            </Button>
          </>
        }
        search={<SearchBar label="Tìm phiếu nhập" placeholder="Theo mã phiếu, số DO, mã / tên hàng, số khung, nhà cung cấp, ghi chú…" value={text} onChange={setText} />}
        actions={
          can('receipt.create') && (
            <Link to="/receiving/new" className="btn btn-primary">
              + Nhập hàng
            </Link>
          )
        }
      >
        <ErrorBox error={r.error} onRetry={r.reload} />
        {r.loading && !r.data && <Loading />}
        {r.data && (
          <div className="inv-table card">
            <table className="table">
              <thead>
                <tr>
                  <th>Mã nhập hàng</th>
                  <th>Thời gian</th>
                  <th>Loại</th>
                  <th>Nhà cung cấp</th>
                  <th>Số DO</th>
                  <th>Kho nhập</th>
                  <th className="num">Số lượng</th>
                  <th className="num">Cần trả NCC</th>
                  <th>Người nhập</th>
                </tr>
              </thead>
              <tbody>
                <tr className="inv-total">
                  <td>{rows.length} phiếu</td>
                  <td colSpan={5} />
                  <td className="num">{fmtQty(String(qty))}</td>
                  <td className="num">{fmtMoney(total.toString())}</td>
                  <td />
                </tr>
                {view.length === 0 && (
                  <tr>
                    <td colSpan={9} className="muted">
                      Không có phiếu nhập nào khớp điều kiện tìm.
                    </td>
                  </tr>
                )}
                {view.map((x) => [
                  <tr key={x.id} className="clickable" onClick={() => setOpen(open === x.id ? null : x.id)}>
                    <td className="mono">
                      <strong>{x.docNo ?? ''}</strong>
                      {x.cancelledAt ? <span className="tag tag-warn"> Đã hủy</span> : null}
                    </td>
                    <td>{fmtDateTime(x.createdAt)}</td>
                    <td>{RKIND_LABEL[x.kind]}</td>
                    <td>{x.supplier ?? ''}</td>
                    <td className="mono small">{x.dos ?? ''}</td>
                    <td>{x.warehouse}</td>
                    <td className="num">{fmtQty(x.qty)}</td>
                    <td className="num">{fmtMoney(x.value)}</td>
                    <td>{x.createdByName ?? ''}</td>
                  </tr>,
                  open === x.id && (
                    <tr key={`${x.id}-d`} className="inv-detail">
                      <td colSpan={9}>
                        <table className="table">
                          <thead>
                            <tr>
                              <th>Mã hàng</th>
                              <th>Tên hàng</th>
                              <th>ĐVT</th>
                              <th>Thông số</th>
                              <th>Số khung / serial</th>
                              <th className="num">SL trên DO</th>
                              <th className="num">SL nhận</th>
                              <th className="num">Đơn giá</th>
                              <th className="num">Thành tiền</th>
                            </tr>
                          </thead>
                          <tbody>
                            {x.lines.map((l, i) => (
                              <tr key={i}>
                                <td className="mono">{l.productCode}</td>
                                <td>{l.name ?? ''}</td>
                                <td>{l.uom ?? ''}</td>
                                <td className="small">{l.spec ?? ''}</td>
                                <td className="mono">
                                  {l.serial ?? ''}
                                  {l.stub ? <span className="tag tag-warn"> nhận tạm</span> : null}
                                </td>
                                <td className="num">{l.qtyExpected ? fmtQty(l.qtyExpected) : ''}</td>
                                <td className="num">{fmtQty(l.qty)}</td>
                                <td className="num">{l.stub && l.id && !x.cancelledAt && can('receipt.create') ? <StubCost lineId={l.id} serial={l.serial ?? ''} onDone={r.reload} /> : fmtMoney(l.unitCost)}</td>
                                <td className="num">{fmtMoney(l.value)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                        {x.note && <p className="small">Ghi chú: {x.note}</p>}
                        {x.cancelledAt ? (
                          <p className="small">
                            Đã hủy lúc {fmtDateTime(x.cancelledAt)}. Lý do: {x.cancelReason ?? ''}
                          </p>
                        ) : (
                          can('receipt.cancel') && <CancelDoc path={`/receiving/receipts/${x.id}/cancel`} label="Hủy phiếu nhập" onDone={r.reload} />
                        )}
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
    </Page>
  );
}
