/**
 * Kế toán tiền: sổ quỹ / sổ ngân hàng theo ngày, khách còn nợ (T09), báo cuối ngày để so với KiotViet (chạy song song).
 */
import { vnDay } from '@vin/shared';
import { useState } from 'react';
import { Button, DataTable, ErrorBox, Field, Input, Loading, Page, Select } from '../components/ui';
import { fmtDate, fmtDateTime, fmtMoney, maskPhone } from '../lib/format';
import { useApi } from '../lib/use-api';

interface Book {
  opening: string;
  closing: string;
  lines: { at: string; docNo: string; docType: string; amount: string; memo: string | null; balance: string }[];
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
  partsStockValueEndOfDay: string;
}

const today = () => vnDay(new Date());
const firstOfMonth = () => today().slice(0, 8) + '01';

function CashBook() {
  const [account, setAccount] = useState<'cash' | 'bank'>('cash');
  const [from, setFrom] = useState(firstOfMonth);
  const [to, setTo] = useState(today);
  const r = useApi<Book>('/cash/book', { account, from, to });
  return (
    <div className="stack">
      <div className="row">
        <Select aria-label="Sổ" value={account} onChange={(e) => setAccount(e.target.value as 'cash' | 'bank')} style={{ width: 'auto' }}>
          <option value="cash">Sổ quỹ tiền mặt</option>
          <option value="bank">Sổ ngân hàng</option>
        </Select>
        <Input type="date" aria-label="Từ ngày" value={from} onChange={(e) => setFrom(e.target.value)} style={{ width: 'auto' }} />
        <Input type="date" aria-label="Đến ngày" value={to} onChange={(e) => setTo(e.target.value)} style={{ width: 'auto' }} />
      </div>
      <ErrorBox error={r.error} onRetry={r.reload} />
      {r.loading && !r.data && <Loading />}
      {r.data && (
        <>
          <p>
            Đầu kỳ <strong>{fmtMoney(r.data.opening)}</strong> · Cuối kỳ <strong>{fmtMoney(r.data.closing)}</strong>
          </p>
          <DataTable
            rows={r.data.lines}
            rowKey={(l) => `${l.docNo}-${l.at}-${l.amount}`}
            columns={[
              { key: 't', label: 'Lúc', render: (l) => fmtDateTime(l.at) },
              { key: 'd', label: 'Chứng từ', render: (l) => l.docNo },
              { key: 'm', label: 'Diễn giải', render: (l) => l.memo ?? '' },
              { key: 'i', label: 'Thu', align: 'right', render: (l) => (l.amount.startsWith('-') ? '' : fmtMoney(l.amount)) },
              { key: 'o', label: 'Chi', align: 'right', render: (l) => (l.amount.startsWith('-') ? fmtMoney(l.amount.slice(1)) : '') },
              { key: 'b', label: 'Tồn', align: 'right', render: (l) => fmtMoney(l.balance) },
            ]}
          />
        </>
      )}
    </div>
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
