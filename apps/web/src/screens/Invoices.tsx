/**
 * W27 — Hóa đơn (anh dặn: bỏ "Đơn bán xe", làm mục Hóa đơn ghi nhận toàn bộ hóa đơn; ô tìm kiếm đủ mọi thông tin trên hóa đơn).
 * Bố cục theo màn Hóa đơn KiotViet / kiot-dvnn: cột lọc bên trái (thời gian, loại, trạng thái, hình thức trả, tài khoản nhận,
 * người bán), ô tìm chung + tìm nâng cao (mã hóa đơn, khách, hàng, số khung / biển số, mã giao dịch), dòng tổng, bảng hóa đơn.
 */
import { useEffect, useState } from 'react';
import { Button, ErrorBox, Input, Loading, Page, Select } from '../components/ui';
import type { BankAccount } from '../components/Payments';
import { api } from '../lib/api';
import { fmtDateTime, fmtMoney, fmtQty } from '../lib/format';
import { Link, navigate } from '../lib/router';
import { useApi } from '../lib/use-api';
import { periodRange } from './Dashboard';

interface Inv {
  kind: 'vehicle' | 'goods' | 'workshop';
  id: string;
  at: string;
  no: string;
  title: string;
  vehicle: string | null;
  total: string;
  paid: string;
  cash: string;
  bank: string;
  status: string;
  customerId: string | null;
  customerName: string | null;
  customerPhone: string | null;
  seller: string | null;
  bankRefs: string | null;
  accounts: string | null;
}
const KIND = { vehicle: ['Bán xe', 'kind-xe'], goods: ['Bán đồ', 'kind-do'], workshop: ['Sửa chữa', 'kind-sc'] } as const;
const STATUS: Record<string, string> = {
  ordered: 'Đã cọc',
  vin_matched: 'Đã ghép xe',
  delivered: 'Đã giao xe',
  posted: 'Hoàn thành',
  draft: 'Nháp',
  quoted: 'Đã báo giá',
  in_progress: 'Đang sửa',
  done: 'Sửa xong',
  closed: 'Đã thu tiền',
  cancelled: 'Đã hủy',
};
const PERIODS = [
  ['today', 'Hôm nay'],
  ['7d', '7 ngày'],
  ['month', 'Tháng này'],
  ['lastMonth', 'Tháng trước'],
  ['all', 'Toàn thời gian'],
] as const;

function GoodsDetail({ id }: { id: string }) {
  const r = useApi<{ lines: { productCode: string; name: string; qty: string; listPrice: string; discount: string; amount: string }[]; invoiceNo: string | null }>(`/pos/sales/${id}`);
  if (!r.data) return <ErrorBox error={r.error} />;
  return (
    <table className="mini">
      <thead>
        <tr>
          <th>Mã hàng</th>
          <th>Tên hàng</th>
          <th className="num">SL</th>
          <th className="num">Đơn giá</th>
          <th className="num">Giảm</th>
          <th className="num">Thành tiền</th>
        </tr>
      </thead>
      <tbody>
        {r.data.lines.map((l) => (
          <tr key={l.productCode}>
            <td>{l.productCode}</td>
            <td>{l.name}</td>
            <td className="num">{fmtQty(l.qty)}</td>
            <td className="num">{fmtMoney(l.listPrice)}</td>
            <td className="num">{l.discount !== '0' ? fmtMoney(l.discount) : ''}</td>
            <td className="num">{fmtMoney(l.amount)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function Invoices() {
  const [period, setPeriod] = useState<(typeof PERIODS)[number][0]>('month');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [kind, setKind] = useState('');
  const [status, setStatus] = useState('');
  const [method, setMethod] = useState('');
  const [acc, setAcc] = useState('');
  const [seller, setSeller] = useState('');
  const [text, setText] = useState('');
  const [adv, setAdv] = useState(false);
  const [f, setF] = useState({ no: '', customer: '', product: '', vehicle: '', bankRef: '' });
  const [applied, setApplied] = useState({ q: '', ...f });
  const [open, setOpen] = useState<string | null>(null);
  const range = from || to ? { from, to } : period === 'all' ? {} : periodRange(period);
  const query = { ...range, kind, status, method, bankAccountId: acc, sellerId: seller, ...applied };
  const clean = Object.fromEntries(Object.entries(query).filter(([, v]) => v)) as Record<string, string>;
  const r = useApi<{ rows: Inv[]; summary: { count: number; total: string; paid: string; due: string } }>('/reports/invoices', clean);
  const accounts = useApi<BankAccount[]>('/bank-accounts');
  const sellers = useApi<{ id: string; name: string }[]>('/reports/invoices/sellers');
  const search = () => setApplied({ q: text.trim(), ...f });
  // Gõ tới đâu lọc tới đó (như KiotViet), không cần bấm Enter.
  useEffect(() => {
    const t = setTimeout(() => setApplied({ q: text.trim(), ...f }), 350);
    return () => clearTimeout(t);
  }, [text, f]);
  const clear = () => {
    setText('');
    setF({ no: '', customer: '', product: '', vehicle: '', bankRef: '' });
    setApplied({ q: '', no: '', customer: '', product: '', vehicle: '', bankRef: '' });
    setKind('');
    setStatus('');
    setMethod('');
    setAcc('');
    setSeller('');
    setFrom('');
    setTo('');
  };
  const radio = (name: string, value: string, set: (v: string) => void, opts: [string, string][]) => (
    <div className="radio-list">
      {opts.map(([v, l]) => (
        <label key={v}>
          <input type="radio" name={name} checked={value === v} onChange={() => set(v)} /> {l}
        </label>
      ))}
    </div>
  );
  const openRow = (x: Inv) => {
    if (x.kind === 'vehicle') navigate(`/sales/vehicles/${x.id}`);
    else if (x.kind === 'workshop') navigate(`/workshop/${x.id}`);
    else setOpen(open === x.id ? null : x.id);
  };
  const enter = (e: React.KeyboardEvent) => e.key === 'Enter' && search();
  return (
    <Page
      title="Hóa đơn"
      actions={
        <Link to="/sales/vehicles/new" className="btn btn-primary">
          + Bán hàng
        </Link>
      }
    >
      <div className="inv-layout">
        <aside className="card inv-filter">
          <div>
            <h3>Thời gian</h3>
            <div className="chips">
              {PERIODS.map(([k, l]) => (
                <button key={k} type="button" className={`chip${!from && !to && period === k ? ' on' : ''}`} onClick={() => (setPeriod(k), setFrom(''), setTo(''))}>
                  {l}
                </button>
              ))}
            </div>
            <div className="row" style={{ marginTop: 6 }}>
              <Input type="date" aria-label="Từ ngày" value={from} onChange={(e) => setFrom(e.target.value)} />
              <Input type="date" aria-label="Đến ngày" value={to} onChange={(e) => setTo(e.target.value)} />
            </div>
          </div>
          <div>
            <h3>Loại hóa đơn</h3>
            {radio('kind', kind, setKind, [
              ['', 'Tất cả'],
              ['vehicle', 'Bán xe'],
              ['goods', 'Bán đồ (phụ tùng, phụ kiện)'],
              ['workshop', 'Sửa chữa, bảo hành'],
            ])}
          </div>
          <div>
            <h3>Trạng thái</h3>
            <Select aria-label="Trạng thái" value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">Tất cả</option>
              {Object.entries(STATUS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <h3>Hình thức trả</h3>
            {radio('method', method, setMethod, [
              ['', 'Tất cả'],
              ['cash', 'Có tiền mặt'],
              ['bank', 'Có chuyển khoản'],
              ['debt', 'Còn nợ / còn phải thu'],
            ])}
          </div>
          <div>
            <h3>Tài khoản nhận</h3>
            <Select aria-label="Tài khoản nhận" value={acc} onChange={(e) => setAcc(e.target.value)}>
              <option value="">Tất cả</option>
              {(accounts.data ?? []).map((a) => (
                <option key={a.id} value={a.id}>
                  {a.bankName} · {a.accountNo}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <h3>Người bán</h3>
            <Select aria-label="Người bán" value={seller} onChange={(e) => setSeller(e.target.value)}>
              <option value="">Tất cả</option>
              {(sellers.data ?? []).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          </div>
          <Button kind="ghost" onClick={clear}>
            Bỏ hết lọc
          </Button>
        </aside>

        <div>
          <div className="row">
            <Input
              aria-label="Tìm hóa đơn"
              placeholder="Tìm theo mã hóa đơn, tên / SĐT / CCCD khách, mã / tên hàng, số khung, số máy, biển số, mã giao dịch, số tiền…"
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={enter}
              style={{ flex: 1 }}
            />
            <Button onClick={search}>Tìm</Button>
            <Button kind="ghost" onClick={() => setAdv((a) => !a)}>
              {adv ? 'Ẩn tìm nâng cao' : 'Tìm nâng cao'}
            </Button>
          </div>
          {adv && (
            <div className="inv-adv">
              <Input aria-label="Mã hóa đơn" placeholder="Mã hóa đơn" value={f.no} onChange={(e) => setF({ ...f, no: e.target.value })} onKeyDown={enter} />
              <Input aria-label="Khách hàng" placeholder="Khách: tên, SĐT, CCCD" value={f.customer} onChange={(e) => setF({ ...f, customer: e.target.value })} onKeyDown={enter} />
              <Input aria-label="Hàng hóa" placeholder="Hàng: mã, tên, loại xe, màu" value={f.product} onChange={(e) => setF({ ...f, product: e.target.value })} onKeyDown={enter} />
              <Input aria-label="Số khung, biển số" placeholder="Số khung, số máy, biển số" value={f.vehicle} onChange={(e) => setF({ ...f, vehicle: e.target.value })} onKeyDown={enter} />
              <Input aria-label="Mã giao dịch" placeholder="Mã giao dịch chuyển khoản" value={f.bankRef} onChange={(e) => setF({ ...f, bankRef: e.target.value })} onKeyDown={enter} />
            </div>
          )}
          <ErrorBox error={r.error} onRetry={r.reload} />
          {r.data && (
            <div className="inv-sum">
              <span>
                Số hóa đơn: <b>{r.data.summary.count}</b>
              </span>
              <span>
                Tổng tiền: <b>{fmtMoney(r.data.summary.total)}</b>
              </span>
              <span>
                Đã thu: <b>{fmtMoney(r.data.summary.paid)}</b>
              </span>
              <span>
                Còn phải thu: <b className={r.data.summary.due !== '0' ? 'error' : ''}>{fmtMoney(r.data.summary.due)}</b>
              </span>
            </div>
          )}
          {r.loading && !r.data && <Loading />}
          {r.data && (
            <div className="inv-table">
              <table className="table">
                <thead>
                  <tr>
                    <th>Mã hóa đơn</th>
                    <th>Thời gian</th>
                    <th>Loại</th>
                    <th>Khách hàng</th>
                    <th>Nội dung</th>
                    <th className="num">Tổng tiền</th>
                    <th className="num">Đã thu</th>
                    <th className="num">Còn lại</th>
                    <th>Người bán</th>
                    <th>Trạng thái</th>
                  </tr>
                </thead>
                <tbody>
                  {r.data.rows.length === 0 && (
                    <tr>
                      <td colSpan={10} className="muted">
                        Không có hóa đơn nào khớp.
                      </td>
                    </tr>
                  )}
                  {r.data.rows.map((x) => {
                    const due = Number(x.total) - Number(x.paid);
                    return [
                      <tr key={x.id} className="clickable" onClick={() => openRow(x)}>
                        <td data-label="Mã hóa đơn">
                          <strong>{x.no}</strong>
                        </td>
                        <td data-label="Thời gian">{fmtDateTime(x.at)}</td>
                        <td data-label="Loại">
                          <span className={`badge ${KIND[x.kind][1]}`}>{KIND[x.kind][0]}</span>
                        </td>
                        <td data-label="Khách hàng">
                          {x.customerName ?? 'Khách lẻ'}
                          {x.customerPhone && <div className="small muted">{x.customerPhone}</div>}
                        </td>
                        <td data-label="Nội dung">
                          {x.title}
                          {x.vehicle && <div className="small muted mono">{x.vehicle}</div>}
                        </td>
                        <td data-label="Tổng tiền" className="num">
                          {fmtMoney(x.total)}
                        </td>
                        <td data-label="Đã thu" className="num">
                          {fmtMoney(x.paid)}
                          {(x.cash !== '0' || x.bank !== '0') && (
                            <div className="small muted">
                              {x.cash !== '0' ? `TM ${fmtMoney(x.cash)}` : ''}
                              {x.cash !== '0' && x.bank !== '0' ? ' · ' : ''}
                              {x.bank !== '0' ? `CK ${fmtMoney(x.bank)}` : ''}
                            </div>
                          )}
                        </td>
                        <td data-label="Còn lại" className="num">
                          {due > 0 && x.status !== 'cancelled' ? <span className="error">{fmtMoney(String(due))}</span> : ''}
                        </td>
                        <td data-label="Người bán">{x.seller ?? ''}</td>
                        <td data-label="Trạng thái">{STATUS[x.status] ?? x.status}</td>
                      </tr>,
                      open === x.id && (
                        <tr key={`${x.id}-d`} className="inv-detail">
                          <td colSpan={10}>
                            <GoodsDetail id={x.id} />
                            {x.bankRefs && (
                              <p className="small">
                                Mã giao dịch: {x.bankRefs}
                                {x.accounts ? ` · vào ${x.accounts}` : ''}
                              </p>
                            )}
                          </td>
                        </tr>
                      ),
                    ];
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </Page>
  );
}
