/**
 * W29 — "Sửa chữa, bảo hành" (anh dặn: gộp thành một khung như Bán hàng, bỏ các mục Tiếp nhận / Lệnh sửa chữa / Thợ /
 * Xuất xưởng / Bảo hành cũ). Một màn: chọn Sửa chữa hoặc Bảo hành, tìm xe (số khung, biển số), khách, phụ tùng (Kho phụ tùng),
 * công việc, thu tiền. "Lưu lệnh (đang sửa)" = xe còn ở xưởng; "Xong, thu tiền" = đóng lệnh, xuất phụ tùng, thu tiền một lần.
 */
import { PAY_TYPE_LABEL, type PayType } from '@vin/shared';
import { useEffect, useRef, useState } from 'react';
import { AskApproval } from '../components/AskApproval';
import { createCustomerOnce, emptyForm, type Customer, type CustomerDraft } from '../components/CustomerPicker';
import { MoneyInput, missingRef, PaymentsInput, sumMoney, type PayRow } from '../components/Payments';
import { ScanInput } from '../components/ScanInput';
import { DocBar } from '../components/StickyKit';
import { useSuggestKeys } from '../components/Suggest';
import { setLeaveGuard } from '../lib/task-mode';
import { Fold, PayHead, PayItem, PickBar, useCheckoutStep } from '../components/CheckoutSteps';
import { UserRound } from 'lucide-react';
import { Button, DataTable, ErrorBox, Input, Notice, Page, Select, Textarea } from '../components/ui';
import { api } from '../lib/api';
import { fmtDate, fmtDateTime, fmtMoney, fmtQty } from '../lib/format';
import { Link, navigate } from '../lib/router';
import { useApi } from '../lib/use-api';
import type { CatalogItem } from './Pos';
import { CustomerBox, StockSearch } from './VehicleSales';
import { RO_STATUS, WARRANTY_TEXT, type RoStatus } from './Workshop';

type Kind = 'repair' | 'warranty';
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
interface Line {
  item: CatalogItem;
  lineType: 'part' | 'labor';
  qty: string;
  /** Giá gõ tay (công việc chưa có giá); trống = giá danh mục. */
  price: string;
  payType: PayType;
}
interface OpenRo {
  id: string;
  roNo: string;
  vin: string;
  plateNo: string | null;
  status: RoStatus;
  serviceType: string | null;
  openedAt: string;
  customerTotal: string;
  debt: string;
}

const priceOf = (l: Line) => BigInt(l.price || l.item.retailPrice || '0');
// W43 (Gemini H4): ô số lượng trống tính là 1 (đúng số gửi lên máy chủ), không hiện 0đ.
const amountOf = (l: Line) => priceOf(l) * BigInt(Math.max(0, Math.round(Number(l.qty || '1') || 0)));

/** Tìm công việc (danh mục loại "công việc"): gõ là ra. */
function LaborSearch({ onPick }: { onPick: (it: CatalogItem) => void }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [found, setFound] = useState<CatalogItem[]>([]);
  useEffect(() => {
    if (!open) return;
    let live = true;
    const t = setTimeout(() => void api<CatalogItem[]>('/catalog/items', { query: { q: q.trim(), kind: 'labor', limit: '40' } }).then((r) => live && setFound(r), () => undefined), 200);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [q, open]);
  const choose = (x: CatalogItem) => (onPick(x), setQ(''), setOpen(false));
  const keys = useSuggestKeys(found, open, choose, () => setOpen(false));
  return (
    <div className="search-box">
      <Input aria-label="Tìm công việc" placeholder="Tìm công việc: thay dầu, bảo dưỡng, kiểm tra điện…" value={q} onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)} onChange={(e) => (setQ(e.target.value), setOpen(true))} onKeyDown={keys.onKeyDown} />
      {open && (
        <ul className="search-drop" role="listbox">
          {found.length === 0 && <li className="muted small">{q ? 'Không thấy công việc nào' : 'Chưa có công việc trong danh mục'}</li>}
          {found.map((x, i) => (
            <li key={x.id} {...keys.itemProps(i)}>
              <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => choose(x)}>
                <span className="sd-name">{x.name}</span>
                <span className="sd-code">{x.productCode}</span>
                <span className="sd-price">{x.retailPrice ? fmtMoney(x.retailPrice) : 'gõ giá'}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** `initialKind` từ menu (W43: Sửa chữa / Bảo hành riêng): đã chọn rồi thì quét xe còn bảo hành KHÔNG tự đổi sang Bảo hành. */
// eslint-disable-next-line complexity -- nợ kỹ thuật W51 (docs/no-ky-thuat.md)
export function WorkshopDesk({ initialKind }: { initialKind?: Kind } = {}) {
  const [kind, setKind] = useState<Kind>(initialKind ?? 'repair');
  const [rec, setRec] = useState<Reception | null>(null);
  const [cust, setCust] = useState<Customer | null>(null);
  const [draft, setDraft] = useState<CustomerDraft>(() => emptyForm());
  const [adding, setAdding] = useState(false);
  const [pendingQr, setPendingQr] = useState<string | null>(null);
  const [plate, setPlate] = useState('');
  const [odo, setOdo] = useState('');
  const [note, setNote] = useState('');
  const [lines, setLines] = useState<Line[]>([]);
  const [pays, setPays] = useState<PayRow[]>([]);
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [st, setSt] = useState('open');
  // W49 (anh dặn, như KiotViet): điện thoại 2 bước: chọn xe + hàng → Thanh toán (màn riêng). Lưu tạm = lưu lệnh, xe đang sửa.
  const [step, setStep] = useCheckoutStep();
  const [openCust, setOpenCust] = useState(false);
  const open = useApi<OpenRo[]>('/workshop/repair-orders', st === 'open' ? {} : { status: st });

  const lookup = async (q: string) => {
    setErr(null);
    setDone(null);
    try {
      const r = await api<Reception>('/workshop/reception', { query: { q } });
      setRec(r);
      setCust(r.customer);
      setPlate(r.plateNo ?? '');
      // W43 (thử nghiệm 09/12): vào từ "Sửa chữa" mà xe còn bảo hành thì trước đây tự đổi sang Bảo hành → bảo dưỡng khách trả thành 0đ.
      if (!initialKind && r.warranty.status === 'valid' && lines.length === 0) setKind('warranty');
    } catch (e) {
      setErr(e as Error);
    }
  };
  const pickKind = (k: Kind) => {
    setKind(k);
    setLines((ls) => ls.map((l) => ({ ...l, payType: k === 'warranty' ? 'warranty' : 'customer' })));
  };
  const add = (lineType: 'part' | 'labor') => (it: CatalogItem) =>
    setLines((ls) => (ls.some((l) => l.item.id === it.id) ? ls.map((l) => (l.item.id === it.id ? { ...l, qty: String((Number(l.qty) || 0) + 1) } : l)) : [...ls, { item: it, lineType, qty: '1', price: '', payType: kind === 'warranty' ? 'warranty' : 'customer' }]));
  const setLine = (id: string, p: Partial<Line>) => setLines((ls) => ls.map((l) => (l.item.id === id ? { ...l, ...p } : l)));

  const custLines = lines.filter((l) => l.payType === 'customer');
  const total = custLines.reduce((s, l) => s + amountOf(l), 0n);
  const wtyTotal = lines.filter((l) => l.payType === 'warranty').reduce((s, l) => s + amountOf(l), 0n);
  const paid = BigInt(sumMoney(pays.map((p) => p.amount)));
  const left = total > paid ? total - paid : 0n;
  const draftOk = !!draft.name.trim() && draft.phone.replace(/\D/g, '').length >= 9;
  const hasCustomer = !!cust || (adding && draftOk);
  const noPrice = lines.some((l) => l.payType === 'customer' && priceOf(l) === 0n);
  const ok = !!rec && hasCustomer && !missingRef(pays) && paid <= total;

  const reset = () => {
    setRec(null);
    setCust(null);
    setDraft(emptyForm());
    setAdding(false);
    setPlate('');
    setOdo('');
    setNote('');
    setLines([]);
    setPays([]);
    setKey(crypto.randomUUID());
    setStep('pick');
  };
  const dirtyRef = useRef(false);
  dirtyRef.current = !!rec || lines.length > 0;
  useEffect(() => setLeaveGuard({ dirty: () => dirtyRef.current }), []);
  // QA 14/12 vòng 2 (lỗi 9): số tự điền lần trước (khách trả đủ tiền mặt). Quay lại thêm / bớt hàng rồi vào Thanh toán lần nữa thì
  // điền lại theo tổng mới (trước: giữ số cũ → bấm "Xong, thu tiền" là khách nợ phần thêm mà không ai để ý).
  const autoPay = useRef<string | null>(null);
  const goPay = () => {
    const auto = pays.length === 1 && pays[0]!.method === 'cash' && pays[0]!.amount === autoPay.current;
    if ((pays.length === 0 || auto) && total > 0n) {
      setPays([{ method: 'cash', amount: total.toString() }]);
      autoPay.current = total.toString();
    }
    setStep('pay');
  };

  const lastFinish = useRef(false);
  const submit = async (finish: boolean, approvalId?: string) => {
    if (!rec) return;
    lastFinish.current = finish;
    setBusy(true);
    setErr(null);
    setDone(null);
    try {
      let c = cust;
      if (!c && adding && draftOk) {
        c = await createCustomerOnce(draft);
        setCust(c);
        setAdding(false);
      }
      if (!c) throw new Error('Phải có khách: tìm khách cũ hoặc thêm khách mới.');
      const r = await api<{ id: string; roNo: string; status: RoStatus; next?: string }>('/workshop/quick', {
        body: {
          kind,
          finish,
          vin: rec.vin,
          plateNo: plate || undefined,
          customerId: c.id,
          odometer: odo ? Number(odo) : undefined,
          note: note || undefined,
          lines: lines.map((l) => ({ lineType: l.lineType, productCode: l.item.productCode, qty: l.qty || '1', payType: l.payType, ...(l.price ? { unitPrice: l.price } : {}) })),
          payments: finish ? pays : [],
          approvalId,
        },
        idempotencyKey: key,
      });
      // W40: lệnh bảo hành có phụ tùng dừng ở "xong" chờ quét xác cũ → mở lệnh để quét rồi thu tiền.
      if (r.next) return navigate(`/workshop/${r.id}`);
      setDone(finish ? `Xong lệnh ${r.roNo}: đã xuất phụ tùng, thu tiền, đóng lệnh.` : `Đã lưu lệnh ${r.roNo}: xe đang sửa (xem ở danh sách bên dưới).`);
      reset();
      open.reload();
    } catch (e) {
      const ex = e as Error & { roId?: string; body?: { roId?: string } };
      const roId = ex.roId ?? ex.body?.roId;
      if (roId) return navigate(`/workshop/${roId}`);
      setErr(ex);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Page
      title={kind === 'warranty' ? 'Phiếu bảo hành' : 'Phiếu sửa chữa'}
      actions={
        // W43 (anh dặn): góc trên chọn Sửa chữa / Bảo hành, chuyển qua lại được, giữ nguyên xe và hàng đã nhập.
        <div className="seg" role="group" aria-label="Loại phiếu">
          <button type="button" className={`seg__btn${kind === 'repair' ? ' on' : ''}`} aria-pressed={kind === 'repair'} onClick={() => pickKind('repair')}>
            Sửa chữa
          </button>
          <button type="button" className={`seg__btn${kind === 'warranty' ? ' on' : ''}`} aria-pressed={kind === 'warranty'} onClick={() => pickKind('warranty')}>
            Bảo hành
          </button>
        </div>
      }
    >
      <div className="row">
        <Link to="/workshop" className="m-dup">← Danh sách sửa chữa, bảo hành</Link>
      </div>
      <ErrorBox error={err} />
      {done && <Notice tone="ok">{done}</Notice>}
      {/* W43 (Gemini H4): duyệt xong làm lại đúng việc đang bấm (Xong, thu tiền / Lưu), không tự đổi thành Lưu. */}
      <AskApproval error={err} onApproved={(id) => void submit(lastFinish.current, id)} />
      <div className={`sale-grid step-${step}`}>
        <div className="sale-main">
          <section className="card stack">
            <h2>Xe</h2>
            <ScanInput mode="raw" continuous={false} label="Quét số khung hoặc gõ biển số" onScan={lookup} />
            {rec && (
              <>
                <div className="vf-name">
                  <div>
                    <span className="small muted">Số khung</span>
                    <strong className="mono">{rec.vin}</strong>
                  </div>
                  <div>
                    <span className="small muted">Biển số</span>
                    <Input aria-label="Biển số" value={plate} onChange={(e) => setPlate(e.target.value.toUpperCase())} />
                  </div>
                  <div>
                    <span className="small muted">Số km hiện tại{rec.lastOdometer !== null ? ` (lần trước ${rec.lastOdometer.toLocaleString('vi-VN')})` : ''}</span>
                    <Input aria-label="Số km" inputMode="numeric" value={odo} onChange={(e) => setOdo(e.target.value.replace(/\D/g, ''))} />
                  </div>
                </div>
                <Notice tone={rec.warranty.status === 'valid' ? 'ok' : 'warn'}>
                  {WARRANTY_TEXT[rec.warranty.status]}
                  {rec.warranty.end ? ` đến ${fmtDate(rec.warranty.end)}` : ''}
                  {rec.warranty.reason ? `: ${rec.warranty.reason}` : ''}
                  {rec.soldByUs ? '. Xe cửa hàng mình bán.' : ''}
                </Notice>
                {kind === 'warranty' && rec.warranty.status === 'expired' && <Notice tone="warn">Xe hết bảo hành: làm bảo hành cần quản lý duyệt, hoặc chọn Sửa chữa.</Notice>}
                {(rec.history.length > 0 || rec.dmsHistory.length > 0) && (
                  <details>
                    <summary>
                      Lịch sử sửa ({rec.history.length} trên phần mềm, {rec.dmsHistory.length} trên DMS)
                    </summary>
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
                <Textarea placeholder="Khách báo bệnh / ghi chú" value={note} onChange={(e) => setNote(e.target.value)} />
              </>
            )}
            {!rec && <p className="small muted">Quét hoặc gõ số khung / biển số rồi Enter: hiện chủ xe, hạn bảo hành, lịch sử sửa.</p>}
          </section>

          <Fold title="Khách hàng" icon={<UserRound size={20} aria-hidden />} summary={cust?.name || (adding && draft.name) || 'Chưa chọn khách'} open={openCust} onToggle={() => setOpenCust((o) => !o)}>
            <h2 className="fold-title">Khách hàng</h2>
            <CustomerBox cust={cust} setCust={setCust} draft={draft} setDraft={setDraft} adding={adding} setAdding={setAdding} needCustomer pendingQr={pendingQr} clearQr={() => setPendingQr(null)} />
          </Fold>

          <section className="card stack">
            <DocBar>
              <h2>Phụ tùng, công việc</h2>
              <div className="car-grid" style={{ gridTemplateColumns: '1fr 1fr' }}>
                <StockSearch label="Tìm phụ tùng" placeholder="Tìm phụ tùng trong Kho phụ tùng: mã, tên" kinds="part,accessory,battery" onHand="main" onPick={add('part')} />
                <LaborSearch onPick={add('labor')} />
              </div>
            </DocBar>
            {lines.length > 0 && (
              <div className="doc-page-lines">
              <table className="table">
                <thead>
                  <tr>
                    <th>Hàng / việc</th>
                    <th>SL</th>
                    <th className="num">Đơn giá</th>
                    <th>Ai trả</th>
                    <th className="num">Thành tiền</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {lines.map((l) => (
                    <tr key={l.item.id}>
                      <td>
                        <strong>{l.item.name}</strong>
                        <div className="small muted">
                          {l.lineType === 'part' ? 'Phụ tùng' : 'Công việc'} · {l.item.productCode}
                          {l.lineType === 'part' && l.item.onHand !== undefined ? ` · tồn ${fmtQty(l.item.onHand)}` : ''}
                        </div>
                      </td>
                      <td>
                        <div className="qty-step">
                          <button type="button" aria-label={`Bớt ${l.item.productCode}`} onClick={() => setLine(l.item.id, { qty: String(Math.max(1, (Number(l.qty) || 1) - 1)) })}>
                            −
                          </button>
                          <Input aria-label={`Số lượng ${l.item.productCode}`} inputMode="numeric" value={l.qty} style={{ width: 52, textAlign: 'center' }} onChange={(e) => setLine(l.item.id, { qty: e.target.value.replace(/\D/g, '') })} />
                          <button type="button" aria-label={`Thêm ${l.item.productCode}`} onClick={() => setLine(l.item.id, { qty: String((Number(l.qty) || 0) + 1) })}>
                            +
                          </button>
                        </div>
                      </td>
                      <td className="num" style={{ width: 130 }}>
                        {l.lineType === 'labor' ? <MoneyInput label={`Giá ${l.item.productCode}`} value={l.price || l.item.retailPrice || ''} onChange={(v) => setLine(l.item.id, { price: v })} /> : l.item.retailPrice ? fmtMoney(l.item.retailPrice) : <span className="error">chưa có giá</span>}
                      </td>
                      <td>
                        <Select aria-label={`Ai trả ${l.item.productCode}`} value={l.payType} onChange={(e) => setLine(l.item.id, { payType: e.target.value as PayType })} style={{ width: 'auto' }}>
                          {(['customer', 'warranty'] as const).map((p) => (
                            <option key={p} value={p}>
                              {p === 'customer' ? 'Khách trả' : PAY_TYPE_LABEL[p]}
                            </option>
                          ))}
                        </Select>
                      </td>
                      <td className="num">{l.payType === 'customer' ? fmtMoney(amountOf(l).toString()) : <span className="muted">0 (bảo hành)</span>}</td>
                      <td>
                        <button type="button" className="x-btn" aria-label={`Bỏ ${l.item.productCode}`} onClick={() => setLines((ls) => ls.filter((x) => x.item.id !== l.item.id))}>
                          ×
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            )}
            <p className="small muted">Phụ tùng xuất từ Kho phụ tùng của chi nhánh khi bấm lưu. {kind === 'warranty' ? 'Bảo hành: dòng "Bảo hành" khách không trả, VinFast trả (làm claim ở mục Claim VinFast).' : ''}</p>
          </section>
        </div>

        <aside className="sale-pay card">
          <PayHead onBack={() => setStep('pick')} count={lines.length} due={total}>
            {lines.map((l) => (
              <PayItem key={l.item.id} name={`${l.item.name}${l.payType === 'warranty' ? ' (bảo hành)' : ''}`} qty={l.qty} amount={l.payType === 'customer' ? amountOf(l) : 0n} />
            ))}
          </PayHead>
          <h2>{kind === 'warranty' ? 'Bảo hành' : 'Sửa chữa'}</h2>
          <table className="pay-table">
            <tbody>
              <tr>
                <td>Khách</td>
                <td className="num">{cust?.name || (adding && draft.name) || '—'}</td>
              </tr>
              <tr>
                <td>Xe</td>
                <td className="num">{rec ? plate || rec.vin : '—'}</td>
              </tr>
              {wtyTotal > 0n && (
                <tr>
                  <td>VinFast trả (bảo hành)</td>
                  <td className="num">{fmtMoney(wtyTotal.toString())}</td>
                </tr>
              )}
              <tr className="pay-total">
                <td>Khách cần trả</td>
                <td className="num">{fmtMoney(total.toString())}</td>
              </tr>
            </tbody>
          </table>
          {total > 0n && (
            <div className="stack">
              <span className="field-label">Phương thức thanh toán</span>
              <PaymentsInput tabs value={pays} onChange={setPays} customerId={cust?.id} due={total.toString()} />
            </div>
          )}
          <table className="pay-table">
            <tbody>
              <tr>
                <td>Khách đưa</td>
                <td className="num">{fmtMoney(paid.toString())}</td>
              </tr>
              <tr className="pay-strong">
                <td>Còn nợ</td>
                <td className="num">{fmtMoney(left.toString())}</td>
              </tr>
            </tbody>
          </table>
          {paid > total && <Notice tone="warn">Khách đưa nhiều hơn số cần trả: ghi đúng số tiền.</Notice>}
          {noPrice && <Notice tone="warn">Có dòng khách trả mà chưa có giá: gõ giá công việc, hoặc báo quản lý đặt giá phụ tùng.</Notice>}
          <div className="pay-actions m-actbar">
            <Button kind="secondary" busy={busy} disabled={!ok} onClick={() => submit(false)}>
              Lưu lệnh (đang sửa)
            </Button>
            <Button busy={busy} disabled={!ok || lines.length === 0} onClick={() => submit(true)}>
              Xong, thu tiền
            </Button>
          </div>
          <p className="small muted">Xe còn ở xưởng thì bấm Lưu lệnh; sửa xong, khách nhận xe thì bấm Xong, thu tiền (đóng lệnh).</p>
          <Button kind="ghost" onClick={reset}>
            Làm lại
          </Button>
        </aside>
      </div>
      <PickBar step={step} count={lines.length} total={total} label="Khách cần trả" onSave={() => void submit(false)} saveDisabled={!ok || busy} onPay={goPay} payDisabled={!rec || lines.length === 0} />

      <section className="card stack">
        <div className="row">
          <h2 style={{ flex: 1 }}>Xe ở xưởng</h2>
          <Select aria-label="Lọc lệnh" value={st} onChange={(e) => setSt(e.target.value)} style={{ width: 'auto' }}>
            <option value="open">Đang mở + 30 ngày</option>
            {Object.entries(RO_STATUS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </Select>
        </div>
        <ErrorBox error={open.error} onRetry={open.reload} />
        {open.data && (
          <DataTable
            rows={open.data}
            rowKey={(x) => x.id}
            onRow={(x) => navigate(`/workshop/${x.id}`)}
            columns={[
              { key: 'n', label: 'Lệnh', render: (x) => <Link to={`/workshop/${x.id}`}>{x.roNo}</Link> },
              { key: 'v', label: 'Xe', render: (x) => x.plateNo ?? x.vin },
              { key: 's', label: 'Loại', render: (x) => x.serviceType ?? '' },
              { key: 'o', label: 'Ngày nhận', render: (x) => fmtDateTime(x.openedAt) },
              { key: 't', label: 'Khách trả', align: 'right', render: (x) => fmtMoney(x.customerTotal) },
              { key: 'd', label: 'Còn nợ', align: 'right', render: (x) => fmtMoney(x.debt) },
              { key: 'st', label: 'Trạng thái', render: (x) => RO_STATUS[x.status] },
            ]}
          />
        )}
      </section>
    </Page>
  );
}
