/**
 * Kế toán tiền: sổ quỹ / sổ ngân hàng theo ngày, khách còn nợ (T09), báo cuối ngày để so với KiotViet (chạy song song).
 */
import { DOC_TYPES, vnDay } from '@vin/shared';
import { useState } from 'react';
import { Button, DataTable, ErrorBox, Field, Input, Loading, Notice, Page } from '../components/ui';
import { fmtDate, fmtDateTime, fmtMoney, maskPhone } from '../lib/format';
import { CheckList, ChipPick, FilterGroup, ListLayout, SearchBar, TimeFilter, matchText, timeDefault, timeRange, usePager } from '../components/ListKit';
import { Link, navigate } from '../lib/router';
import { useSession } from '../lib/session';
import { useApi } from '../lib/use-api';
import { Voucher } from './Cash';

interface Book {
  opening: string;
  closing: string;
  lines: { at: string; docNo: string; docType: string; amount: string; memo: string | null; partyName?: string | null; customerId?: string | null; customerCode?: string | null; customerPhone?: string | null; bankRef?: string | null; createdByName?: string | null; categoryName?: string | null; affectPnl?: boolean | null; status?: string; reversesId?: string | null; balance: string }[];
}
interface Debt {
  customerId: string;
  name: string;
  phone: string | null;
  balance: string;
  since: string;
  last: string;
}
interface Daily {
  day: string;
  documents: { docType: string; name: string; count: number }[];
  revenue: { retail: string; service: string; vehicle: string; vat: string };
  cogs: string;
  cashIn: string;
  cashOut: string;
  bankIn: string;
  bankOut: string;
  newCustomerDebt: string;
  /** W47: đơn vị trả góp nợ thêm (giao xe trả góp) trừ tiền đã về trong ngày. */
  newFinanceDebt?: string;
  partsStockValueEndOfDay: string;
}

const today = () => vnDay(new Date());

const firstOfMonth = () => today().slice(0, 8) + '01';

const ACCOUNTS = [
  ['cash', 'Tiền mặt'],
  ['bank', 'Ngân hàng'],
] as const;

/**
 * W31: Sổ quỹ như KiotViet: lọc trái Quỹ tiền, Thời gian, Loại thu chi, Loại chứng từ; dòng tổng (Quỹ đầu kỳ, Tổng thu, Tổng chi, Tồn quỹ);
 * nút "+ Phiếu thu", "+ Phiếu chi" góc trên; tìm theo số phiếu, diễn giải.
 */
function CashBook() {
  const { can } = useSession();
  const [account, setAccount] = useState<'cash' | 'bank'>('cash');
  const [time, setTime] = useState(timeDefault('month'));
  const [dir, setDir] = useState<'' | 'in' | 'out'>('');
  const [types, setTypes] = useState<string[]>([]);
  const [text, setText] = useState('');
  const [open, setOpen] = useState<'' | 'thu' | 'chi'>('');
  const [pnl, setPnl] = useState<'' | 'yes' | 'no'>('');
  const [cats, setCats] = useState<string[]>([]);
  const range = timeRange(time);
  const r = useApi<Book>('/cash/book', { account, from: range.from ?? '2000-01-01', to: range.to ?? today() });
  const lines = r.data?.lines ?? [];
  const catOpts = [...new Set(lines.map((l) => l.categoryName ?? '-'))].map((c) => [c, c === '-' ? 'Phiếu tự động (bán, xưởng…)' : c] as const);
  const typeOpts = [...new Set(lines.map((l) => l.docType))].map((t) => [t, `${t} · ${(DOC_TYPES as Record<string, string>)[t] ?? t}`] as const);
  const rows = lines.filter(
    (l) => (!dir || (dir === 'out') === l.amount.startsWith('-')) && (!types.length || types.includes(l.docType)) && (!cats.length || cats.includes(l.categoryName ?? '-')) && (!pnl || (pnl === 'yes') === !!l.affectPnl) && matchText(text, [l.categoryName, l.docNo, l.memo, l.partyName, l.customerCode, l.customerPhone, l.bankRef, l.createdByName, l.amount.replace('-', ''), l.docType, (DOC_TYPES as Record<string, string>)[l.docType]]),
  );
  const sumIn = rows.reduce((a, l) => (l.amount.startsWith('-') ? a : a + BigInt(l.amount)), 0n);
  const sumOut = rows.reduce((a, l) => (l.amount.startsWith('-') ? a + BigInt(l.amount.slice(1)) : a), 0n);
  const shown = [...rows].reverse();
  const { view, pager } = usePager(shown, 'phiếu', JSON.stringify([account, time, dir, types, text, cats, pnl]));
  return (
    <ListLayout
      filters={
        <>
          <FilterGroup title="Quỹ tiền">
            <ChipPick options={ACCOUNTS} value={account} onChange={setAccount} />
          </FilterGroup>
          <FilterGroup title="Thời gian">
            <TimeFilter value={time} onChange={setTime} />
          </FilterGroup>
          <FilterGroup title="Thu / chi">
            <ChipPick
              options={
                [
                  ['', 'Tất cả'],
                  ['in', 'Thu'],
                  ['out', 'Chi'],
                ] as const
              }
              value={dir}
              onChange={setDir}
            />
          </FilterGroup>
          <FilterGroup title="Loại thu chi">
            {catOpts.length ? <CheckList options={catOpts} value={cats} onChange={setCats} /> : <span className="small muted">Chưa có</span>}
          </FilterGroup>
          <FilterGroup title="Hạch toán KQKD">
            <ChipPick
              options={
                [
                  ['', 'Tất cả'],
                  ['yes', 'Có'],
                  ['no', 'Không'],
                ] as const
              }
              value={pnl}
              onChange={setPnl}
            />
          </FilterGroup>
          <FilterGroup title="Loại chứng từ">{typeOpts.length ? <CheckList options={typeOpts} value={types} onChange={setTypes} /> : <span className="small muted">Chưa có</span>}</FilterGroup>
          <Button kind="ghost" onClick={() => (setDir(''), setTypes([]), setCats([]), setPnl(''), setText(''), setTime(timeDefault('month')))}>
            Bỏ hết lọc
          </Button>
        </>
      }
      search={<SearchBar label="Tìm phiếu" placeholder="Mã phiếu, người nộp / nhận, SĐT, mã giao dịch, số tiền, người lập, diễn giải…" value={text} onChange={setText} />}
      actions={
        can('cashbook.create') && (
          <>
            <Button onClick={() => setOpen('thu')}>+ Phiếu thu</Button>
            <Button kind="secondary" onClick={() => setOpen('chi')}>+ Phiếu chi</Button>
          </>
        )
      }
    >
      <ErrorBox error={r.error} onRetry={r.reload} />
      {open && <Voucher key={open} dir={open} onClose={() => setOpen('')} onDone={r.reload} />}
      {r.loading && !r.data && <Loading />}
      {r.data && (
        <>
          <div className="inv-sum">
            <span>
              Quỹ đầu kỳ <b>{fmtMoney(r.data.opening)}</b>
            </span>
            <span>
              Tổng thu <b className="ok">{fmtMoney(sumIn.toString())}</b>
            </span>
            <span>
              Tổng chi <b className="error">{sumOut > 0n ? '-' : ''}{fmtMoney(sumOut.toString())}</b>
            </span>
            <span>
              Tồn quỹ <b>{fmtMoney(r.data.closing)}</b>
            </span>
          </div>
          <div className="inv-table card">
            <table className="table">
              <thead>
                <tr>
                  <th>Mã phiếu</th>
                  <th>Thời gian</th>
                  <th>Loại thu chi</th>
                  <th>Người nộp / nhận</th>
                  <th>Diễn giải</th>
                  <th>Người lập</th>
                  <th className="num">Thu</th>
                  <th className="num">Chi</th>
                  <th className="num">Tồn</th>
                </tr>
              </thead>
              <tbody>
                <tr className="inv-total">
                  <td>{rows.length} phiếu</td>
                  <td colSpan={5} />
                  <td className="num">{fmtMoney(sumIn.toString())}</td>
                  <td className="num">{fmtMoney(sumOut.toString())}</td>
                  <td />
                </tr>
                {view.length === 0 && (
                  <tr>
                    <td colSpan={9} className="muted">
                      Không có phiếu nào khớp điều kiện tìm.
                    </td>
                  </tr>
                )}
                {view.map((l, i) => (
                  <tr key={`${l.docNo}-${l.at}-${l.amount}-${i}`}>
                    <td className="mono">
                      <strong>{l.docNo}</strong>
                    </td>
                    <td>{fmtDateTime(l.at)}</td>
                    <td>
                      {l.categoryName ?? (DOC_TYPES as Record<string, string>)[l.docType] ?? l.docType}
                      {l.categoryName && <span className="small muted"> · {l.affectPnl ? 'hạch toán KQKD' : 'không hạch toán'}</span>}
                      {(l.status === 'cancelled' || l.reversesId) && <span className="small error"> · {l.reversesId ? 'phiếu hủy' : 'đã hủy'}</span>}
                    </td>
                    <td>
                      {l.customerId ? (
                        <Link to={`/customers/${l.customerId}`} title="Xem khách hàng">
                          {l.partyName ?? ''}
                          {l.customerCode ? <span className="small muted"> {l.customerCode}</span> : null}
                        </Link>
                      ) : (
                        (l.partyName ?? '')
                      )}
                    </td>
                    <td>
                      {l.memo ?? ''}
                      {l.bankRef ? <span className="small muted"> · GD {l.bankRef}</span> : null}
                    </td>
                    <td className="small">{l.createdByName ?? ''}</td>
                    <td className="num">{l.amount.startsWith('-') ? '' : fmtMoney(l.amount)}</td>
                    <td className="num">{l.amount.startsWith('-') ? fmtMoney(l.amount.slice(1)) : ''}</td>
                    <td className="num">{fmtMoney(l.balance)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {pager}
          </div>
        </>
      )}
    </ListLayout>
  );
}

/** W31: màn tạo phiếu thu / phiếu chi (nút ở Sổ quỹ). Ghi vào ca thu ngân đang mở. */
export function MoneyVoucher({ dir }: { dir: 'thu' | 'chi' }) {
  const mine = useApi<{ id: string } | null>('/cash/shifts/mine');
  return (
    <Page title={dir === 'thu' ? 'Phiếu thu' : 'Phiếu chi'}>
      <div className="row">
        <Link to="/money" className="m-dup">← Sổ quỹ</Link>
      </div>
      {mine.data === null && (
        <Notice tone="warn">
          Chưa mở ca thu ngân. <Link to="/cash">Mở ca ở Thu ngân, ca</Link> rồi ghi phiếu.
        </Notice>
      )}
      <Voucher dir={dir} onDone={() => navigate('/money')} />
    </Page>
  );
}

function Debts() {
  const r = useApi<Debt[]>('/cash/customer-debts');
  const total = r.data?.reduce((s, d) => s + BigInt(d.balance), 0n) ?? 0n;
  return (
    <div className="stack">
      <ErrorBox error={r.error} onRetry={r.reload} />
      {r.loading && !r.data && <Loading />}
      {r.data && (
        <>
          <p>
            {r.data.length} khách, tổng nợ <strong>{fmtMoney(total.toString())}</strong>. Thu nợ ở màn Thu ngân (phiếu thu nợ).
          </p>
          <DataTable
            rows={r.data}
            rowKey={(d) => d.customerId}
            columns={[
              { key: 'n', label: 'Khách', render: (d) => d.name },
              { key: 'p', label: 'SĐT', render: (d) => maskPhone(d.phone) },
              { key: 'b', label: 'Còn nợ', align: 'right', render: (d) => fmtMoney(d.balance) },
              { key: 's', label: 'Nợ từ', render: (d) => fmtDate(d.since) },
              { key: 'l', label: 'Lần cuối', render: (d) => fmtDate(d.last) },
            ]}
          />
        </>
      )}
    </div>
  );
}

export function Money() {
  const [tab, setTab] = useState<'book' | 'debts'>('book');
  return (
    <Page title="Sổ quỹ, công nợ khách">
      <div className="row">
        <Button kind={tab === 'book' ? 'primary' : 'secondary'} onClick={() => setTab('book')}>
          Sổ quỹ, ngân hàng
        </Button>
        <Button kind={tab === 'debts' ? 'primary' : 'secondary'} onClick={() => setTab('debts')}>
          Khách còn nợ
        </Button>
      </div>
      {tab === 'book' ? <CashBook /> : <Debts />}
    </Page>
  );
}

export function DailyReport() {
  const [day, setDay] = useState(today);
  const r = useApi<Daily>('/reports/daily', { day });
  const d = r.data;
  const row = (label: string, v: string) => (
    <>
      <span>{label}</span>
      <strong className="num">{fmtMoney(v)}</strong>
    </>
  );
  return (
    <Page title="Báo cuối ngày">
      <p className="muted">So từng số với KiotViet cùng ngày khi chạy song song. Lệch ở đâu ghi lại để kiểm.</p>
      <Field label="Ngày">
        <Input type="date" value={day} onChange={(e) => setDay(e.target.value)} style={{ width: 'auto' }} />
      </Field>
      <ErrorBox error={r.error} onRetry={r.reload} />
      {r.loading && !d && <Loading />}
      {d && (
        <>
          <div className="card kv">
            {row('Doanh thu bán quầy', d.revenue.retail)}
            {row('Doanh thu xưởng', d.revenue.service)}
            {row('Doanh thu bán xe', d.revenue.vehicle)}
            {row('Thuế GTGT đầu ra', d.revenue.vat)}
            {row('Giá vốn', d.cogs)}
            {row('Tiền mặt thu', d.cashIn)}
            {row('Tiền mặt chi', d.cashOut)}
            {row('Ngân hàng thu', d.bankIn)}
            {row('Ngân hàng chi', d.bankOut)}
            {row('Khách nợ thêm', d.newCustomerDebt)}
            {d.newFinanceDebt && d.newFinanceDebt !== '0' && row('Đơn vị trả góp nợ thêm', d.newFinanceDebt)}
            {row('Giá trị tồn phụ tùng cuối ngày', d.partsStockValueEndOfDay)}
          </div>
          <DataTable
            rows={d.documents}
            rowKey={(x) => x.docType}
            columns={[
              { key: 't', label: 'Loại chứng từ', render: (x) => `${x.docType} · ${x.name}` },
              { key: 'n', label: 'Số phiếu', align: 'right', render: (x) => String(x.count) },
            ]}
          />
        </>
      )}
    </Page>
  );
}
