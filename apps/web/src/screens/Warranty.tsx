/**
 * Bảo hành (T11): tra hạn bảo hành theo số khung, hồ sơ Đề xuất bảo hành (ĐXBH) tự gom của từng lệnh + bảng chép sang DMS,
 * ĐXBH bị từ chối / duyệt thiếu: quản lý quyết khách trả hay đại lý chịu.
 */
import type { DmsFieldKey } from '@vin/shared';
import { useState } from 'react';
import { CopySheet } from '../components/CopySheet';
import { MoneyInput } from '../components/Payments';
import { PhotoThumb } from '../components/Photos';
import { ScanInput } from '../components/ScanInput';
import { Button, DataTable, ErrorBox, Field, Input, Loading, Notice, Page, Select } from '../components/ui';
import { api } from '../lib/api';
import { fmtDate, fmtMoney } from '../lib/format';
import { Link, navigate } from '../lib/router';
import { useSession } from '../lib/session';
import { useApi } from '../lib/use-api';
import { RO_STATUS, WARRANTY_TEXT, type RoStatus } from './Workshop';

type CopyField = { key: DmsFieldKey; label: string; value: string };
interface Dossier {
  roId: string;
  roNo: string;
  ready: boolean;
  missing: string[];
  warranty: { status: 'valid' | 'expired' | 'unknown'; end: string | null; reason: string };
  approvals: { productCode: string; reason: string | null }[];
  head: CopyField[];
  labor: CopyField[][];
  parts: CopyField[][];
  totals: CopyField[];
  photos: string[];
  dms: { dmsWcNo: string; dmsStatus: string | null; approvedAmount: string | null; dmsWcsNo: string | null } | null;
}
const MONEY = new Set<string>(['unitPrice', 'laborAmountRequested', 'partsAmountRequested', 'totalRequested']);
const items = (fs: CopyField[]) => fs.map((f) => ({ field: f.key, value: f.value, display: MONEY.has(f.key) && f.value ? fmtMoney(f.value) : undefined }));

function Lookup() {
  const [vin, setVin] = useState('');
  const [odo, setOdo] = useState('');
  const [r, setR] = useState<{ status: 'valid' | 'expired' | 'unknown'; end: string | null; reason: string; productCode?: string | null } | null>(null);
  const [err, setErr] = useState<Error | null>(null);
  const go = async (v = vin) => {
    setErr(null);
    try {
      setR(await api(`/workshop/warranty/vehicles/${encodeURIComponent(v)}`, { query: { odometer: odo || undefined } }));
    } catch (e) {
      setErr(e as Error);
    }
  };
  return (
    <div className="card stack">
      <h2>Tra hạn bảo hành</h2>
      <ScanInput
        mode="vin"
        continuous={false}
        label="Quét số khung"
        onScan={(v) => {
          setVin(v);
          void go(v);
        }}
      />
      <Field label="Số km (nếu biết)">
        <Input inputMode="numeric" value={odo} onChange={(e) => setOdo(e.target.value.replace(/\D/g, ''))} />
      </Field>
      {vin && (
        <Button kind="secondary" onClick={() => go()}>
          Tra lại {vin}
        </Button>
      )}
      <ErrorBox error={err} />
      {r && (
        <Notice tone={r.status === 'valid' ? 'ok' : 'warn'}>
          {WARRANTY_TEXT[r.status]}
          {r.end ? ` đến ${fmtDate(r.end)}` : ''}
          {r.reason ? `: ${r.reason}` : ''}
        </Notice>
      )}
    </div>
  );
}

export function Warranty() {
  const r = useApi<{ id: string; roNo: string; vin: string; plateNo: string | null; status: RoStatus; openedAt: string; dmsRoNo: string | null }[]>('/workshop/repair-orders');
  return (
    <Page title="Bảo hành">
      <Lookup />
      <h2>Hồ sơ đề xuất bảo hành theo lệnh</h2>
      <p className="muted">Chọn lệnh có dòng Bảo hành để xem hồ sơ tự gom, còn thiếu gì, bảng chép sang DMS.</p>
      <ErrorBox error={r.error} onRetry={r.reload} />
      {r.loading && !r.data && <Loading />}
      {r.data && (
        <DataTable
          rows={r.data.filter((x) => x.status !== 'cancelled')}
          rowKey={(x) => x.id}
          onRow={(x) => navigate(`/warranty/${x.id}`)}
          columns={[
            { key: 'n', label: 'Lệnh', render: (x) => <Link to={`/warranty/${x.id}`}>{x.roNo}</Link> },
            { key: 'v', label: 'Xe', render: (x) => x.plateNo ?? x.vin },
            { key: 'd', label: 'Ngày', render: (x) => fmtDate(x.openedAt) },
            { key: 's', label: 'Trạng thái', render: (x) => RO_STATUS[x.status] },
          ]}
        />
      )}
    </Page>
  );
}

function Decision({ d }: { d: Dossier }) {
  const [bearer, setBearer] = useState<'customer' | 'dealer'>('dealer');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [key] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const [ok, setOk] = useState(false);
  if (!d.dms) return null;
  const go = async () => {
    setBusy(true);
    setErr(null);
    try {
      await api('/workshop/warranty/decisions', { body: { roId: d.roId, dmsWcNo: d.dms!.dmsWcNo, bearer, amount, note: note || undefined }, idempotencyKey: key });
      setOk(true);
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };
  if (ok) return <Notice tone="ok">Đã ghi quyết định.</Notice>;
  return (
    <details className="card">
      <summary>VinFast từ chối / duyệt thiếu: ai chịu phần chênh?</summary>
      <div className="stack">
        <Select aria-label="Ai chịu" value={bearer} onChange={(e) => setBearer(e.target.value as 'customer' | 'dealer')}>
          <option value="dealer">Đại lý chịu</option>
          <option value="customer">Khách trả</option>
        </Select>
        <Field label="Số tiền chênh">
          <MoneyInput label="Số tiền chênh" value={amount} onChange={setAmount} />
        </Field>
        <Input placeholder="Ghi chú" value={note} onChange={(e) => setNote(e.target.value)} />
        <ErrorBox error={err} />
        <Button busy={busy} disabled={/^0*$/.test(amount)} onClick={go}>
          Ghi quyết định
        </Button>
      </div>
    </details>
  );
}

export function WarrantyClaim({ roId }: { roId: string }) {
  const { can } = useSession();
  const r = useApi<Dossier>(`/workshop/repair-orders/${roId}/warranty-claim`);
  const d = r.data;
  return (
    <Page title={d ? `ĐXBH lệnh ${d.roNo}` : 'Đề xuất bảo hành'} actions={<Link to="/warranty">← Bảo hành</Link>}>
      <ErrorBox error={r.error} onRetry={r.reload} />
      {!d && !r.error && <Loading />}
      {d && (
        <>
          <Notice tone={d.warranty.status === 'valid' ? 'ok' : 'warn'}>
            {WARRANTY_TEXT[d.warranty.status]}
            {d.warranty.end ? ` đến ${fmtDate(d.warranty.end)}` : ''}
            {d.warranty.reason ? `: ${d.warranty.reason}` : ''}
          </Notice>
          {d.ready ? <Notice tone="ok">Hồ sơ đủ: chép sang DMS.</Notice> : <Notice tone="warn">Còn thiếu: {d.missing.join(', ')}.</Notice>}
          {d.approvals.length > 0 && <Notice>Quản lý đã cho bảo hành ngoại lệ: {d.approvals.map((a) => `${a.productCode} (${a.reason ?? ''})`).join(', ')}.</Notice>}
          {d.dms && (
            <div className="card">
              Trên DMS: {d.dms.dmsWcNo} · {d.dms.dmsStatus ?? ''}
              {d.dms.approvedAmount ? ` · duyệt ${fmtMoney(d.dms.approvedAmount)}` : ''}
              {d.dms.dmsWcsNo ? ` · đợt ${d.dms.dmsWcsNo}` : ''}
            </div>
          )}
          <div className="card stack">
            <CopySheet title="Thông tin chung" items={items(d.head)} />
            {d.labor.map((l, i) => (
              <CopySheet key={`l${i}`} title={`Công việc ${i + 1}`} items={items(l)} />
            ))}
            {d.parts.map((l, i) => (
              <CopySheet key={`p${i}`} title={`Phụ tùng ${i + 1}`} items={items(l)} />
            ))}
            <CopySheet title="Tổng đề nghị" items={items(d.totals)} />
          </div>
          {d.photos.length > 0 && (
            <div className="card stack">
              <h2>Ảnh ({d.photos.length})</h2>
              <div className="thumbs">
                {d.photos.map((p) => (
                  <PhotoThumb key={p} photo={p} />
                ))}
              </div>
            </div>
          )}
          {can('approve.manager') && <Decision d={d} />}
        </>
      )}
    </Page>
  );
}
