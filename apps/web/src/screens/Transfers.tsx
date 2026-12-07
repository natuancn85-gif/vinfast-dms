/**
 * W28: chuyển chi nhánh: bên giao (tài khoản đang đăng nhập) chọn người nhận ở chi nhánh nhận, tải chứng từ kèm theo;
 * bên nhận thấy người giao, chứng từ, quét nhận.
 * Chuyển kho trên điện thoại (T04): tạo phiếu (quét xe/pin hoặc gõ mã + số lượng) và nhận phiếu chuyển đến (quét lại xe).
 * Xe sang Mã đại lý khác: nhắc làm Điều chuyển trên DMS (máy chủ đánh dấu, PM không tự làm trên DMS).
 */
import { useState } from 'react';
import { DocInput, DocLinks } from '../components/Docs';
import { Queued } from '../components/QueueResult';
import { ScanInput } from '../components/ScanInput';
import { Button, Empty, ErrorBox, Input, Loading, Notice, Page, Select } from '../components/ui';
import { fmtDateTime, fmtQty, normalizeCode } from '../lib/format';
import { sendOrQueue } from '../lib/offline-queue';
import { useSession } from '../lib/session';
import { useApi } from '../lib/use-api';
import { useWarehouses, whLabel } from '../lib/warehouses';
import { WarehousePick } from './Receiving';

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
type Line = { serial: string } | { productCode: string; qty: string };

function NewTransfer({ onDone }: { onDone: () => void }) {
  const { branch, user } = useSession();
  const w = useWarehouses();
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const toWh = w.all.find((x) => x.id === to);
  const cross = !!toWh && !toWh.mine;
  const people = useApi<{ id: string; name: string; username: string }[]>(cross ? '/inventory/branch-users' : null, { branchId: toWh?.branchId ?? '' });
  const [receiver, setReceiver] = useState('');
  const [docs, setDocs] = useState<{ ref: string; name: string }[]>([]);
  const [note, setNote] = useState('');
  const [lines, setLines] = useState<Line[]>([]);
  const [code, setCode] = useState('');
  const [qty, setQty] = useState('1');
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [queued, setQueued] = useState(false);

  const addSerial = (s: string) => {
    setErr(null);
    if (lines.some((l) => 'serial' in l && l.serial === s)) return setErr(`${s} đã quét rồi.`);
    setLines((l) => [{ serial: s }, ...l]);
  };
  const addPart = () => {
    const c = normalizeCode(code);
    if (!c || !(Number(qty) > 0)) return;
    setLines((l) => [{ productCode: c, qty }, ...l.filter((x) => !('productCode' in x && x.productCode === c))]);
    setCode('');
    setQty('1');
  };
  const send = async () => {
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const r = await sendOrQueue<{ transfer: Transfer }>({ path: '/inventory/transfers', key, label: `Chuyển kho ${lines.length} dòng`, branchId: branch!.branchId, body: { fromWarehouseId: from, toWarehouseId: to, lines, ...(cross ? { receiverId: receiver || undefined, docs } : {}), note: note.trim() || undefined } });
      if (r.queued) setQueued(true);
      else setMsg(r.result.transfer.needsDms ? 'Đã xuất kho. Xe sang Mã đại lý khác: nhớ làm Điều chuyển trên DMS để VinFast duyệt.' : 'Đã xuất kho, chờ bên nhận quét nhận.');
      setLines([]);
      setDocs([]);
      setNote('');
      setReceiver('');
      setKey(crypto.randomUUID());
      onDone();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="card stack">
      <h2>Tạo phiếu chuyển kho / chuyển chi nhánh</h2>
      <WarehousePick value={from} onChange={setFrom} verb="Xuất từ" />
      <Select value={to} onChange={(e) => setTo(e.target.value)} aria-label="Chuyển đến kho">
        <option value="">Chuyển đến kho…</option>
        {w.all
          .filter((x) => x.id !== from)
          .map((x) => (
            <option key={x.id} value={x.id}>
              {whLabel(x)}
            </option>
          ))}
      </Select>
      {cross && (
        <div className="card stack" style={{ background: '#f4f7ff' }}>
          <strong>
            Chuyển chi nhánh: {branch?.name} → {toWh!.branchName}
          </strong>
          <div className="row">
            <span className="small">
              Người giao: <b>{user?.username}</b> (tài khoản đang đăng nhập)
            </span>
          </div>
          <Select aria-label="Người nhận" value={receiver} onChange={(e) => setReceiver(e.target.value)}>
            <option value="">Chọn người nhận ở {toWh!.branchName}…</option>
            {(people.data ?? []).map((u) => (
              <option key={u.id} value={u.id}>
                {u.name} ({u.username})
              </option>
            ))}
          </Select>
          <DocInput value={docs} onChange={setDocs} hint="Phiếu giao hàng, biên bản bàn giao, ảnh hàng (ảnh hoặc PDF, tối đa 10 tệp)" />
        </div>
      )}
      <Input aria-label="Ghi chú phiếu chuyển" placeholder="Ghi chú (không bắt buộc)" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
      <ScanInput mode="code" label="Quét xe / pin (số khung, serial)" onScan={addSerial} />
      <div className="row">
        <Input placeholder="Mã phụ tùng" value={code} onChange={(e) => setCode(e.target.value)} style={{ flex: 2 }} />
        <Input type="number" inputMode="decimal" min={0} value={qty} onChange={(e) => setQty(e.target.value)} aria-label="Số lượng" style={{ width: 90 }} />
        <Button kind="secondary" onClick={addPart}>
          Thêm
        </Button>
      </div>
      {lines.length > 0 && (
        <ul className="scan-list">
          {lines.map((l, i) => (
            <li key={i}>
              <span className="mono">{'serial' in l ? l.serial : l.productCode}</span>
              <span className="small">{'serial' in l ? '1 chiếc' : `SL ${fmtQty(l.qty)}`}</span>
              <button type="button" className="btn btn-ghost small" onClick={() => setLines((x) => x.filter((_, j) => j !== i))}>
                Bỏ
              </button>
            </li>
          ))}
        </ul>
      )}
      {err && <ErrorBox error={err} />}
      {msg && <Notice tone="ok">{msg}</Notice>}
      {queued && <Queued />}
      <Button busy={busy} disabled={!from || !to || !lines.length || (cross && !receiver)} onClick={send}>
        Xuất chuyển {lines.length} dòng
      </Button>
    </div>
  );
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

export function Transfers() {
  const { branch } = useSession();
  const list = useApi<Transfer[]>('/inventory/transfers', { status: 'in_transit' });
  const done = useApi<Transfer[]>('/inventory/transfers', { status: 'received' });
  const incoming = (list.data ?? []).filter((t) => t.toBranchId === branch?.branchId);
  const outgoing = (list.data ?? []).filter((t) => t.fromBranchId === branch?.branchId && t.toBranchId !== branch?.branchId);
  return (
    <Page title="Chuyển kho, chuyển chi nhánh">
      <h2>Chuyển đến, chờ nhận</h2>
      <ErrorBox error={list.error} onRetry={list.reload} />
      {list.loading && !list.data && <Loading />}
      {list.data && !incoming.length && <Empty>Không có phiếu nào chờ nhận.</Empty>}
      <div className="stack">
        {incoming.map((t) => (
          <Incoming key={t.id} t={t} onDone={list.reload} />
        ))}
      </div>
      <NewTransfer onDone={() => (list.reload(), done.reload())} />
      {outgoing.length > 0 && (
        <>
          <h2>Đã chuyển đi, bên kia chưa nhận</h2>
          <ul className="scan-list">
            {outgoing.map((t) => (
              <li key={t.id} style={{ display: 'block' }}>
                <strong>{t.shipDocNo}</strong>{' '}
                <span className="small muted">
                  {fmtDateTime(t.createdAt)} · {t.lines.length} dòng{t.needsDms ? ' · cần Điều chuyển trên DMS' : ''}
                </span>
                <TransferPeople t={t} />
              </li>
            ))}
          </ul>
        </>
      )}
      {(done.data ?? []).length > 0 && (
        <>
          <h2>Phiếu đã xong gần đây</h2>
          <ul className="scan-list">
            {(done.data ?? []).slice(0, 20).map((t) => (
              <li key={t.id} style={{ display: 'block' }}>
                <strong>{t.shipDocNo}</strong>{' '}
                <span className="small muted">
                  {fmtDateTime(t.createdAt)} · {t.lines.map((l) => l.serial ?? `${l.productCode} x${fmtQty(l.qty)}`).join(', ')}
                </span>
                <TransferPeople t={t} />
              </li>
            ))}
          </ul>
        </>
      )}
    </Page>
  );
}
