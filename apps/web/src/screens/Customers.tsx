/**
 * W26 — 4. Khách hàng (theo màn Khách hàng app kiot-dvnn / KiotViet): danh sách, tìm theo tên / SĐT / CCCD, lọc nhóm,
 * thêm và sửa thông tin, lịch sử mua (xe, phụ tùng, sửa chữa), công nợ.
 */
import { useState } from 'react';
import { CustomerForm, customerBody, emptyForm, type Customer } from '../components/CustomerPicker';
import { Button, DataTable, ErrorBox, Input, Loading, Notice, Page, Select } from '../components/ui';
import { api } from '../lib/api';
import { fmtDate, fmtMoney } from '../lib/format';
import { Link } from '../lib/router';
import { useApi } from '../lib/use-api';

interface Row {
  id: string;
  name: string;
  phone: string | null;
  groupName: string | null;
  province: string | null;
  source: string | null;
  createdAt: string;
  vehicles: number;
  spent: string;
  debt: string;
}
interface Hist {
  kind: 'vehicle' | 'pos' | 'workshop';
  id: string;
  at: string;
  title: string;
  amount: string;
  status: string;
}
const KIND = { vehicle: 'Mua xe', pos: 'Mua phụ tùng, phụ kiện', workshop: 'Sửa chữa, bảo hành' } as const;
const LINK = { vehicle: '/sales/vehicles/', pos: '', workshop: '/workshop/' } as const;

function Detail({ id, onSaved, onClose }: { id: string; onSaved: () => void; onClose: () => void }) {
  const c = useApi<Customer & { freeDeposit?: string }>(`/customers/${id}`);
  const h = useApi<Hist[]>(`/customers/${id}/history`);
  const [form, setForm] = useState<ReturnType<typeof emptyForm> | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const [ok, setOk] = useState(false);
  const cur = c.data;
  const keys = Object.keys(emptyForm());
  const edit = form ?? (cur ? emptyForm(Object.fromEntries(Object.entries(cur).filter(([k]) => keys.includes(k)).map(([k, v]) => [k, v == null ? '' : String(v)]))) : null);
  const save = async () => {
    if (!edit) return;
    setBusy(true);
    setErr(null);
    try {
      await api(`/customers/${id}`, { method: 'PATCH', body: customerBody(edit, true) });
      setForm(null);
      setOk(true);
      c.reload();
      onSaved();
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="card stack cust-detail">
      <div className="row">
        <h2 style={{ flex: 1, margin: 0 }}>{cur?.name ?? '…'}</h2>
        <Link to={`/sales/vehicles/new?customer=${id}`} className="btn btn-secondary">
          Bán xe cho khách này
        </Link>
        <Button kind="ghost" onClick={onClose}>
          Đóng
        </Button>
      </div>
      <ErrorBox error={c.error ?? err} />
      {ok && <Notice tone="ok">Đã lưu.</Notice>}
      {edit && (
        <>
          <CustomerForm form={edit} setForm={(f) => (setForm(f), setOk(false))} openExtra />
          <div className="row">
            <Button busy={busy} disabled={!form || !edit.name.trim()} onClick={() => void save()}>
              Lưu thông tin
            </Button>
            {cur?.freeDeposit && cur.freeDeposit !== '0' && <span className="small">Tiền cọc còn: {fmtMoney(cur.freeDeposit)}</span>}
          </div>
        </>
      )}
      <h2>Lịch sử mua</h2>
      <ErrorBox error={h.error} />
      {h.data && (
        <DataTable
          rows={h.data}
          rowKey={(x) => `${x.kind}:${x.id}`}
          columns={[
            { key: 'a', label: 'Ngày', render: (x) => fmtDate(x.at) },
            { key: 'k', label: 'Loại', render: (x) => KIND[x.kind] },
            { key: 't', label: 'Nội dung', render: (x) => (LINK[x.kind] ? <Link to={`${LINK[x.kind]}${x.id}`}>{x.title}</Link> : x.title) },
            { key: 'm', label: 'Tiền', align: 'right', render: (x) => fmtMoney(x.amount) },
          ]}
        />
      )}
    </div>
  );
}

function NewCustomer({ onDone }: { onDone: (id: string) => void }) {
  const [form, setForm] = useState(() => emptyForm());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const [key] = useState(() => crypto.randomUUID());
  const go = async () => {
    setBusy(true);
    setErr(null);
    try {
      const c = await api<Customer>('/customers', { body: customerBody(form), idempotencyKey: key });
      onDone(c.id);
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="card stack">
      <h2>Thêm khách hàng</h2>
      <CustomerForm form={form} setForm={setForm} openExtra />
      <ErrorBox error={err} />
      <Button busy={busy} disabled={!form.name.trim()} onClick={() => void go()}>
        Lưu khách
      </Button>
    </div>
  );
}

export function Customers() {
  const [q, setQ] = useState('');
  const [text, setText] = useState('');
  const [group, setGroup] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const list = useApi<Row[]>('/customers/list', { q: text || undefined, group: group || undefined });
  const groups = useApi<{ name: string; count: number }[]>('/customers/groups');
  return (
    <Page
      title="Khách hàng"
      actions={
        <Button onClick={() => (setAdding((a) => !a), setOpen(null))}>
          {adding ? 'Đóng' : '+ Thêm khách'}
        </Button>
      }
    >
      {adding && <NewCustomer onDone={(id) => (setAdding(false), setOpen(id), list.reload(), groups.reload())} />}
      <div className="row">
        <Input placeholder="Tìm theo tên, số điện thoại, CCCD" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && setText(q.trim())} style={{ flex: 1 }} />
        <Select aria-label="Nhóm khách" value={group} onChange={(e) => setGroup(e.target.value)} style={{ width: 'auto' }}>
          <option value="">Tất cả nhóm</option>
          {(groups.data ?? []).map((g) => (
            <option key={g.name} value={g.name}>
              {g.name} ({g.count})
            </option>
          ))}
        </Select>
        <Button kind="secondary" onClick={() => setText(q.trim())}>
          Tìm
        </Button>
      </div>
      {open && <Detail id={open} onSaved={() => (list.reload(), groups.reload())} onClose={() => setOpen(null)} />}
      <ErrorBox error={list.error} onRetry={list.reload} />
      {list.loading && !list.data && <Loading />}
      {list.data && (
        <DataTable
          rows={list.data}
          rowKey={(x) => x.id}
          onRow={(x) => (setOpen(x.id), setAdding(false), window.scrollTo({ top: 0, behavior: 'smooth' }))}
          columns={[
            { key: 'n', label: 'Tên khách', render: (x) => <strong>{x.name}</strong> },
            { key: 'p', label: 'Điện thoại', render: (x) => x.phone ?? '' },
            { key: 'g', label: 'Nhóm', render: (x) => x.groupName ?? '' },
            { key: 'a', label: 'Khu vực', render: (x) => x.province ?? '' },
            { key: 'v', label: 'Số xe đã mua', align: 'right', render: (x) => x.vehicles || '' },
            { key: 's', label: 'Tổng mua', align: 'right', render: (x) => fmtMoney(x.spent) },
            { key: 'd', label: 'Còn nợ', align: 'right', render: (x) => (x.debt !== '0' ? <span className="error">{fmtMoney(x.debt)}</span> : '') },
          ]}
        />
      )}
    </Page>
  );
}
