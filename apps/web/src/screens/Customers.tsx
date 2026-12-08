/**
 * W26 — 4. Khách hàng (theo màn Khách hàng app kiot-dvnn / KiotViet): danh sách, tìm theo tên / SĐT / CCCD, lọc nhóm,
 * thêm và sửa thông tin, lịch sử mua (xe, phụ tùng, sửa chữa), công nợ.
 */
import { useEffect, useState } from 'react';
import { CustomerForm, customerBody, emptyForm, type Customer } from '../components/CustomerPicker';
import { Button, DataTable, ErrorBox, Input, Loading, Notice, Page, Select } from '../components/ui';
import { api } from '../lib/api';
import { fmtDate, fmtMoney } from '../lib/format';
import { Link } from '../lib/router';
import { SearchBar, usePager } from '../components/ListKit';
import { useApi } from '../lib/use-api';

interface Row {
  id: string;
  code: string | null;
  name: string;
  phone: string | null;
  groupName: string | null;
  province: string | null;
  source: string | null;
  createdAt: string;
  gender: string | null;
  area: string | null;
  createdByName: string | null;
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

/**
 * W29: danh sách khách như KiotViet: cột lọc trái (nhóm, giới tính, khu vực, ngày tạo), ô tìm gõ tới đâu lọc tới đó, tìm mọi thông tin
 * của khách (tên, SĐT, CCCD, email, công ty, khu vực, nguồn, nhóm, ghi chú, người tạo, số khung xe đã mua).
 */
export function Customers({ openId }: { openId?: string } = {}) {
  const [q, setQ] = useState('');
  const [text, setText] = useState('');
  const [group, setGroup] = useState('');
  const [gender, setGender] = useState('');
  const [area, setArea] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [open, setOpen] = useState<string | null>(openId ?? null);
  useEffect(() => {
    if (openId) setOpen(openId);
  }, [openId]);
  const [adding, setAdding] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setText(q.trim()), 350);
    return () => clearTimeout(t);
  }, [q]);
  const params = Object.fromEntries(Object.entries({ q: text, group, gender, area, from, to }).filter(([, v]) => v)) as Record<string, string>;
  const list = useApi<Row[]>('/customers/list', params);
  const { view, pager } = usePager(list.data ?? [], 'khách', JSON.stringify(params));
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
      {open && <Detail id={open} onSaved={() => (list.reload(), groups.reload())} onClose={() => setOpen(null)} />}
      <div className="inv-layout">
        <aside className="card inv-filter">
          <div>
            <h3>Nhóm khách</h3>
            <Select aria-label="Nhóm khách" value={group} onChange={(e) => setGroup(e.target.value)}>
              <option value="">Tất cả nhóm</option>
              {(groups.data ?? []).map((g) => (
                <option key={g.name} value={g.name}>
                  {g.name} ({g.count})
                </option>
              ))}
            </Select>
          </div>
          <div>
            <h3>Giới tính</h3>
            <div className="chips">
              {['', 'Nam', 'Nữ'].map((g) => (
                <button key={g} type="button" className={`chip${gender === g ? ' on' : ''}`} onClick={() => setGender(g)}>
                  {g || 'Tất cả'}
                </button>
              ))}
            </div>
          </div>
          <div>
            <h3>Khu vực</h3>
            <Input aria-label="Lọc khu vực" placeholder="Gõ khu vực" value={area} onChange={(e) => setArea(e.target.value)} />
          </div>
          <div>
            <h3>Ngày tạo</h3>
            <Input type="date" aria-label="Tạo từ ngày" value={from} onChange={(e) => setFrom(e.target.value)} />
            <Input type="date" aria-label="Tạo đến ngày" value={to} onChange={(e) => setTo(e.target.value)} style={{ marginTop: 6 }} />
          </div>
          <Button kind="ghost" onClick={() => (setQ(''), setGroup(''), setGender(''), setArea(''), setFrom(''), setTo(''))}>
            Bỏ hết lọc
          </Button>
        </aside>
        <div>
          <SearchBar label="Tìm khách" placeholder="Tìm theo mã KH, tên, SĐT, CCCD, email, công ty, khu vực, nhóm, nguồn, ghi chú, người tạo, số khung xe đã mua…" value={q} onChange={setQ} />
          <ErrorBox error={list.error} onRetry={list.reload} />
          {list.loading && !list.data && <Loading />}
          {list.data && (
            <>
              <div className="inv-sum">
                <span>
                  Số khách: <b>{list.data.length}</b>
                </span>
                <span>
                  Tổng mua: <b>{fmtMoney(list.data.reduce((a, x) => a + BigInt(x.spent || '0'), 0n).toString())}</b>
                </span>
                <span>
                  Còn nợ: <b className="error">{fmtMoney(list.data.reduce((a, x) => a + BigInt(x.debt || '0'), 0n).toString())}</b>
                </span>
              </div>
              <div className="inv-table">
                <DataTable
                  rows={view}
                  rowKey={(x) => x.id}
                  onRow={(x) => (setOpen(x.id), setAdding(false), window.scrollTo({ top: 0, behavior: 'smooth' }))}
                  columns={[
                    { key: 'c', label: 'Mã KH', render: (x) => x.code ?? '' },
                    { key: 'n', label: 'Tên khách', render: (x) => <strong>{x.name}</strong> },
                    { key: 'p', label: 'Điện thoại', render: (x) => x.phone ?? '' },
                    { key: 'x', label: 'Giới tính', render: (x) => x.gender ?? '' },
                    { key: 'a', label: 'Khu vực', render: (x) => x.area ?? '' },
                    { key: 'g', label: 'Nhóm', render: (x) => x.groupName ?? '' },
                    { key: 'v', label: 'Số xe đã mua', align: 'right', render: (x) => x.vehicles || '' },
                    { key: 's', label: 'Tổng mua', align: 'right', render: (x) => fmtMoney(x.spent) },
                    { key: 'd', label: 'Còn nợ', align: 'right', render: (x) => (x.debt !== '0' ? <span className="error">{fmtMoney(x.debt)}</span> : '') },
                    { key: 'u', label: 'Người tạo', render: (x) => x.createdByName ?? '' },
                    { key: 't', label: 'Ngày tạo', render: (x) => fmtDate(x.createdAt) },
                  ]}
                />
                {pager}
              </div>
            </>
          )}
        </div>
      </div>
    </Page>
  );
}
