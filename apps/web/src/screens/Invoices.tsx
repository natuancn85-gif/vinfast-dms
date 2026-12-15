/**
 * W29: bố cục, ô lọc, cột theo đúng màn Hóa đơn KiotViet anh gửi (Chi nhánh, Thời gian, Trạng thái, Trạng thái trả hàng,
 * Phương thức thanh toán, Người tạo, Người bán, Kênh bán; cột Mã hóa đơn, Thời gian, Mã trả hàng, Mã KH, Khách hàng,
 * Tổng tiền hàng, Giảm giá, Khách đã trả; dòng tổng ở trên; chọn cột; hiển thị 15 dòng).
 * W27 — Hóa đơn (anh dặn: bỏ "Đơn bán xe", làm mục Hóa đơn ghi nhận toàn bộ hóa đơn; ô tìm kiếm đủ mọi thông tin trên hóa đơn).
 * Bố cục theo màn Hóa đơn KiotViet / kiot-dvnn: cột lọc bên trái (thời gian, loại, trạng thái, hình thức trả, tài khoản nhận,
 * người bán), ô tìm chung + tìm nâng cao (mã hóa đơn, khách, hàng, số khung / biển số, mã giao dịch), dòng tổng, bảng hóa đơn.
 */
import { Printer, Search, SlidersHorizontal } from 'lucide-react';
import { useEffect, useState } from 'react';
import { FilterPane } from '../components/ListKit';
import { Decimal, hasPermission } from '@vin/shared';
import { Button, ErrorBox, Input, Loading, Page, Select } from '../components/ui';
import { useSession } from '../lib/session';
import type { BankAccount } from '../components/Payments';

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
  /** W47: phần đơn vị trả góp trả, không tính là khách nợ. */
  financed?: string;
  cash: string;
  bank: string;
  status: string;
  customerId: string | null;
  customerName: string | null;
  customerPhone: string | null;
  seller: string | null;
  bankRefs: string | null;
  accounts: string | null;
  /** W29 */
  gross: string;
  discount: string;
  customerCode: string | null;
  creator: string | null;
  branchName: string | null;
  returnNos: string | null;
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
  ['7d', '7 ngày qua'],
  ['month', 'Tháng này'],
  ['lastMonth', 'Tháng trước'],
  ['all', 'Toàn thời gian'],
] as const;
const COLS = [
  ['no', 'Mã hóa đơn'],
  ['at', 'Thời gian'],
  ['ret', 'Mã trả hàng'],
  ['ccode', 'Mã KH'],
  ['cust', 'Khách hàng'],
  ['phone', 'Điện thoại'],
  ['kind', 'Loại (kênh bán)'],
  ['title', 'Nội dung, số khung'],
  ['branch', 'Chi nhánh'],
  ['gross', 'Tổng tiền hàng'],
  ['disc', 'Giảm giá'],
  ['total', 'Khách cần trả'],
  ['paid', 'Khách đã trả'],
  ['due', 'Còn nợ'],
  ['seller', 'Người bán'],
  ['creator', 'Người tạo'],
  ['status', 'Trạng thái'],
] as const;
type Col = (typeof COLS)[number][0];
const DEFAULT_COLS: Col[] = ['no', 'at', 'ret', 'ccode', 'cust', 'gross', 'disc', 'paid'];
const COLS_KEY = 'w29-cot-hoa-don';
const NUM = new Set<Col>(['gross', 'disc', 'total', 'paid', 'due']);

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

const toggle = <T,>(list: T[], v: T, on: boolean) => (on ? [...new Set([...list, v])] : list.filter((x) => x !== v));

function Checks<T extends string>({ value, onChange, opts }: { value: T[]; onChange: (v: T[]) => void; opts: readonly (readonly [T, string])[] }) {
  return (
    <div className="radio-list">
      {opts.map(([v, l]) => (
        <label key={v}>
          <input type="checkbox" checked={value.includes(v)} onChange={(e) => onChange(toggle(value, v, e.target.checked))} /> {l}
        </label>
      ))}
    </div>
  );
}

export function Invoices() {
  const { branch, branches, can } = useSession();
  const myBranches = branches.filter((b) => hasPermission(b.permissions, 'invoice.view'));
  const [brs, setBrs] = useState<string[]>([]);
  const [timeMode, setTimeMode] = useState<'preset' | 'custom'>('preset');
  const [period, setPeriod] = useState<(typeof PERIODS)[number][0]>('month');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [groups, setGroups] = useState<string[]>(['done', 'open']);
  const [returned, setReturned] = useState<string[]>(['no', 'yes']);
  const [methods, setMethods] = useState<string[]>([]);
  const [kinds, setKinds] = useState<string[]>([]);
  const [acc, setAcc] = useState('');
  const [seller, setSeller] = useState('');
  const [creator, setCreator] = useState('');
  const [text, setText] = useState('');
  const [adv, setAdv] = useState(false);
  const [f, setF] = useState({ no: '', customer: '', product: '', vehicle: '', bankRef: '' });
  const [applied, setApplied] = useState({ q: '', ...f });
  const [open, setOpen] = useState<string | null>(null);
  const [pickCols, setPickCols] = useState(false);
  const [cols, setCols] = useState<Col[]>(() => {
    try {
      const v = JSON.parse(localStorage.getItem(COLS_KEY) ?? 'null') as Col[] | null;
      return Array.isArray(v) && v.length ? v : DEFAULT_COLS;
    } catch {
      return DEFAULT_COLS;
    }
  });
  const [size, setSize] = useState(15);
  const [page, setPage] = useState(0);
  useEffect(() => localStorage.setItem(COLS_KEY, JSON.stringify(cols)), [cols]);
  const show = (c: Col) => cols.includes(c);
  const branchIds = brs.length ? brs : branch ? [branch.branchId] : [];
  const range = timeMode === 'custom' ? { from, to } : period === 'all' ? {} : periodRange(period);
  const query = {
    ...range,
    branches: branchIds.join(','),
    groups: groups.length === 3 ? '' : groups.join(','),
    returned: returned.length === 1 ? returned[0] : '',
    methods: methods.join(','),
    kinds: kinds.join(','),
    bankAccountId: acc,
    sellerId: seller,
    creatorId: creator,
    limit: '500',
    ...applied,
  };
  const clean = Object.fromEntries(Object.entries(query).filter(([, v]) => v)) as Record<string, string>;
  const r = useApi<{ rows: Inv[]; summary: { count: number; total: string; paid: string; due: string; gross: string; discount: string }; truncated?: boolean }>('/reports/invoices', clean);
  const accounts = useApi<BankAccount[]>('/bank-accounts');
  const sellers = useApi<{ id: string; name: string }[]>('/reports/invoices/sellers');
  const search = () => setApplied({ q: text.trim(), ...f });
  // Gõ tới đâu lọc tới đó (như KiotViet), không cần bấm Enter.
  useEffect(() => {
    const t = setTimeout(() => setApplied({ q: text.trim(), ...f }), 350);
    return () => clearTimeout(t);
  }, [text, f]);
  useEffect(() => setPage(0), [JSON.stringify(clean), size]);
  const clear = () => {
    setText('');
    setF({ no: '', customer: '', product: '', vehicle: '', bankRef: '' });
    setApplied({ q: '', no: '', customer: '', product: '', vehicle: '', bankRef: '' });
    setBrs([]);
    setTimeMode('preset');
    setPeriod('month');
    setGroups(['done', 'open']);
    setReturned(['no', 'yes']);
    setMethods([]);
    setKinds([]);
    setAcc('');
    setSeller('');
    setCreator('');
    setFrom('');
    setTo('');
  };
  const openRow = (x: Inv) => {
    if (x.kind === 'vehicle') navigate(`/sales/vehicles/${x.id}`);
    else if (x.kind === 'workshop') navigate(`/workshop/${x.id}`);
    else setOpen(open === x.id ? null : x.id);
  };
  const enter = (e: React.KeyboardEvent) => e.key === 'Enter' && search();
  const rows = r.data?.rows ?? [];
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const view = rows.slice(page * size, page * size + size);
  const visible = COLS.filter(([c]) => show(c));
  const s = r.data?.summary;
  const sumCell = (c: Col) => (!s ? '' : c === 'gross' ? fmtMoney(s.gross) : c === 'disc' ? fmtMoney(s.discount) : c === 'total' ? fmtMoney(s.total) : c === 'paid' ? fmtMoney(s.paid) : c === 'due' ? fmtMoney(s.due) : '');
  // eslint-disable-next-line complexity -- nợ kỹ thuật W51 (docs/no-ky-thuat.md)
  const cell = (x: Inv, c: Col) => {
    const due = new Decimal(x.total).minus(x.paid).minus(x.financed ?? 0);
    switch (c) {
      case 'no':
        return <strong>{x.no}</strong>;
      case 'at':
        return fmtDateTime(x.at);
      case 'ret':
        return x.returnNos ?? '';
      case 'ccode':
        return x.customerCode ?? '';
      case 'cust':
        return x.customerName ?? 'Khách lẻ';
      case 'phone':
        return x.customerPhone ?? '';
      case 'kind':
        return <span className={`badge ${KIND[x.kind][1]}`}>{KIND[x.kind][0]}</span>;
      case 'title':
        return (
          <>
            {x.title}
            {x.vehicle && <div className="small muted mono">{x.vehicle}</div>}
          </>
        );
      case 'branch':
        return x.branchName ?? '';
      case 'gross':
        return fmtMoney(x.gross);
      case 'disc':
        return x.discount !== '0' ? fmtMoney(x.discount) : '0';
      case 'total':
        return fmtMoney(x.total);
      case 'paid':
        return (
          <>
            <span className={due.gt(0) && x.status !== 'cancelled' ? 'error' : ''}>{fmtMoney(x.paid)}</span>
            {(x.cash !== '0' || x.bank !== '0') && (
              <div className="small muted">
                {x.cash !== '0' ? `TM ${fmtMoney(x.cash)}` : ''}
                {x.cash !== '0' && x.bank !== '0' ? ' · ' : ''}
                {x.bank !== '0' ? `CK ${fmtMoney(x.bank)}` : ''}
              </div>
            )}
          </>
        );
      case 'due':
        return due.gt(0) && x.status !== 'cancelled' ? <span className="error">{fmtMoney(due.toFixed(0))}</span> : '';
      case 'seller':
        return x.seller ?? '';
      case 'creator':
        return x.creator ?? '';
      case 'status':
        return STATUS[x.status] ?? x.status;
    }
  };
  return (
    <Page title="Hóa đơn">
      <div className="inv-layout">
        <FilterPane>
          {myBranches.length > 1 && (
            <div>
              <h3>Chi nhánh</h3>
              <Checks value={branchIds} onChange={(v) => setBrs(v.length ? v : branch ? [branch.branchId] : [])} opts={myBranches.map((b) => [b.branchId, b.name] as const)} />
            </div>
          )}
          <div>
            <h3>Thời gian</h3>
            <label className="inv-time">
              <input type="radio" name="tg" checked={timeMode === 'preset'} onChange={() => setTimeMode('preset')} />
              <Select aria-label="Khoảng thời gian" value={period} onChange={(e) => (setPeriod(e.target.value as typeof period), setTimeMode('preset'))}>
                {PERIODS.map(([k, l]) => (
                  <option key={k} value={k}>
                    {l}
                  </option>
                ))}
              </Select>
            </label>
            <label className="inv-time">
              <input type="radio" name="tg" checked={timeMode === 'custom'} onChange={() => setTimeMode('custom')} />
              <span>Tùy chỉnh</span>
            </label>
            {timeMode === 'custom' && (
              <div className="row" style={{ marginTop: 6 }}>
                <Input type="date" aria-label="Từ ngày" value={from} onChange={(e) => setFrom(e.target.value)} />
                <Input type="date" aria-label="Đến ngày" value={to} onChange={(e) => setTo(e.target.value)} />
              </div>
            )}
          </div>
          <div>
            <h3>Trạng thái</h3>
            <Checks
              value={groups}
              onChange={setGroups}
              opts={[
                ['done', 'Hoàn thành'],
                ['open', 'Đang xử lý (cọc, chờ xe, đang sửa)'],
                ['cancelled', 'Đã hủy'],
              ]}
            />
          </div>
          <div>
            <h3>Trạng thái trả hàng</h3>
            <Checks
              value={returned}
              onChange={setReturned}
              opts={[
                ['no', 'Không trả hàng'],
                ['yes', 'Có trả hàng'],
              ]}
            />
          </div>
          <div>
            <h3>Phương thức thanh toán</h3>
            <Checks
              value={methods}
              onChange={setMethods}
              opts={[
                ['cash', 'Tiền mặt'],
                ['bank', 'Chuyển khoản'],
                ['debt', 'Còn nợ'],
              ]}
            />
            <Select aria-label="Tài khoản nhận" value={acc} onChange={(e) => setAcc(e.target.value)} style={{ marginTop: 6 }}>
              <option value="">Mọi tài khoản nhận</option>
              {(accounts.data ?? []).map((a) => (
                <option key={a.id} value={a.id}>
                  {a.bankName} · {a.accountNo}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <h3>Người tạo</h3>
            <Select aria-label="Người tạo" value={creator} onChange={(e) => setCreator(e.target.value)}>
              <option value="">Chọn người tạo</option>
              {(sellers.data ?? []).map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <h3>Người bán</h3>
            <Select aria-label="Người bán" value={seller} onChange={(e) => setSeller(e.target.value)}>
              <option value="">Chọn người bán</option>
              {(sellers.data ?? []).map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <h3>Kênh bán</h3>
            <Checks
              value={kinds}
              onChange={setKinds}
              opts={[
                ['vehicle', 'Bán xe'],
                ['goods', 'Bán đồ (phụ tùng, phụ kiện)'],
                ['workshop', 'Sửa chữa, bảo hành'],
              ]}
            />
          </div>
          <Button kind="ghost" onClick={clear}>
            Bỏ hết lọc
          </Button>
        </FilterPane>

        <div>
          <div className="row" style={{ position: 'relative' }}>
            <div className="inv-search">
              <Search size={18} strokeWidth={1.75} aria-hidden />
              <input
                aria-label="Tìm hóa đơn"
                placeholder="Theo mã hóa đơn, mã KH, tên / SĐT / CCCD khách, hàng, số khung, biển số, mã giao dịch, số tiền…"
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={enter}
              />
              <button type="button" aria-label="Tìm theo điều kiện" title="Tìm theo điều kiện" className={adv ? 'on' : ''} onClick={() => setAdv((a) => !a)}>
                <SlidersHorizontal size={18} strokeWidth={1.75} aria-hidden />
              </button>
            </div>
            <Link to="/sales/vehicles/new" className="btn btn-primary">
              + Hóa đơn
            </Link>
            {can('invoice.update_extra') && (
              <Link to="/invoices/einvoice" className="btn btn-ghost">
                Hóa đơn điện tử
              </Link>
            )}
            <Button kind="ghost" onClick={() => setPickCols((x) => !x)}>
              Chọn cột
            </Button>
            {pickCols && (
              <div className="col-picker card">
                {COLS.map(([c, l]) => (
                  <label key={c}>
                    <input type="checkbox" checked={show(c)} onChange={(e) => setCols((cs) => (e.target.checked ? COLS.map(([k]) => k).filter((k) => k === c || cs.includes(k)) : cs.filter((x) => x !== c)))} /> {l}
                  </label>
                ))}
              </div>
            )}
          </div>
          {adv && (
            <div className="inv-adv card">
              <Input aria-label="Mã hóa đơn" placeholder="Mã hóa đơn, mã trả hàng" value={f.no} onChange={(e) => setF({ ...f, no: e.target.value })} onKeyDown={enter} />
              <Input aria-label="Khách hàng" placeholder="Khách: mã KH, tên, SĐT, CCCD" value={f.customer} onChange={(e) => setF({ ...f, customer: e.target.value })} onKeyDown={enter} />
              <Input aria-label="Hàng hóa" placeholder="Hàng: mã, tên, loại xe, màu" value={f.product} onChange={(e) => setF({ ...f, product: e.target.value })} onKeyDown={enter} />
              <Input aria-label="Số khung, biển số" placeholder="Số khung, số máy, biển số" value={f.vehicle} onChange={(e) => setF({ ...f, vehicle: e.target.value })} onKeyDown={enter} />
              <Input aria-label="Mã giao dịch" placeholder="Mã giao dịch chuyển khoản" value={f.bankRef} onChange={(e) => setF({ ...f, bankRef: e.target.value })} onKeyDown={enter} />
            </div>
          )}
          <ErrorBox error={r.error} onRetry={r.reload} />
          {r.data?.truncated && <p className="small muted">Danh sách chỉ hiện {rows.length} hóa đơn mới nhất; dòng tổng đã tính đủ mọi hóa đơn khớp bộ lọc. Thu hẹp thời gian để xem hết từng dòng.</p>}
          {r.loading && !r.data && <Loading />}
          {r.data && (
            <div className="inv-table card">
              <table className="table">
                <thead>
                  <tr>
                    {visible.map(([c, l]) => (
                      <th key={c} className={NUM.has(c) ? 'num' : ''}>
                        {l}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  <tr className="inv-total">
                    {visible.map(([c], i) => (
                      <td key={c} className={NUM.has(c) ? 'num' : ''}>
                        {i === 0 ? `${s?.count ?? 0} hóa đơn` : sumCell(c)}
                      </td>
                    ))}
                  </tr>
                  {view.length === 0 && (
                    <tr>
                      <td colSpan={visible.length} className="muted">
                        Không có hóa đơn nào khớp.
                      </td>
                    </tr>
                  )}
                  {view.map((x) => [
                    <tr key={x.id} className={`clickable${x.status === 'cancelled' ? ' muted' : ''}`} onClick={() => openRow(x)}>
                      {visible.map(([c, l]) => (
                        <td key={c} data-label={l} className={NUM.has(c) ? 'num' : ''}>
                          {cell(x, c)}
                        </td>
                      ))}
                    </tr>,
                    open === x.id && (
                      <tr key={`${x.id}-d`} className="inv-detail">
                        <td colSpan={visible.length}>
                          <GoodsDetail id={x.id} />
                          <p className="small">
                            {x.seller ? `Người bán: ${x.seller}. ` : ''}
                            {x.returnNos ? `Trả hàng: ${x.returnNos}. ` : ''}
                            {x.bankRefs ? `Mã giao dịch: ${x.bankRefs}${x.accounts ? ` · vào ${x.accounts}` : ''}.` : ''}
                          </p>
                          <Button kind="secondary" onClick={() => navigate(`/print/goods/${x.id}`)}>
                            <Printer size={16} aria-hidden /> In hóa đơn
                          </Button>
                        </td>
                      </tr>
                    ),
                  ])}
                </tbody>
              </table>
              <div className="inv-pager">
                <span>Hiển thị</span>
                <Select aria-label="Số dòng" value={String(size)} onChange={(e) => setSize(Number(e.target.value))} style={{ width: 'auto' }}>
                  {[15, 20, 50, 100].map((n) => (
                    <option key={n} value={n}>
                      {n} dòng
                    </option>
                  ))}
                </Select>
                <span style={{ flex: 1 }} />
                <Button kind="ghost" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
                  ‹
                </Button>
                <span>
                  Trang {page + 1} / {pages}
                </span>
                <Button kind="ghost" disabled={page + 1 >= pages} onClick={() => setPage((p) => p + 1)}>
                  ›
                </Button>
              </div>
            </div>
          )}
        </div>
      </div>
    </Page>
  );
}
