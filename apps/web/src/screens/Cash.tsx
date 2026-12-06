/** Thu ngân (T09): mở ca, phiếu thu nợ / chi phí / nộp ngân hàng, kết ca (nhập tiền đếm). Quản lý xem ca cả ngày. */
import { useState } from 'react';
import { CustomerPicker, type Customer } from '../components/CustomerPicker';
import { MoneyInput } from '../components/Payments';
import { Button, DataTable, ErrorBox, Field, Input, Loading, Notice, Page, Select } from '../components/ui';
import { api } from '../lib/api';
import { fmtDateTime, fmtMoney } from '../lib/format';
import { useSession } from '../lib/session';
import { useApi } from '../lib/use-api';

interface Shift {
  id: string;
  userId: string;
  status: 'open' | 'closed' | 'pending_approval' | string;
  openingCash: string;
  openedAt: string;
  closedAt: string | null;
  expectedCash: string | null;
  countedCash: string | null;
  diff: string | null;
  note: string | null;
}
interface DayShift extends Shift {
  cashier: string;
  cash: string;
  bank: string;
}

function Voucher({ onDone }: { onDone: () => void }) {
  const [kind, setKind] = useState<'debt' | 'expense' | 'deposit_bank'>('debt');
  const [method, setMethod] = useState<'cash' | 'bank'>('cash');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [cust, setCust] = useState<Customer | null>(null);
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const go = async () => {
    setBusy(true);
    setErr(null);
    setOk(null);
    try {
      const r = await api<{ docNo?: string }>('/cash/vouchers', { body: { kind, method: kind === 'deposit_bank' ? 'cash' : method, amount, customerId: cust?.id, note: note || undefined }, idempotencyKey: key });
      setOk(`Đã ghi phiếu${r?.docNo ? ` ${r.docNo}` : ''}.`);
      setAmount('');
      setNote('');
      setCust(null);
      setKey(crypto.randomUUID());
      onDone();
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="card stack">
      <h2>Phiếu thu / chi</h2>
      <Select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)} aria-label="Loại phiếu">
        <option value="debt">Thu nợ khách</option>
        <option value="expense">Chi phí</option>
        <option value="deposit_bank">Nộp tiền mặt vào ngân hàng</option>
      </Select>
      {kind === 'debt' && <CustomerPicker value={cust} onChange={setCust} />}
      {kind !== 'deposit_bank' && (
        <Select value={method} onChange={(e) => setMethod(e.target.value as typeof method)} aria-label="Hình thức">
          <option value="cash">Tiền mặt</option>
          <option value="bank">Chuyển khoản</option>
        </Select>
      )}
      <Field label="Số tiền">
        <MoneyInput label="Số tiền" value={amount} onChange={setAmount} />
      </Field>
      <Input placeholder={kind === 'expense' ? 'Lý do chi (bắt buộc)' : 'Ghi chú'} aria-label={kind === 'expense' ? 'Lý do chi' : 'Ghi chú'} value={note} onChange={(e) => setNote(e.target.value)} />
      {kind === 'expense' && <p className="muted">Thu ngân chi quá 500.000đ trong ngày thì nhờ quản lý ghi phiếu.</p>}
      <ErrorBox error={err} />
      {ok && <Notice tone="ok">{ok}</Notice>}
      <Button busy={busy} disabled={!amount || (kind === 'debt' && !cust) || (kind === 'expense' && note.trim().length < 3)} onClick={go}>
        Ghi phiếu
      </Button>
    </div>
  );
}

export function Cash() {
  const { can } = useSession();
  const mine = useApi<Shift | null>('/cash/shifts/mine');
  const today = useApi<DayShift[]>(can('money.view') ? '/cash/shifts' : null);
  const [opening, setOpening] = useState('');
  const [counted, setCounted] = useState('');
  const [note, setNote] = useState('');
  const [key] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const [closed, setClosed] = useState<Shift | null>(null);
  const s = mine.data;

  const open = async () => {
    setBusy(true);
    setErr(null);
    try {
      await api('/cash/shifts', { body: { openingCash: opening || '0' }, idempotencyKey: key });
      mine.reload();
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };
  const close = async () => {
    setBusy(true);
    setErr(null);
    try {
      setClosed(await api<Shift>('/cash/shifts/close', { body: { countedCash: counted || '0', note: note || undefined } }));
      mine.reload();
      today.reload();
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Page title="Thu ngân, ca">
      {mine.loading && !mine.data && mine.data !== null && <Loading />}
      <ErrorBox error={mine.error ?? err} />
      {closed && (
        <Notice tone={closed.diff && closed.diff !== '0' ? 'warn' : 'ok'}>
          Đã kết ca. Tiền theo sổ {fmtMoney(closed.expectedCash)}, đếm {fmtMoney(closed.countedCash)}
          {closed.diff && closed.diff !== '0' ? `, lệch ${fmtMoney(closed.diff)}: chờ quản lý duyệt.` : ', khớp.'}
        </Notice>
      )}
      {!mine.loading && !s && (
        <div className="card stack">
          <h2>Mở ca</h2>
          <Field label="Tiền mặt đầu ca">
            <MoneyInput label="Tiền mặt đầu ca" value={opening} onChange={setOpening} />
          </Field>
          <Button busy={busy} onClick={open}>
            Mở ca
          </Button>
        </div>
      )}
      {s && (
        <>
          <Notice>
            Ca mở lúc {fmtDateTime(s.openedAt)}, tiền đầu ca {fmtMoney(s.openingCash)}.
          </Notice>
          <Voucher onDone={mine.reload} />
          <div className="card stack">
            <h2>Kết ca</h2>
            <Field label="Tiền mặt đếm được trong két">
              <MoneyInput label="Tiền mặt đếm được" value={counted} onChange={setCounted} />
            </Field>
            <Input placeholder="Ghi chú (nếu lệch)" value={note} onChange={(e) => setNote(e.target.value)} />
            <Button busy={busy} disabled={!counted} onClick={close}>
              Kết ca
            </Button>
          </div>
        </>
      )}
      {today.data && (
        <>
          <h2>Các ca hôm nay</h2>
          <DataTable
            rows={today.data}
            rowKey={(r) => r.id}
            columns={[
              { key: 'n', label: 'Người', render: (r) => r.cashier },
              { key: 'o', label: 'Mở', render: (r) => fmtDateTime(r.openedAt) },
              { key: 'e', label: 'Theo sổ', align: 'right', render: (r) => fmtMoney(r.expectedCash) },
              { key: 'c', label: 'Đếm', align: 'right', render: (r) => fmtMoney(r.countedCash) },
              { key: 'd', label: 'Lệch', align: 'right', render: (r) => (r.diff && r.diff !== '0' ? <span className="error">{fmtMoney(r.diff)}</span> : '') },
              { key: 's', label: 'Trạng thái', render: (r) => ({ open: 'Đang mở', closed: 'Đã kết', pending_approval: 'Chờ duyệt' })[r.status] ?? r.status },
            ]}
          />
        </>
      )}
    </Page>
  );
}
