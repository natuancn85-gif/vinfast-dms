/**
 * W28 — Xuất dùng nội bộ, Xuất hủy (như KiotViet). Chọn kho, tìm hàng còn trong kho (hoặc quét số khung / serial), số lượng,
 * lý do, tải chứng từ. Lưu là trừ kho ngay theo giá vốn (chứng từ XN / XH). Xuất hủy chỉ quản lý làm được.
 * Dưới là danh sách phiếu đã làm, tìm theo số phiếu, lý do, mã / tên hàng, số khung, người làm.
 */
import { useEffect, useState } from 'react';
import { DocInput, DocLinks } from '../components/Docs';
import { ScanInput } from '../components/ScanInput';
import { Button, ErrorBox, Input, Loading, Notice, Page } from '../components/ui';
import { api } from '../lib/api';
import { fmtDateTime, fmtMoney, fmtQty } from '../lib/format';
import { useApi } from '../lib/use-api';
import { useWarehouses } from '../lib/warehouses';
import type { ProductRow } from './Products';

type Kind = 'internal' | 'scrap';
const TITLE: Record<Kind, string> = { internal: 'Xuất dùng nội bộ', scrap: 'Xuất hủy' };
const REASON_HINT: Record<Kind, string> = { internal: 'VD: dùng cho xe trưng bày, xe lái thử, sửa xe cửa hàng', scrap: 'VD: hàng hỏng, vỡ, hết hạn, mất' };
type Line = { productCode: string; name: string; qty: string; max: string } | { serial: string };
interface Issue {
  id: string;
  docNo: string | null;
  createdAt: string;
  warehouseName: string;
  createdByName: string | null;
  reason: string;
  value: string;
  lines: { productCode: string; name: string; serial: string | null; qty: string; value: string }[];
  docs: { ref: string; name: string }[];
}

function ItemFind({ warehouseId, onPick }: { warehouseId: string; onPick: (it: ProductRow) => void }) {
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setQ(text.trim()), 250);
    return () => clearTimeout(t);
  }, [text]);
  const r = useApi<{ rows: ProductRow[] }>(warehouseId && open ? '/catalog/products' : null, { warehouseId, stock: 'in', q, limit: '20' });
  return (
    <div className="search-box">
      <Input aria-label="Tìm hàng xuất" placeholder="Tìm hàng còn trong kho: mã, tên, mã vạch…" value={text} onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)} onChange={(e) => (setText(e.target.value), setOpen(true))} />
      {open && r.data && (
        <ul className="search-drop">
          {r.data.rows.filter((x) => x.tracking !== 'serial').length === 0 && <li className="muted small">Không thấy hàng còn trong kho này.</li>}
          {r.data.rows
            .filter((x) => x.tracking !== 'serial')
            .map((x) => (
              <li key={x.id}>
                <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => (onPick(x), setText(''), setOpen(false))}>
                  <span>
                    <strong>{x.name}</strong>
                    <span className="small muted"> {x.productCode}</span>
                  </span>
                  <span className="small">Tồn {fmtQty(x.onHand)}</span>
                </button>
              </li>
            ))}
        </ul>
      )}
    </div>
  );
}

export function StockIssues({ kind }: { kind: Kind }) {
  const w = useWarehouses();
  const [wh, setWh] = useState('');
  const [lines, setLines] = useState<Line[]>([]);
  const [reason, setReason] = useState('');
  const [docs, setDocs] = useState<{ ref: string; name: string }[]>([]);
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setQ(text.trim()), 300);
    return () => clearTimeout(t);
  }, [text]);
  useEffect(() => {
    if (!wh && w.main) setWh(w.main.id);
  }, [wh, w.main]);
  useEffect(() => (setLines([]), setErr(null)), [kind]);
  const list = useApi<Issue[]>('/inventory/issues', { kind, q });
  const bad = lines.some((l) => 'productCode' in l && (!(Number(l.qty) > 0) || Number(l.qty) > Number(l.max)));
  const save = async () => {
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const r = await api<{ docNo: string; value: string }>('/inventory/issues', {
        body: { warehouseId: wh, kind, reason: reason.trim(), docs, lines: lines.map((l) => ('serial' in l ? { serial: l.serial } : { productCode: l.productCode, qty: l.qty })) },
        idempotencyKey: key,
      });
      setMsg(`Đã lưu phiếu ${r.docNo}: trừ kho, giá vốn ${fmtMoney(r.value)}.`);
      setLines([]);
      setReason('');
      setDocs([]);
      setKey(crypto.randomUUID());
      list.reload();
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Page title={TITLE[kind]}>
      {kind === 'scrap' && <Notice>Xuất hủy làm hàng mất khỏi kho (hỏng, vỡ, mất). Chỉ quản lý, chủ cửa hàng lưu được. Nhớ chụp ảnh hàng hỏng tải lên làm chứng từ.</Notice>}
      <div className="card stack">
        <h2>Tạo phiếu {TITLE[kind].toLowerCase()}</h2>
        <span className="field-label">Xuất từ kho</span>
        <div className="wh-tabs" role="group" aria-label="Xuất từ kho">
          {w.mine.map((x) => (
            <button key={x.id} type="button" className={`wh-tab${wh === x.id ? ' on' : ''}`} onClick={() => (setWh(x.id), setLines([]))}>
              <strong>{x.name}</strong>
            </button>
          ))}
        </div>
        <ItemFind warehouseId={wh} onPick={(it) => setLines((ls) => (ls.some((l) => 'productCode' in l && l.productCode === it.productCode) ? ls : [...ls, { productCode: it.productCode, name: it.name, qty: '1', max: it.onHand }]))} />
        <ScanInput mode="code" continuous={false} label="Hoặc quét / gõ số khung, serial pin" onScan={(s) => setLines((ls) => (ls.some((l) => 'serial' in l && l.serial === s) ? ls : [...ls, { serial: s }]))} />
        {lines.length > 0 && (
          <table className="table issue-lines">
            <thead>
              <tr>
                <th>Hàng</th>
                <th style={{ width: 160 }}>Số lượng</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {lines.map((l, i) => (
                <tr key={i}>
                  <td>
                    {'serial' in l ? (
                      <span className="mono">{l.serial}</span>
                    ) : (
                      <>
                        {l.name} <span className="small muted">{l.productCode} · tồn {fmtQty(l.max)}</span>
                      </>
                    )}
                  </td>
                  <td>
                    {'serial' in l ? (
                      '1 chiếc'
                    ) : (
                      <Input aria-label={`Số lượng xuất ${l.productCode}`} inputMode="numeric" value={l.qty} onChange={(e) => setLines((ls) => ls.map((x, j) => (j === i ? { ...l, qty: e.target.value.replace(/[^\d.]/g, '') } : x)))} />
                    )}
                    {'productCode' in l && Number(l.qty) > Number(l.max) && <div className="error small">Quá số tồn</div>}
                  </td>
                  <td>
                    <button type="button" className="x-btn" aria-label="Bỏ dòng" onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}>
                      ×
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <Input aria-label="Lý do" placeholder={`Lý do (bắt buộc). ${REASON_HINT[kind]}`} value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
        <DocInput value={docs} onChange={setDocs} hint={kind === 'scrap' ? 'Ảnh hàng hỏng, biên bản hủy (ảnh hoặc PDF, tối đa 10 tệp)' : 'Phiếu đề nghị, ảnh (ảnh hoặc PDF, tối đa 10 tệp)'} />
        <ErrorBox error={err} />
        {msg && <Notice tone="ok">{msg}</Notice>}
        <Button busy={busy} disabled={!wh || !lines.length || bad || reason.trim().length < 3} onClick={save}>
          Lưu phiếu {TITLE[kind].toLowerCase()} ({lines.length} dòng)
        </Button>
      </div>
      <h2>Phiếu đã làm</h2>
      <Input aria-label="Tìm phiếu" placeholder="Tìm theo số phiếu, lý do, mã / tên hàng, số khung, người làm, kho…" value={text} onChange={(e) => setText(e.target.value)} />
      <ErrorBox error={list.error} onRetry={list.reload} />
      {list.loading && !list.data && <Loading />}
      {list.data && (
        <div className="inv-table card">
          <table className="table">
            <thead>
              <tr>
                <th>Số phiếu</th>
                <th>Thời gian</th>
                <th>Kho</th>
                <th>Hàng</th>
                <th>Lý do</th>
                <th style={{ textAlign: 'right' }}>Giá vốn</th>
                <th>Người làm</th>
                <th>Chứng từ</th>
              </tr>
            </thead>
            <tbody>
              {list.data.length === 0 && (
                <tr>
                  <td colSpan={8} className="muted">
                    Chưa có phiếu nào.
                  </td>
                </tr>
              )}
              {list.data.map((x) => (
                <tr key={x.id}>
                  <td className="mono">{x.docNo}</td>
                  <td className="small">{fmtDateTime(x.createdAt)}</td>
                  <td>{x.warehouseName}</td>
                  <td className="small">{x.lines.map((l) => (l.serial ? `${l.name} (${l.serial})` : `${l.name} x${fmtQty(l.qty)}`)).join(', ')}</td>
                  <td>{x.reason}</td>
                  <td style={{ textAlign: 'right' }}>{fmtMoney(x.value)}</td>
                  <td>{x.createdByName ?? ''}</td>
                  <td>{x.docs.length > 0 && <DocLinks docs={x.docs} />}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Page>
  );
}
