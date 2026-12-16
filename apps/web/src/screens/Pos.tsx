/**
 * Bán quầy (T09): quét hoặc tìm mã, sửa số lượng / giảm giá, chọn khách (không bắt buộc), thu tiền vào ca.
 * Giá lấy từ bảng giá hiện hành (máy chủ tính lại khi chốt, màn hình chỉ xem trước).
 */
import { X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { CustomerPicker, type Customer } from '../components/CustomerPicker';
import { AskApproval } from '../components/AskApproval';
import { missingRef, MoneyInput, PaymentsInput, sumMoney, type PayRow } from '../components/Payments';
import { ScanInput } from '../components/ScanInput';
import { Button, DataTable, ErrorBox, Field, Input, Notice, Page } from '../components/ui';
import { api, ApiError } from '../lib/api';
import { fmtDateTime, fmtMoney, fmtQty } from '../lib/format';
import { useSession } from '../lib/session';
import { useApi } from '../lib/use-api';
import { useWarehouses, whLabel } from '../lib/warehouses';

export interface CatalogItem {
  id: string;
  kind: string;
  productCode: string;
  name: string;
  model: string | null;
  retailPrice: string | null;
  active?: boolean;
  /** W24 */
  color?: string | null;
  isGift?: boolean;
  vatRate?: number | null;
  /** Tên trên DMS (xe: tên phiên bản, vd FELIZ_2025_HT_Marble_Green_GNW). */
  dmsName?: string | null;
  /** W26: tồn ở kho chi nhánh khi tìm với `onHand`. */
  onHand?: string;
  /** W42: vai trò không được xem số tồn: máy chủ chỉ báo còn / hết hàng. */
  inStock?: boolean;
  /** W51: đơn vị gốc và đơn vị quy đổi (hộp, thùng…). */
  uom?: string | null;
  units?: { unit: string; factor: string; barcode: string | null }[];
}
interface Line {
  item: CatalogItem;
  qty: string;
  discount: string;
}
interface RetailSale {
  id: string;
  status: 'posted' | 'cancelled' | string;
  total: string;
  paid: string;
  debt: string;
  invoiceRequested: boolean;
  invoiceNo: string | null;
  invoicePending: boolean;
  customerId?: string | null;
  createdAt: string;
  lines: { productCode: string; name: string; qty: string; amount: string; returnedQty?: string }[];
}

/** Khách trả lại một phần đơn (W9): chọn số lượng trả từng mã, lý do, trả tiền mặt hay chuyển khoản. Nhân viên cần quản lý duyệt. */
function ReturnPanel({ sale, onDone }: { sale: RetailSale; onDone: () => void }) {
  const left = sale.lines.map((l) => ({ code: l.productCode, max: Number(l.qty) - Number(l.returnedQty ?? '0') }));
  const [qty, setQty] = useState<Record<string, string>>({});
  const [reason, setReason] = useState('');
  const [method, setMethod] = useState<'cash' | 'bank' | 'deposit'>('cash');
  const [ref, setRef] = useState('');
  const [key] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const lines = left.filter((l) => Number(qty[l.code] || '0') > 0).map((l) => ({ productCode: l.code, qty: qty[l.code]! }));
  const go = async (approvalId?: string) => {
    setBusy(true);
    setErr(null);
    try {
      const r = await api<{ docNo: string; refund?: string }>(`/pos/sales/${sale.id}/return`, { body: { lines, reason, method, bankRef: method === 'bank' ? ref : undefined, approvalId }, idempotencyKey: key });
      // QA 14/12 vòng 2: bấm lại sau rớt mạng, máy chủ trả phiếu đã ghi (không kèm số tiền): không hiện "hoàn NaN".
      setOk(r.refund ? `Đã ghi phiếu trả hàng ${r.docNo}, ${method === 'deposit' ? 'giữ làm tiền cọc' : 'hoàn'} ${fmtMoney(r.refund)}.` : `Đã ghi phiếu trả hàng ${r.docNo}.`);
      onDone();
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };
  if (ok) return <Notice tone="ok">{ok}</Notice>;
  return (
    <div className="card stack">
      <h3>Khách trả lại hàng</h3>
      {left.map((l) => (
        <label key={l.code} className="row">
          <span style={{ flex: 1 }}>
            {l.code} (trả được {fmtQty(String(l.max))})
          </span>
          <Input aria-label={`Trả ${l.code}`} inputMode="decimal" style={{ width: 80 }} value={qty[l.code] ?? ''} onChange={(e) => setQty({ ...qty, [l.code]: e.target.value.replace(/[^\d.]/g, '') })} />
        </label>
      ))}
      <Input placeholder="Lý do (bắt buộc)" aria-label="Lý do trả" value={reason} onChange={(e) => setReason(e.target.value)} />
      <select className="input" aria-label="Trả tiền bằng" value={method} onChange={(e) => setMethod(e.target.value as 'cash' | 'bank' | 'deposit')}>
        <option value="cash">Trả tiền mặt</option>
        <option value="bank">Chuyển khoản</option>
        {sale.customerId && <option value="deposit">Giữ làm tiền cọc của khách</option>}
      </select>
      {method === 'bank' && <Input placeholder="Mã giao dịch" aria-label="Mã giao dịch trả" value={ref} onChange={(e) => setRef(e.target.value)} />}
      <ErrorBox error={err} />
      <AskApproval error={err} onApproved={(id) => void go(id)} />
      <Button busy={busy} disabled={!lines.length || reason.trim().length < 3 || (method === 'bank' && ref.trim().length < 3)} onClick={() => go()}>
        Ghi trả hàng
      </Button>
    </div>
  );
}

/** Tiền một dòng (xem trước): giá × số lượng − giảm, làm tròn đồng. */
export function lineAmount(l: { item: { retailPrice: string | null }; qty: string; discount: string }): string {
  const price = BigInt(l.item.retailPrice ?? '0');
  const [i = '0', f = ''] = (l.qty || '0').split('.');
  const milli = BigInt(i) * 1000n + BigInt((f + '000').slice(0, 3));
  const gross = (price * milli + 500n) / 1000n;
  const net = gross - BigInt(l.discount || '0');
  return (net < 0n ? 0n : net).toString();
}

function ItemSearch({ onPick }: { onPick: (it: CatalogItem) => void }) {
  const [q, setQ] = useState('');
  const [list, setList] = useState<CatalogItem[] | null>(null);
  const [err, setErr] = useState<Error | null>(null);
  const find = async () => {
    setErr(null);
    try {
      setList(await api<CatalogItem[]>('/catalog/items', { query: { q } }));
    } catch (e) {
      setErr(e as Error);
    }
  };
  // W52 (anh dặn): gõ là gợi ý hàng ngay, không cần bấm Tìm.
  useEffect(() => {
    const t = q.trim();
    if (!t) return setList(null);
    let live = true;
    const h = setTimeout(() => void api<CatalogItem[]>('/catalog/items', { query: { q: t } }).then((r) => live && (setList(r), setErr(null)), (e: Error) => live && setErr(e)), 250);
    return () => {
      live = false;
      clearTimeout(h);
    };
  }, [q]);
  return (
    <div className="stack">
      <div className="row">
        <Input placeholder="Tìm theo mã hoặc tên hàng" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && find()} style={{ flex: 1 }} />
        <Button kind="secondary" onClick={find} disabled={!q.trim()}>
          Tìm
        </Button>
      </div>
      <ErrorBox error={err} />
      {list && (
        <ul className="pick-list">
          {list.length === 0 && <li className="muted">Không thấy mã nào.</li>}
          {list.map((it) => (
            <li key={it.id}>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => {
                  onPick(it);
                  setList(null);
                  setQ('');
                }}
              >
                <strong>{it.productCode}</strong> {it.name} · {it.retailPrice ? fmtMoney(it.retailPrice) : 'chưa có giá'}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function TodaySales({ tick }: { tick: number }) {
  const { can } = useSession();
  const r = useApi<RetailSale[]>('/pos/sales', { t: tick });
  const [err, setErr] = useState<Error | null>(null);
  const [returning, setReturning] = useState<string | null>(null);
  const clearInvoice = async (s: RetailSale) => {
    if (!window.confirm(`Gỡ số hóa đơn ${s.invoiceNo} (hóa đơn đã hủy bên nơi xuất)?`)) return;
    setErr(null);
    try {
      await api(`/pos/sales/${s.id}/invoice`, { method: 'PATCH', body: { invoiceNo: null }, noConfirm: true });
      r.reload();
    } catch (e) {
      setErr(e as Error);
    }
  };
  const cancel = async (s: RetailSale) => {
    const reason = window.prompt('Lý do hủy phiếu?');
    if (!reason?.trim()) return;
    setErr(null);
    try {
      const key = crypto.randomUUID();
      try {
        await api(`/pos/sales/${s.id}/cancel`, { body: { reason }, idempotencyKey: key });
      } catch (e) {
        // W22: tiền chuyển khoản đã khớp sao kê → hỏi mã giao dịch chuyển trả khách.
        if (!(e instanceof ApiError && e.code === 'REFUND_BANK_REF_REQUIRED')) throw e;
        const refundBankRef = window.prompt(`${e.message}\nMã giao dịch chuyển trả:`);
        if (!refundBankRef?.trim()) return;
        await api(`/pos/sales/${s.id}/cancel`, { body: { reason, refundBankRef }, idempotencyKey: key });
      }
      r.reload();
    } catch (e) {
      setErr(e as Error);
    }
  };
  const invoice = async (s: RetailSale) => {
    const no = window.prompt('Số hóa đơn điện tử?');
    if (!no?.trim()) return;
    setErr(null);
    try {
      await api(`/pos/sales/${s.id}/invoice`, { method: 'PATCH', body: { invoiceNo: no } });
      r.reload();
    } catch (e) {
      setErr(e as Error);
    }
  };
  return (
    <>
      <h2>Phiếu hôm nay</h2>
      <ErrorBox error={r.error ?? err} />
      {r.data && (
        <DataTable
          rows={r.data}
          rowKey={(s) => s.id}
          columns={[
            { key: 't', label: 'Giờ', render: (s) => fmtDateTime(s.createdAt) },
            { key: 'h', label: 'Hàng', render: (s) => s.lines.map((l) => `${l.productCode} × ${fmtQty(l.qty)}`).join(', ') },
            { key: 'm', label: 'Tổng', align: 'right', render: (s) => fmtMoney(s.total) },
            { key: 'n', label: 'Còn nợ', align: 'right', render: (s) => (s.debt !== '0' ? fmtMoney(s.debt) : '') },
            {
              key: 's',
              label: 'Trạng thái',
              render: (s) =>
                s.status === 'cancelled' ? (
                  'Đã hủy'
                ) : (
                  <span className="row">
                    {s.invoicePending ? (
                      <Button kind="secondary" onClick={() => invoice(s)}>
                        Ghi số HĐ
                      </Button>
                    ) : s.invoiceNo ? (
                      s.invoiceNo
                    ) : (
                      // W43 (Gemini H2): quên tick "Khách lấy hóa đơn" mà khách xin sau → vẫn ghi được số HĐ.
                      <>
                        Đã bán
                        <Button kind="ghost" onClick={() => invoice(s)}>
                          + Ghi số HĐ
                        </Button>
                      </>
                    )}
                    {s.invoiceNo && can('invoice.cancel') && (
                      <Button kind="ghost" onClick={() => clearInvoice(s)}>
                        Gỡ HĐ
                      </Button>
                    )}
                    {can('return.create') && (
                      <Button kind="ghost" onClick={() => setReturning(returning === s.id ? null : s.id)}>
                        Trả lại
                      </Button>
                    )}
                    {can('invoice.cancel') && (
                      <Button kind="ghost" onClick={() => cancel(s)}>
                        Hủy
                      </Button>
                    )}
                  </span>
                ),
            },
          ]}
        />
      )}
      {returning && r.data?.some((s) => s.id === returning) && <ReturnPanel key={returning} sale={r.data.find((s) => s.id === returning)!} onDone={r.reload} />}
    </>
  );
}

export function Pos() {
  const w = useWarehouses();
  const { can } = useSession();
  const [wh, setWh] = useState('');
  const [lines, setLines] = useState<Line[]>([]);
  const [cust, setCust] = useState<Customer | null>(null);
  const [pays, setPays] = useState<PayRow[]>([]);
  const [invoiceRequested, setInvoice] = useState(false);
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const whId = wh || w.main?.id || '';

  const add = (it: CatalogItem) => {
    setDone(null);
    // W12: mã ngừng bán: báo ngay khi quét, không thêm vào đơn.
    if (it.active === false) return setErr(`Mã ${it.productCode} đã ngừng bán.`);
    if (!it.retailPrice) setErr(`Mã ${it.productCode} chưa có giá bán: báo quản lý nhập giá.`);
    setLines((ls) => {
      const i = ls.findIndex((l) => l.item.id === it.id);
      if (i < 0) return [...ls, { item: it, qty: '1', discount: '' }];
      return ls.map((l, j) => (j === i ? { ...l, qty: String(Number(l.qty || '0') + 1) } : l));
    });
  };
  const scan = async (code: string) => {
    setErr(null);
    try {
      add(await api<CatalogItem>(`/catalog/items/lookup/${encodeURIComponent(code)}`));
    } catch (e) {
      setErr(e as Error);
    }
  };
  const patch = (i: number, p: Partial<Line>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...p } : l)));
  const total = sumMoney(lines.map(lineAmount));
  const paid = sumMoney(pays.map((p) => p.amount));
  const debt = BigInt(total) - BigInt(paid);

  const submit = async (approvalId?: string) => {
    setBusy(true);
    setErr(null);
    try {
      const r = await api<{ docNo: string; duplicate: boolean }>('/pos/sales', {
        body: {
          warehouseId: whId,
          customerId: cust?.id,
          lines: lines.map((l) => ({ productCode: l.item.productCode, qty: l.qty || '0', discount: l.discount || undefined })),
          payments: pays,
          invoiceRequested,
          approvalId,
        },
        idempotencyKey: key,
      });
      setDone(r.duplicate ? 'Đơn này đã ghi từ lần bấm trước, không ghi thêm lần nữa.' : `Đã bán, phiếu ${r.docNo}.`);
      setLines([]);
      setCust(null);
      setPays([]);
      setInvoice(false);
      setKey(crypto.randomUUID());
      setTick((t) => t + 1);
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Page title="Bán quầy">
      {done && <Notice tone="ok">{done}</Notice>}
      <ErrorBox error={err} />
      <AskApproval error={err} onApproved={(id) => void submit(id)} />
      <div className="card stack">
        {w.mine.length > 1 && (
          <Field label="Xuất từ kho">
            <select className="input" value={whId} onChange={(e) => setWh(e.target.value)}>
              {w.mine.map((x) => (
                <option key={x.id} value={x.id}>
                  {whLabel(x)}
                </option>
              ))}
            </select>
          </Field>
        )}
        <ScanInput label="Quét mã hàng" continuous onScan={scan} />
        <ItemSearch onPick={add} />
      </div>
      {lines.length > 0 && (
        <div className="card stack">
          <h2>Giỏ hàng</h2>
          {lines.map((l, i) => (
            <div key={l.item.id} className="cart-line">
              <div className="stack" style={{ gap: 2, flex: 2 }}>
                <strong>{l.item.productCode}</strong>
                <span className="small muted">
                  {l.item.name} · {fmtMoney(l.item.retailPrice)}
                </span>
              </div>
              <Input aria-label={`Số lượng ${l.item.productCode}`} inputMode="decimal" value={l.qty} onChange={(e) => patch(i, { qty: e.target.value.replace(/[^\d.]/g, '') })} style={{ width: 70 }} />
              <div style={{ width: 120 }}>
                <MoneyInput label={`Giảm ${l.item.productCode}`} value={l.discount} disabled={!can('pos.edit_discount')} title={can('pos.edit_discount') ? '' : 'Vai trò của bạn không được giảm giá'} onChange={(v) => patch(i, { discount: v })} />
              </div>
              <span className="num" style={{ width: 110 }}>
                {fmtMoney(lineAmount(l))}
              </span>
              <Button kind="ghost" aria-label={`Bỏ ${l.item.productCode}`} onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}>
                <X size={18} strokeWidth={2} aria-hidden />
              </Button>
            </div>
          ))}
          <p className="total">
            Tổng (tạm tính): <strong>{fmtMoney(total)}</strong>
          </p>
          <Field label="Khách (không bắt buộc, bắt buộc khi còn nợ)">
            <CustomerPicker value={cust} onChange={setCust} />
          </Field>
          <PaymentsInput value={pays} onChange={setPays} customerId={cust?.id} due={total} />
          {debt > 0n && <Notice tone="warn">Khách còn nợ {fmtMoney(debt.toString())}{cust ? '' : ': cần chọn khách.'}</Notice>}
          {debt < 0n && <Notice tone="warn">Thu thừa {fmtMoney((-debt).toString())}: trả lại tiền thừa cho khách, ghi đúng số đã giữ.</Notice>}
          <label className="row">
            <input type="checkbox" checked={invoiceRequested} onChange={(e) => setInvoice(e.target.checked)} /> Khách lấy hóa đơn
          </label>
          <Button busy={busy} disabled={!whId || (debt > 0n && !cust) || debt < 0n || missingRef(pays)} onClick={() => submit()}>
            Chốt phiếu bán
          </Button>
        </div>
      )}
      <TodaySales tick={tick} />
    </Page>
  );
}
