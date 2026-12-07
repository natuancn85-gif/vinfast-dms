/**
 * W28 — Xuất dùng nội bộ, Xuất hủy (như KiotViet). Chọn kho, tìm hàng còn trong kho (hoặc quét số khung / serial), số lượng,
 * lý do, tải chứng từ. Lưu là trừ kho ngay theo giá vốn (chứng từ XN / XH). Xuất hủy chỉ quản lý làm được.
 * Dưới là danh sách phiếu đã làm, tìm theo số phiếu, lý do, mã / tên hàng, số khung, người làm.
 */
import { useEffect, useMemo, useState } from 'react';
import { CheckList, FilterGroup, ListLayout, SearchBar, TimeFilter, inTime, matchText, timeDefault, usePager } from '../components/ListKit';
import { DocInput, DocLinks } from '../components/Docs';
import { ScanInput } from '../components/ScanInput';
import { Button, ErrorBox, Input, Loading, Notice, Page } from '../components/ui';
import { api } from '../lib/api';
import { fmtDateTime, fmtMoney, fmtQty } from '../lib/format';
import { Link, navigate } from '../lib/router';
import { useSession } from '../lib/session';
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

const PATH: Record<Kind, string> = { internal: '/stock-out/internal', scrap: '/stock-out/scrap' };

/** W31: danh sách phiếu như KiotViet: lọc kho, thời gian, người làm; tìm mọi trường; dòng tổng; nút "+ Xuất…" góc trên. */
export function StockIssues({ kind }: { kind: Kind }) {
  const { can } = useSession();
  const w = useWarehouses();
  const list = useApi<Issue[]>('/inventory/issues', { kind });
  const [text, setText] = useState('');
  const [whs, setWhs] = useState<string[]>([]);
  const [people, setPeople] = useState<string[]>([]);
  const [time, setTime] = useState(timeDefault('month'));
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => (setWhs([]), setPeople([]), setText('')), [kind]);
  const all = list.data ?? [];
  const peopleOpts = useMemo(() => [...new Set(all.map((x) => x.createdByName ?? ''))].filter(Boolean).map((n) => [n, n] as const), [all]);
  const whOpts = w.mine.map((x) => [x.name, x.name] as const);
  const rows = all.filter(
    (x) =>
      (!whs.length || whs.includes(x.warehouseName)) &&
      (!people.length || people.includes(x.createdByName ?? '')) &&
      inTime(x.createdAt, time) &&
      matchText(text, [x.docNo, x.reason, x.warehouseName, x.createdByName, ...x.lines.flatMap((l) => [l.productCode, l.name, l.serial])]),
  );
  const total = rows.reduce((a, x) => a + BigInt(x.value || '0'), 0n);
  const qty = rows.reduce((a, x) => a + x.lines.reduce((b, l) => b + Number(l.qty || 0), 0), 0);
  const { view, pager } = usePager(rows, 'phiếu', JSON.stringify([text, whs, people, time]));
  return (
    <Page title={TITLE[kind]}>
      <ListLayout
        filters={
          <>
            <FilterGroup title="Kho">
              <CheckList options={whOpts} value={whs} onChange={setWhs} />
            </FilterGroup>
            <FilterGroup title="Thời gian">
              <TimeFilter value={time} onChange={setTime} />
            </FilterGroup>
            <FilterGroup title="Người làm">{peopleOpts.length ? <CheckList options={peopleOpts} value={people} onChange={setPeople} /> : <span className="small muted">Chưa có</span>}</FilterGroup>
            <Button kind="ghost" onClick={() => (setWhs([]), setPeople([]), setText(''), setTime(timeDefault('month')))}>
              Bỏ hết lọc
            </Button>
          </>
        }
        search={<SearchBar label="Tìm phiếu" placeholder="Theo số phiếu, lý do, mã / tên hàng, số khung, người làm, kho…" value={text} onChange={setText} />}
        actions={
          can('stock.transfer') && (
            <Link to={`${PATH[kind]}/new`} className="btn btn-primary">
              + {TITLE[kind]}
            </Link>
          )
        }
      >
        <ErrorBox error={list.error} onRetry={list.reload} />
        {list.loading && !list.data && <Loading />}
        {list.data && (
          <div className="inv-table card">
            <table className="table">
              <thead>
                <tr>
                  <th>Mã phiếu</th>
                  <th>Thời gian</th>
                  <th>Kho</th>
                  <th>Lý do</th>
                  <th className="num">Số lượng</th>
                  <th className="num">Giá trị (giá vốn)</th>
                  <th>Người làm</th>
                </tr>
              </thead>
              <tbody>
                <tr className="inv-total">
                  <td>{rows.length} phiếu</td>
                  <td colSpan={3} />
                  <td className="num">{fmtQty(String(qty))}</td>
                  <td className="num">{fmtMoney(total.toString())}</td>
                  <td />
                </tr>
                {view.length === 0 && (
                  <tr>
                    <td colSpan={7} className="muted">
                      Không có phiếu nào khớp điều kiện tìm.
                    </td>
                  </tr>
                )}
                {view.map((x) => [
                  <tr key={x.id} className="clickable" onClick={() => setOpen(open === x.id ? null : x.id)}>
                    <td className="mono">
                      <strong>{x.docNo}</strong>
                    </td>
                    <td>{fmtDateTime(x.createdAt)}</td>
                    <td>{x.warehouseName}</td>
                    <td>{x.reason}</td>
                    <td className="num">{fmtQty(String(x.lines.reduce((b, l) => b + Number(l.qty || 0), 0)))}</td>
                    <td className="num">{fmtMoney(x.value)}</td>
                    <td>{x.createdByName ?? ''}</td>
                  </tr>,
                  open === x.id && (
                    <tr key={`${x.id}-d`} className="inv-detail">
                      <td colSpan={7}>
                        <table className="table">
                          <thead>
                            <tr>
                              <th>Mã hàng</th>
                              <th>Tên hàng</th>
                              <th>Số khung / serial</th>
                              <th className="num">Số lượng</th>
                              <th className="num">Giá vốn</th>
                            </tr>
                          </thead>
                          <tbody>
                            {x.lines.map((l, i) => (
                              <tr key={i}>
                                <td className="mono">{l.productCode}</td>
                                <td>{l.name}</td>
                                <td className="mono">{l.serial ?? ''}</td>
                                <td className="num">{fmtQty(l.qty)}</td>
                                <td className="num">{fmtMoney(l.value)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                        {x.docs.length > 0 && <DocLinks docs={x.docs} />}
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

/** W31: màn tạo phiếu như KiotViet: bảng hàng bên trái, thông tin phiếu và nút Hoàn thành bên phải. */
export function StockIssueNew({ kind }: { kind: Kind }) {
  const { branch } = useSession();
  const w = useWarehouses();
  const [wh, setWh] = useState('');
  const [lines, setLines] = useState<Line[]>([]);
  const [reason, setReason] = useState('');
  const [docs, setDocs] = useState<{ ref: string; name: string }[]>([]);
  const [key] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  useEffect(() => {
    if (!wh && w.main) setWh(w.main.id);
  }, [wh, w.main]);
  const bad = lines.some((l) => 'productCode' in l && (!(Number(l.qty) > 0) || Number(l.qty) > Number(l.max)));
  const qty = lines.reduce((a, l) => a + ('serial' in l ? 1 : Number(l.qty) || 0), 0);
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      await api<{ docNo: string; value: string }>('/inventory/issues', {
        body: { warehouseId: wh, kind, reason: reason.trim(), docs, lines: lines.map((l) => ('serial' in l ? { serial: l.serial } : { productCode: l.productCode, qty: l.qty })) },
        idempotencyKey: key,
      });
      navigate(PATH[kind]);
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Page title={TITLE[kind]}>
      {kind === 'scrap' && <Notice>Xuất hủy làm hàng mất khỏi kho (hỏng, vỡ, mất). Chỉ quản lý, chủ cửa hàng lưu được. Nhớ chụp ảnh hàng hỏng tải lên làm chứng từ.</Notice>}
      <div className="tf-grid">
        <div className="card stack">
          <div className="row">
            <Link to={PATH[kind]} aria-label="Quay lại danh sách">
              ←
            </Link>
            <strong>{TITLE[kind]}</strong>
            <div style={{ flex: 1 }}>
              <ItemFind warehouseId={wh} onPick={(it) => setLines((ls) => (ls.some((l) => 'productCode' in l && l.productCode === it.productCode) ? ls : [...ls, { productCode: it.productCode, name: it.name, qty: '1', max: it.onHand }]))} />
            </div>
          </div>
          <ScanInput mode="code" continuous={false} label="Hoặc quét / gõ số khung, serial pin" onScan={(s) => setLines((ls) => (ls.some((l) => 'serial' in l && l.serial === s) ? ls : [...ls, { serial: s }]))} />
          <table className="table issue-lines">
            <thead>
              <tr>
                <th>STT</th>
                <th>Mã hàng</th>
                <th>Tên hàng</th>
                <th className="num">Tồn kho</th>
                <th style={{ width: 140 }}>SL xuất</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {lines.length === 0 && (
                <tr>
                  <td colSpan={6} className="muted">
                    Tìm hàng ở ô trên để thêm vào phiếu.
                  </td>
                </tr>
              )}
              {lines.map((l, i) => (
                <tr key={i}>
                  <td>{i + 1}</td>
                  <td className="mono">{'serial' in l ? l.serial : l.productCode}</td>
                  <td>{'serial' in l ? 'Theo số khung / serial' : l.name}</td>
                  <td className="num">{'serial' in l ? '' : fmtQty(l.max)}</td>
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
        </div>
        <aside className="card stack tf-side">
          <div className="small muted">{branch?.name}</div>
          <dl className="tf-dl">
            <dt>Mã phiếu</dt>
            <dd className="muted">Mã phiếu tự động</dd>
            <dt>Tổng số lượng</dt>
            <dd>{fmtQty(String(qty))}</dd>
          </dl>
          <span className="field-label">Xuất từ kho</span>
          <div className="wh-tabs" role="group" aria-label="Xuất từ kho">
            {w.mine.map((x) => (
              <button key={x.id} type="button" className={`wh-tab${wh === x.id ? ' on' : ''}`} onClick={() => (setWh(x.id), setLines([]))}>
                <strong>{x.name}</strong>
              </button>
            ))}
          </div>
          <Input aria-label="Lý do" placeholder={`Lý do (bắt buộc). ${REASON_HINT[kind]}`} value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
          <DocInput value={docs} onChange={setDocs} hint={kind === 'scrap' ? 'Ảnh hàng hỏng, biên bản hủy (ảnh hoặc PDF, tối đa 10 tệp)' : 'Phiếu đề nghị, ảnh (ảnh hoặc PDF, tối đa 10 tệp)'} />
          <ErrorBox error={err} />
          <Button busy={busy} disabled={!wh || !lines.length || bad || reason.trim().length < 3} onClick={save}>
            Hoàn thành
          </Button>
          <p className="small muted">Hoàn thành là trừ kho ngay theo giá vốn.</p>
        </aside>
      </div>
    </Page>
  );
}
