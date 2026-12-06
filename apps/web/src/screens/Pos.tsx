/**
 * Bán quầy (T09): quét hoặc tìm mã, sửa số lượng / giảm giá, chọn khách (không bắt buộc), thu tiền vào ca.
 * Giá lấy từ bảng giá hiện hành (máy chủ tính lại khi chốt, màn hình chỉ xem trước).
 */
import { useState } from 'react';
import { CustomerPicker, type Customer } from '../components/CustomerPicker';
import { MoneyInput, PaymentsInput, sumMoney, type PayRow } from '../components/Payments';
import { ScanInput } from '../components/ScanInput';
import { Button, DataTable, ErrorBox, Field, Input, Notice, Page } from '../components/ui';
import { api } from '../lib/api';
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
  createdAt: string;
  lines: { productCode: string; name: string; qty: string; amount: string }[];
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
  const cancel = async (s: RetailSale) => {
    const reason = window.prompt('Lý do hủy phiếu?');
    if (!reason?.trim()) return;
    setErr(null);
    try {
      await api(`/pos/sales/${s.id}/cancel`, { body: { reason }, idempotencyKey: crypto.randomUUID() });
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
                    ) : (
                      (s.invoiceNo ?? 'Đã bán')
                    )}
                    {can('docs.cancel') && (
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
    </>
  );
}

export function Pos() {
  const w = useWarehouses();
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

  const submit = async () => {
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
        },
        idempotencyKey: key,
      });
      setDone(`Đã bán, phiếu ${r.docNo}.`);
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
                <MoneyInput label={`Giảm ${l.item.productCode}`} value={l.discount} onChange={(v) => patch(i, { discount: v })} />
              </div>
              <span className="num" style={{ width: 110 }}>
                {fmtMoney(lineAmount(l))}
              </span>
              <Button kind="ghost" aria-label={`Bỏ ${l.item.productCode}`} onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}>
                ✕
              </Button>
            </div>
          ))}
          <p className="total">
            Tổng (tạm tính): <strong>{fmtMoney(total)}</strong>
          </p>
          <Field label="Khách (không bắt buộc, bắt buộc khi còn nợ)">
            <CustomerPicker value={cust} onChange={setCust} />
          </Field>
          <PaymentsInput value={pays} onChange={setPays} />
          {debt > 0n && <Notice tone="warn">Khách còn nợ {fmtMoney(debt.toString())}{cust ? '' : ': cần chọn khách.'}</Notice>}
          {debt < 0n && <Notice tone="warn">Thu thừa {fmtMoney((-debt).toString())}: trả lại tiền thừa cho khách, ghi đúng số đã giữ.</Notice>}
          <label className="row">
            <input type="checkbox" checked={invoiceRequested} onChange={(e) => setInvoice(e.target.checked)} /> Khách lấy hóa đơn
          </label>
          <Button busy={busy} disabled={!whId || (debt > 0n && !cust) || debt < 0n} onClick={submit}>
            Chốt phiếu bán
          </Button>
        </div>
      )}
      <TodaySales tick={tick} />
    </Page>
  );
}
