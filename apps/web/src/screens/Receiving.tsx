/**
 * Nhận hàng trên điện thoại (T05): quét số khung liên tục rồi bấm Nhận; DO phụ tùng nhận đủ một chạm hoặc sửa dòng lệch.
 * Mất mạng: lệnh nằm ở hàng đợi, tự gửi lại (cùng Idempotency-Key, không ra hai phiếu).
 */
import { useEffect, useRef, useState } from 'react';
import { Queued } from '../components/QueueResult';
import { ScanInput } from '../components/ScanInput';
import { Button, Empty, ErrorBox, Field, Input, Loading, Notice, Page, Select } from '../components/ui';
import { api, ApiError, newKey } from '../lib/api';
import { fmtDate, fmtMoney } from '../lib/format';
import { sendOrQueue } from '../lib/offline-queue';
import { useSession } from '../lib/session';
import { useApi } from '../lib/use-api';
import { useWarehouses, whLabel } from '../lib/warehouses';

interface ScannedVehicle {
  vin: string;
  status: 'in_stock' | 'on_do' | 'stub';
  dmsDoNo: string | null;
  productCode: string | null;
  productName: string | null;
  unitCost: string | null;
  engineNo: string | null;
  batterySerials: string[];
}
interface PendingDo {
  dmsDoNo: string;
  pgiAt: string | null;
  received: boolean;
  dmsConfirmed: boolean;
  lines: { productCode: string; productName: string | null; qty: number }[];
}

const STATUS: Record<ScannedVehicle['status'], string> = { on_do: 'Có trên DO', stub: 'Chưa có trên file DMS: nhận tạm', in_stock: 'Đã ở trong kho' };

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

function Vehicles() {
  const { branch } = useSession();
  const [wh, setWh] = useState('');
  const [list, setList] = useState<ScannedVehicle[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [queued, setQueued] = useState(false);

  const scan = async (vin: string) => {
    setErr(null);
    setDone(null);
    setQueued(false);
    if (list.some((v) => v.vin === vin)) return setErr(`${vin} đã quét rồi.`);
    try {
      const v = await api<ScannedVehicle>(`/receiving/vehicles/${encodeURIComponent(vin)}`);
      if (v.status === 'in_stock') return setErr(`${vin}: xe đã ở trong kho, không nhận lại.`);
      setList((l) => [v, ...l]);
    } catch (e) {
      // Mất mạng lúc quét: vẫn cho nhận tạm, máy chủ kiểm lại khi gửi.
      if (e instanceof ApiError && e.code === 'NETWORK') setList((l) => [{ vin, status: 'stub', dmsDoNo: null, productCode: null, productName: null, unitCost: null, engineNo: null, batterySerials: [] }, ...l]);
      else setErr(e instanceof Error ? e.message : String(e));
    }
  };

  const receive = async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = await sendOrQueue<{ receipt: { docNo?: string } }>({
        path: '/receiving/vehicles',
        key,
        label: `Nhận ${list.length} xe`,
        branchId: branch!.branchId,
        body: { warehouseId: wh, vehicles: list.map((v) => ({ vin: v.vin, engineNo: v.engineNo ?? undefined, batterySerial: v.batterySerials[0], productCode: v.productCode ?? undefined })) },
      });
      if (r.queued) setQueued(true);
      else setDone(`Đã nhận ${list.length} xe.`);
      setList([]);
      setKey(crypto.randomUUID());
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="stack">
      <WarehousePick value={wh} onChange={setWh} prefer="showroom" />
      <ScanInput mode="vin" label="Quét số khung" onScan={scan} autoFocus />
      {err && <Notice tone="warn">{err}</Notice>}
      {done && <Notice tone="ok">{done}</Notice>}
      {queued && <Queued />}
      {list.length > 0 && (
        <>
          <ul className="scan-list">
            {list.map((v) => (
              <li key={v.vin} className={v.status === 'stub' ? 'warn' : undefined}>
                <strong className="mono">{v.vin}</strong>
                <span className="small">{v.productName ?? v.productCode ?? ''}</span>
                <span className="small muted">
                  {STATUS[v.status]}
                  {v.dmsDoNo && ` · DO ${v.dmsDoNo}`}
                  {v.unitCost && ` · ${fmtMoney(v.unitCost)}`}
                </span>
                <button type="button" className="btn btn-ghost small" onClick={() => setList((l) => l.filter((x) => x.vin !== v.vin))}>
                  Bỏ
                </button>
              </li>
            ))}
          </ul>
          <Button busy={busy} disabled={!wh} onClick={receive}>
            Nhận {list.length} xe
          </Button>
        </>
      )}
    </div>
  );
}

function DoCard({ d, warehouseId, onDone }: { d: PendingDo; warehouseId: string; onDone: () => void }) {
  const { branch } = useSession();
  const [open, setOpen] = useState(false);
  const [qty, setQty] = useState<Record<string, string>>({});
  const [key] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [queued, setQueued] = useState(false);
  const edits = d.lines.filter((l) => qty[l.productCode] !== undefined && qty[l.productCode] !== String(l.qty)).map((l) => ({ productCode: l.productCode, qty: qty[l.productCode] || '0', reason: 'Nhận lệch DO' }));
  const go = async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = await sendOrQueue({ path: `/receiving/dos/${encodeURIComponent(d.dmsDoNo)}`, key, label: `Nhận DO ${d.dmsDoNo}`, branchId: branch!.branchId, body: { warehouseId, edits } });
      if (r.queued) setQueued(true);
      else onDone();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="card stack">
      <div className="row">
        <strong>DO {d.dmsDoNo}</strong>
        <span className="muted small">{d.pgiAt ? `xuất ${fmtDate(d.pgiAt)}` : ''} · {d.lines.length} dòng</span>
        <span className="spacer" />
        <Button kind="ghost" onClick={() => setOpen((o) => !o)}>
          {open ? 'Thu gọn' : 'Xem / sửa lệch'}
        </Button>
      </div>
      {open && (
        <ul className="scan-list">
          {d.lines.map((l) => (
            <li key={l.productCode}>
              <span className="mono">{l.productCode}</span>
              <span className="small">{l.productName}</span>
              <Input
                type="number"
                inputMode="decimal"
                min={0}
                aria-label={`Số nhận ${l.productCode}`}
                value={qty[l.productCode] ?? String(l.qty)}
                onChange={(e) => setQty((q) => ({ ...q, [l.productCode]: e.target.value }))}
                style={{ width: 90 }}
              />
            </li>
          ))}
        </ul>
      )}
      {err && <ErrorBox error={err} />}
      {queued ? (
        <Queued />
      ) : (
        <Button busy={busy} disabled={!warehouseId} onClick={go}>
          {edits.length ? `Nhận, ghi lệch ${edits.length} dòng` : 'Nhận đủ'}
        </Button>
      )}
    </div>
  );
}

function Parts() {
  const [wh, setWh] = useState('');
  const dos = useApi<PendingDo[]>('/receiving/dos');
  const todo = (dos.data ?? []).filter((d) => !d.received);
  return (
    <div className="stack">
      <WarehousePick value={wh} onChange={setWh} />
      <ErrorBox error={dos.error} onRetry={dos.reload} />
      {dos.loading && !dos.data && <Loading />}
      {dos.data && !todo.length && <Empty>Không có DO phụ tùng nào đang chờ nhận. Thả file Đơn giao hàng ở "Việc DMS hôm nay" để cập nhật.</Empty>}
      {todo.map((d) => (
        <DoCard key={d.dmsDoNo} d={d} warehouseId={wh} onDone={dos.reload} />
      ))}
    </div>
  );
}

interface ManualLine {
  productCode: string;
  name: string;
  qty: string;
  unitCost: string;
}

/** Hàng ngoài VinFast (mũ, áo mưa, phụ kiện mua ngoài): nhà cung cấp, mã, số lượng, giá nhập. Ghi phải trả nhà cung cấp. */
function Manual() {
  const [wh, setWh] = useState('');
  const [supplier, setSupplier] = useState('');
  const [note, setNote] = useState('');
  const [lines, setLines] = useState<ManualLine[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const key = useRef(newKey());
  const add = async (code: string) => {
    setErr(null);
    setOk(null);
    try {
      const it = await api<{ productCode: string; name: string; kind: string }>(`/catalog/items/lookup/${encodeURIComponent(code)}`);
      if (it.kind === 'vehicle' || it.kind === 'battery') throw new Error(`${it.productCode} là hàng VinFast theo số khung/serial: nhận theo đơn giao hàng.`);
      if (it.kind === 'labor') throw new Error(`${it.productCode} là công việc xưởng, không nhập kho.`);
      setLines((ls) => (ls.some((l) => l.productCode === it.productCode) ? ls : [...ls, { productCode: it.productCode, name: it.name, qty: '1', unitCost: '' }]));
    } catch (e) {
      setErr(e as Error);
    }
  };
  const set = (i: number, patch: Partial<ManualLine>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const total = lines.reduce((s, l) => (l.unitCost && /^\d+(\.\d+)?$/.test(l.qty) ? s + BigInt(l.unitCost) * BigInt(Math.round(Number(l.qty) * 1000)) : s), 0n) / 1000n;
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = await api<{ docNo: string }>('/receiving/manual', {
        method: 'POST',
        idempotencyKey: key.current,
        body: { warehouseId: wh, supplier: supplier.trim(), note: note.trim() || undefined, lines: lines.map((l) => ({ productCode: l.productCode, qty: l.qty, unitCost: l.unitCost })) },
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
    <div className="stack">
      <Notice>Chỉ cho hàng mua ngoài VinFast. Mã chưa có: thêm ở Kho → Danh mục, bảng giá.</Notice>
      {ok && <Notice tone="ok">{ok}</Notice>}
      <WarehousePick value={wh} onChange={setWh} />
      <Field label="Nhà cung cấp">
        <Input value={supplier} maxLength={200} onChange={(e) => setSupplier(e.target.value)} />
      </Field>
      <ScanInput label="Quét hoặc gõ mã hàng ngoài" onScan={(c) => void add(c)} />
      {lines.map((l, i) => (
        <div className="card row" key={l.productCode}>
          <div style={{ flex: 1 }}>
            <strong>{l.productCode}</strong>
            <div className="muted small">{l.name}</div>
          </div>
          <Input aria-label={`Số lượng ${l.productCode}`} inputMode="decimal" value={l.qty} onChange={(e) => set(i, { qty: e.target.value.replace(/[^\d.]/g, '') })} style={{ width: 80 }} />
          <Input aria-label={`Giá nhập ${l.productCode}`} inputMode="numeric" placeholder="Giá nhập" value={l.unitCost} onChange={(e) => set(i, { unitCost: e.target.value.replace(/\D/g, '') })} style={{ width: 120 }} />
          <Button kind="ghost" aria-label={`Bỏ ${l.productCode}`} onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}>
            ×
          </Button>
        </div>
      ))}
      {lines.length > 0 && <p className="total">Tổng tiền nhập: <strong>{fmtMoney(total.toString())}</strong></p>}
      <Field label="Ghi chú (số hóa đơn nhà cung cấp…)">
        <Input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
      </Field>
      <ErrorBox error={err} />
      <Button busy={busy} disabled={!ready} onClick={save}>
        Nhập kho {lines.length} mã
      </Button>
    </div>
  );
}

export function Receiving() {
  const [tab, setTab] = useState<'veh' | 'parts' | 'manual'>('veh');
  return (
    <Page title="Nhận hàng">
      <div className="chips">
        <button type="button" className={`chip${tab === 'veh' ? ' on' : ''}`} onClick={() => setTab('veh')}>
          Xe (quét số khung)
        </button>
        <button type="button" className={`chip${tab === 'parts' ? ' on' : ''}`} onClick={() => setTab('parts')}>
          Phụ tùng theo DO
        </button>
        <button type="button" className={`chip${tab === 'manual' ? ' on' : ''}`} onClick={() => setTab('manual')}>
          Hàng ngoài
        </button>
      </div>
      {tab === 'veh' ? <Vehicles /> : tab === 'parts' ? <Parts /> : <Manual />}
    </Page>
  );
}
