/**
 * Khách để lại thông tin trên web (shop): nhận khách, gọi lại, hẹn, chốt (tạo khách trong PM rồi chốt đơn xe), hoặc mất khách.
 */
import { useState } from 'react';
import { Button, ErrorBox, Input, Loading, Notice, Page, Select } from '../components/ui';
import { api } from '../lib/api';
import { fmtDateTime } from '../lib/format';
import { navigate } from '../lib/router';
import { useSession } from '../lib/session';
import { CheckList, FilterGroup, ListLayout, SearchBar, TimeFilter, inTime, matchText, timeDefault, usePager } from '../components/ListKit';
import { useApi } from '../lib/use-api';

export interface Lead {
  id: string;
  kind: 'consult' | 'test_ride' | 'hold';
  name: string;
  phone: string;
  productCode: string | null;
  preferredAt: string | null;
  note: string | null;
  status: 'new' | 'contacted' | 'appointment' | 'won' | 'lost';
  assignedTo: string | null;
  assignee: string | null;
  appointmentAt: string | null;
  closedReason: string | null;
  customerId: string | null;
  createdAt: string;
}

export const LEAD_KIND: Record<Lead['kind'], string> = { consult: 'Tư vấn', test_ride: 'Lái thử', hold: 'Giữ xe' };
export const LEAD_STATUS: Record<Lead['status'], string> = { new: 'Mới', contacted: 'Đã gọi', appointment: 'Đã hẹn', won: 'Đã mua', lost: 'Không mua' };

function LeadCard({ lead, onChange }: { lead: Lead; onChange: () => void }) {
  const { user, can } = useSession();
  const [at, setAt] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const mine = !!user && lead.assignee === user.username;
  const closed = lead.status === 'won' || lead.status === 'lost';
  const run = async (f: () => Promise<unknown>, done?: string) => {
    setBusy(true);
    setErr(null);
    try {
      await f();
      if (done) setMsg(done);
      onChange();
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };
  const setStatus = (body: Record<string, unknown>) => run(() => api(`/online-leads/${lead.id}/status`, { body }));

  return (
    <div className="card stack">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <strong>{lead.name}</strong>
        <span className="badge">{LEAD_STATUS[lead.status]}</span>
      </div>
      <span>
        <a href={`tel:${lead.phone}`}>{lead.phone}</a> · {LEAD_KIND[lead.kind]}
        {lead.productCode ? ` · ${lead.productCode}` : ''}
      </span>
      <span className="small muted">
        Gửi lúc {fmtDateTime(lead.createdAt)}
        {lead.preferredAt ? `, muốn đến ${fmtDateTime(lead.preferredAt)}` : ''}
        {lead.appointmentAt ? `, hẹn ${fmtDateTime(lead.appointmentAt)}` : ''}
        {lead.assignee ? `, ${lead.assignee} phụ trách` : ', chưa ai nhận'}
      </span>
      {lead.note && <span>{lead.note}</span>}
      {lead.closedReason && <span className="small">Lý do: {lead.closedReason}</span>}
      {msg && <Notice tone="ok">{msg}</Notice>}
      <ErrorBox error={err} />
      {!closed && !lead.assignedTo && (
        <Button busy={busy} onClick={() => run(() => api(`/online-leads/${lead.id}/claim`, { method: 'POST' }))}>
          Nhận khách này
        </Button>
      )}
      {/* W23: người đã nhận nghỉ / bỏ dở: quản lý nhận lại để làm tiếp. */}
      {!closed && !!lead.assignedTo && !mine && can('approve.manager') && (
        <Button kind="secondary" busy={busy} onClick={() => window.confirm(`Nhận lại khách này từ ${lead.assignee ?? 'người khác'}?`) && run(() => api(`/online-leads/${lead.id}/claim`, { method: 'POST' }))}>
          Quản lý nhận lại
        </Button>
      )}
      {!closed && mine && (
        <div className="stack">
          <div className="row">
            <Button kind="secondary" busy={busy} onClick={() => setStatus({ status: 'contacted' })}>
              Đã gọi
            </Button>
            <Input type="datetime-local" aria-label="Giờ hẹn" value={at} onChange={(e) => setAt(e.target.value)} style={{ flex: 1 }} />
            <Button kind="secondary" busy={busy} disabled={!at} onClick={() => setStatus({ status: 'appointment', appointmentAt: new Date(at).toISOString() })}>
              Hẹn
            </Button>
          </div>
          <div className="row">
            <Button
              busy={busy}
              onClick={() =>
                run(async () => {
                  const r = await api<{ customerId: string; created: boolean }>(`/online-leads/${lead.id}/convert`, { method: 'POST' });
                  setMsg(r.created ? 'Đã tạo khách trong PM. Chốt đơn ở Bán xe, quét CCCD khi khách đến.' : 'Khách đã có trong PM. Chốt đơn ở Bán xe.');
                })
              }
            >
              Khách mua: tạo khách
            </Button>
            <Button
              kind="ghost"
              busy={busy}
              onClick={() =>
                run(async () => {
                  // Tạo / tìm khách rồi mở màn chốt đơn đã điền sẵn khách và mã xe (W10).
                  const r = await api<{ customerId: string }>(`/online-leads/${lead.id}/convert`, { method: 'POST' });
                  const qs = new URLSearchParams({ customer: r.customerId, ...(lead.productCode ? { product: lead.productCode } : {}) });
                  navigate(`/sales/vehicles/new?${qs.toString()}`);
                })
              }
            >
              Chốt đơn xe
            </Button>
          </div>
          <div className="row">
            <Input placeholder="Lý do không mua" value={reason} onChange={(e) => setReason(e.target.value)} style={{ flex: 1 }} />
            <Button kind="danger" busy={busy} disabled={!reason.trim()} onClick={() => setStatus({ status: 'lost', reason })}>
              Không mua
            </Button>
          </div>
          {lead.customerId && (
            <Button kind="secondary" busy={busy} onClick={() => setStatus({ status: 'won' })}>
              Đánh dấu đã mua
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

/** W31: khuôn danh sách như các mục khác: lọc trái (trạng thái, loại yêu cầu, thời gian), tìm, dòng tổng, chia trang. */
export function OnlineLeads() {
  const [sts, setSts] = useState<Lead['status'][]>([]);
  const [kinds, setKinds] = useState<Lead['kind'][]>([]);
  const [time, setTime] = useState(timeDefault('all'));
  const [q, setQ] = useState('');
  const r = useApi<Lead[]>('/online-leads');
  const digits = q.replace(/\D/g, '');
  const rows = (r.data ?? []).filter(
    (l) =>
      (!sts.length || sts.includes(l.status)) &&
      (!kinds.length || kinds.includes(l.kind)) &&
      inTime(l.createdAt, time) &&
      (matchText(q, [l.name, l.phone, l.productCode, l.note, l.assignee, l.closedReason, LEAD_KIND[l.kind], LEAD_STATUS[l.status]]) || (digits.length >= 3 && l.phone.includes(digits))),
  );
  const { view, pager } = usePager(rows, 'khách', JSON.stringify([q, sts, kinds, time]));
  return (
    <Page title="Khách để lại thông tin trên web">
      <ListLayout
        filters={
          <>
            <FilterGroup title="Trạng thái">
              <CheckList options={Object.entries(LEAD_STATUS) as [Lead['status'], string][]} value={sts} onChange={setSts} />
            </FilterGroup>
            <FilterGroup title="Khách muốn">
              <CheckList options={Object.entries(LEAD_KIND) as [Lead['kind'], string][]} value={kinds} onChange={setKinds} />
            </FilterGroup>
            <FilterGroup title="Thời gian">
              <TimeFilter value={time} onChange={setTime} />
            </FilterGroup>
            <Button kind="ghost" onClick={() => (setSts([]), setKinds([]), setQ(''), setTime(timeDefault('all')))}>
              Bỏ hết lọc
            </Button>
          </>
        }
        search={<SearchBar label="Tìm khách để lại thông tin" placeholder="Tìm theo tên, số điện thoại, xe quan tâm, ghi chú, người nhận…" value={q} onChange={setQ} />}
      >
        <ErrorBox error={r.error} onRetry={r.reload} />
        {r.loading && !r.data && <Loading />}
        {r.data && (
          <div className="inv-sum">
            <span>
              Số khách: <b>{rows.length}</b>
            </span>
            <span>
              Mới: <b>{rows.filter((l) => l.status === 'new').length}</b>
            </span>
            <span>
              Đã hẹn: <b>{rows.filter((l) => l.status === 'appointment').length}</b>
            </span>
            <span>
              Đã mua: <b>{rows.filter((l) => l.status === 'won').length}</b>
            </span>
          </div>
        )}
        {r.data && rows.length === 0 && <p className="muted">{q ? 'Không có khách nào khớp.' : 'Chưa có khách nào.'}</p>}
        <div className="stack">
          {view.map((l) => (
            <LeadCard key={l.id} lead={l} onChange={r.reload} />
          ))}
        </div>
        {rows.length > 0 && <div className="card">{pager}</div>}
      </ListLayout>
    </Page>
  );
}
