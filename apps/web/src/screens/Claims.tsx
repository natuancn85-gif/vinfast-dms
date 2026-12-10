/**
 * Claim VinFast (T12B): chính sách hỗ trợ bán xe, đợt claim DC hằng tuần (tick xe, gắn hóa đơn + tri ân, tạo bộ hồ sơ,
 * đánh dấu đã Gửi đến VF trên DMS), hồ sơ GSM (bước cần làm, ghi sổ VinFast nợ).
 */
import { vnDay } from '@vin/shared';
import { useMemo, useState } from 'react';
import { MoneyInput } from '../components/Payments';
import { Button, DataTable, ErrorBox, Field, Input, Loading, Notice, Page, Textarea } from '../components/ui';
import { api, download } from '../lib/api';
import { fmtDate, fmtMoney } from '../lib/format';
import { Link, navigate } from '../lib/router';
import { CheckList, FilterGroup, ListLayout, SearchBar, TimeFilter, inTime, matchText, timeDefault, usePager } from '../components/ListKit';
import { useApi } from '../lib/use-api';
import { KvRow, Modal } from '../components/Modal';

type BatchStatus = 'draft' | 'built' | 'sent' | 'rejected' | 'approved' | 'cancelled';
export const BATCH_STATUS: Record<BatchStatus, string> = { draft: 'Đang soạn', built: 'Đã tạo hồ sơ', sent: 'Đã gửi VF', rejected: 'VF từ chối', approved: 'VF duyệt', cancelled: 'Đã hủy' };
interface Batch {
  id: string;
  batchNo: string;
  status: BatchStatus;
  upTo: string;
  total: string;
  note: string | null;
  dossier: string | null;
  sentAt: string | null;
  dmsDcNo: string | null;
  dmsStatus: string | null;
  dmsReason: string | null;
  createdAt: string;
}
interface BatchLine {
  id: string;
  vehicleSaleId: string;
  included: boolean;
  vin: string;
  dmsSoCode: string | null;
  invoiceNo: string | null;
  invoicedAt: string | null;
  amount: string;
  problems: string[];
  policyCode: string | null;
  policyName: string | null;
  model: string;
  dmsClaimStatus: string | null;
}
interface BatchView {
  batch: Batch;
  ready: boolean;
  lines: BatchLine[];
}
interface Policy {
  id: string;
  code: string;
  name: string;
  modelPrefix: string | null;
  amount: string;
  validFrom: string;
  validTo: string | null;
  needsThanks: boolean;
}
interface Gsm {
  dmsGsmNo: string;
  dmsStatus: string;
  dmsRoNo: string | null;
  amount: string;
  invoiceNoToVf: string | null;
  approved: boolean;
  booked: boolean;
  step: string;
}
interface Upload {
  files: { fileName: string; status: 'linked' | 'unmatched' | 'duplicate' | 'not_pdf'; vin?: string; invoiceNo?: string; fileId?: string }[];
}
const UPLOAD_STATUS = { linked: 'Đã gắn', unmatched: 'Chưa nhận ra xe', duplicate: 'Trùng file đã có', not_pdf: 'Không phải PDF' } as const;

/** Chính sách hỗ trợ bán xe VinFast (W28: cũng hiện ở Kho → Thiết lập giá → Chương trình giảm giá). Bấm dòng để sửa. */
export function Policies({ open }: { open?: boolean } = {}) {
  const r = useApi<Policy[]>('/claim-policies');
  const [f, setF] = useState({ code: '', name: '', modelPrefix: '', amount: '', validFrom: vnDay(new Date()), validTo: '', needsThanks: true });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      await api('/claim-policies', { method: 'PUT', body: { ...f, modelPrefix: f.modelPrefix || undefined, validTo: f.validTo || undefined } });
      setF({ ...f, code: '', name: '', amount: '' });
      r.reload();
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <details className="card" open={open}>
      <summary>Chương trình giảm giá, hỗ trợ bán xe VinFast ({r.data?.length ?? 0})</summary>
      <div className="stack">
        {r.data && (
          <DataTable
            rows={r.data}
            rowKey={(p) => p.id}
            onRow={(p) => setF({ code: p.code, name: p.name, modelPrefix: p.modelPrefix ?? '', amount: p.amount, validFrom: p.validFrom.slice(0, 10), validTo: p.validTo ? p.validTo.slice(0, 10) : '', needsThanks: p.needsThanks })}
            columns={[
              { key: 'c', label: 'Mã', render: (p) => p.code },
              { key: 'n', label: 'Tên', render: (p) => p.name },
              { key: 'm', label: 'Mẫu xe', render: (p) => p.modelPrefix ?? 'Mọi mẫu' },
              { key: 'a', label: 'Mỗi xe', align: 'right', render: (p) => fmtMoney(p.amount) },
              { key: 'd', label: 'Hiệu lực', render: (p) => `${fmtDate(p.validFrom)} – ${p.validTo ? fmtDate(p.validTo) : '…'}` },
            ]}
          />
        )}
        <h3>Thêm / sửa theo thông báo VinFast</h3>
        <div className="row">
          <Input placeholder="Mã" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} style={{ width: 120 }} />
          <Input placeholder="Tên chính sách" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} style={{ flex: 1 }} />
        </div>
        <div className="row">
          <Input placeholder="Đầu mã xe (trống = mọi mẫu)" value={f.modelPrefix} onChange={(e) => setF({ ...f, modelPrefix: e.target.value })} style={{ flex: 1 }} />
          <div style={{ width: 160 }}>
            <MoneyInput label="Số tiền mỗi xe" value={f.amount} onChange={(v) => setF({ ...f, amount: v })} />
          </div>
        </div>
        <div className="row">
          <Input type="date" aria-label="Từ ngày" value={f.validFrom} onChange={(e) => setF({ ...f, validFrom: e.target.value })} style={{ width: 'auto' }} />
          <Input type="date" aria-label="Đến ngày" value={f.validTo} onChange={(e) => setF({ ...f, validTo: e.target.value })} style={{ width: 'auto' }} />
          <label className="row">
            <input type="checkbox" checked={f.needsThanks} onChange={(e) => setF({ ...f, needsThanks: e.target.checked })} /> Cần tri ân khách
          </label>
        </div>
        <ErrorBox error={err} />
        <Button busy={busy} disabled={!f.code || !f.name || !f.amount} onClick={save}>
          Lưu chính sách
        </Button>
      </div>
    </details>
  );
}

function GsmList() {
  const r = useApi<Gsm[]>('/gsm-claims');
  const [err, setErr] = useState<Error | null>(null);
  const book = async (no: string) => {
    setErr(null);
    try {
      await api(`/gsm-claims/${encodeURIComponent(no)}/book`, { method: 'POST', idempotencyKey: crypto.randomUUID() });
      r.reload();
    } catch (e) {
      setErr(e as Error);
    }
  };
  return (
    <>
      <h2>Hồ sơ GSM</h2>
      <ErrorBox error={r.error ?? err} />
      {r.data && (
        <DataTable
          rows={r.data}
          rowKey={(g) => g.dmsGsmNo}
          columns={[
            { key: 'n', label: 'Mã GSM', render: (g) => g.dmsGsmNo },
            { key: 'a', label: 'Số tiền', align: 'right', render: (g) => fmtMoney(g.amount) },
            { key: 's', label: 'Trạng thái DMS', render: (g) => g.dmsStatus },
            { key: 'b', label: 'Việc cần làm', render: (g) => (g.approved && g.invoiceNoToVf && !g.booked ? <Button onClick={() => book(g.dmsGsmNo)}>Ghi sổ VinFast nợ</Button> : g.step) },
          ]}
        />
      )}
    </>
  );
}

export function Claims() {
  const r = useApi<Batch[]>('/claim-batches');
  const [upTo, setUpTo] = useState(() => vnDay(new Date()));
  const elig = useApi<{ vehicleSaleId: string }[]>('/claim-batches/eligible', { upTo });
  const [key] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const create = async () => {
    setBusy(true);
    setErr(null);
    try {
      const v = await api<BatchView>('/claim-batches', { body: { upTo }, idempotencyKey: key });
      navigate(`/claims/${v.batch.id}`);
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState('');
  const [sts, setSts] = useState<Batch['status'][]>([]);
  const [time, setTime] = useState(timeDefault('all'));
  const all = r.data ?? [];
  const rows = all.filter((b) => (!sts.length || sts.includes(b.status)) && inTime(b.upTo, time) && matchText(text, [b.batchNo, b.dmsDcNo, b.dmsStatus, BATCH_STATUS[b.status]]));
  const total = rows.reduce((a, b) => a + BigInt(b.total || '0'), 0n);
  const { view, pager } = usePager(rows, 'đợt', JSON.stringify([text, sts, time]));
  return (
    <Page title="Claim VinFast, GSM">
      <ListLayout
        filters={
          <>
            <FilterGroup title="Trạng thái">
              <CheckList options={Object.entries(BATCH_STATUS) as [Batch['status'], string][]} value={sts} onChange={setSts} />
            </FilterGroup>
            <FilterGroup title="Xe tới ngày">
              <TimeFilter value={time} onChange={setTime} />
            </FilterGroup>
            <p className="small muted">
              Chương trình giảm giá VinFast: <Link to="/vf-programs">mục Chương trình VinFast</Link>.
            </p>
          </>
        }
        search={<SearchBar label="Tìm đợt claim" placeholder="Theo số đợt, mã đề nghị DMS, trạng thái…" value={text} onChange={setText} />}
        actions={<Button onClick={() => setAdding(true)}>+ Mở đợt claim</Button>}
      >
        {adding && (
          <Modal
            title="Mở đợt claim hỗ trợ bán xe (DC)"
            size="sm"
            note="Đợt gom các xe đã xuất hóa đơn tới ngày chọn, chưa claim. Số đợt tự sinh; mở xong anh/chị tick xe và nhập mã đề nghị DMS ở trang đợt."
            onClose={() => setAdding(false)}
            footer={
              <>
                <Button kind="secondary" onClick={() => setAdding(false)}>
                  Bỏ qua
                </Button>
                <Button busy={busy} disabled={!elig.data?.length} onClick={create}>
                  Mở đợt
                </Button>
              </>
            }
          >
            <KvRow label="Số đợt">
              <Input aria-label="Số đợt" value="Tự động" disabled />
            </KvRow>
            <KvRow label="Xe HĐ tới ngày" req>
              <Input type="date" aria-label="Xe đã xuất hóa đơn tới hết ngày" value={upTo} max={vnDay(new Date())} onChange={(e) => setUpTo(e.target.value)} />
            </KvRow>
            <KvRow label="Số xe">
              <b>{elig.data ? `${elig.data.length} xe đủ điều kiện, sẽ được tick sẵn.` : 'Đang đếm…'}</b>
            </KvRow>
            <ErrorBox error={err ?? elig.error} />
          </Modal>
        )}
        <ErrorBox error={r.error} onRetry={r.reload} />
        {r.loading && !r.data && <Loading />}
        {r.data && (
          <div className="inv-table card">
            <table className="table">
              <thead>
                <tr>
                  <th>Đợt</th>
                  <th>Xe tới ngày</th>
                  <th className="num">Tổng đề nghị</th>
                  <th>Trạng thái</th>
                  <th>Mã đề nghị DMS</th>
                </tr>
              </thead>
              <tbody>
                <tr className="inv-total">
                  <td>{rows.length} đợt</td>
                  <td />
                  <td className="num">{fmtMoney(total.toString())}</td>
                  <td colSpan={2} />
                </tr>
                {view.length === 0 && (
                  <tr>
                    <td colSpan={5} className="muted">
                      Không có đợt nào khớp. Bấm "+ Mở đợt claim".
                    </td>
                  </tr>
                )}
                {view.map((b) => (
                  <tr key={b.id} className="clickable" onClick={() => navigate(`/claims/${b.id}`)}>
                    <td className="mono">
                      <strong>{b.batchNo}</strong>
                    </td>
                    <td>{fmtDate(b.upTo)}</td>
                    <td className="num">{fmtMoney(b.total)}</td>
                    <td>{BATCH_STATUS[b.status] + (b.dmsStatus ? ` · DMS: ${b.dmsStatus}` : '')}</td>
                    <td className="mono">{b.dmsDcNo ?? ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {pager}
          </div>
        )}
      </ListLayout>
      <GsmList />
    </Page>
  );
}

export function ClaimBatch({ id }: { id: string }) {
  const r = useApi<BatchView>(`/claim-batches/${id}`);
  const [files, setFiles] = useState<{ name: string; bytes: number }[] | null>(null);
  const [upload, setUpload] = useState<Upload | null>(null);
  const [dcNo, setDcNo] = useState('');
  const [reason, setReason] = useState('');
  // W43 (Gemini H4): khóa mới mỗi khi trạng thái đợt đổi (mở lại rồi gửi lại không dùng khóa của phiếu đã hủy).
  const sentKey = useMemo(() => crypto.randomUUID(), [r.data?.batch.status]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const run = async (msg: string, f: () => Promise<unknown>) => {
    setBusy(true);
    setErr(null);
    setOk(null);
    try {
      await f();
      setOk(msg);
      r.reload();
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };
  const v = r.data;
  if (!v) return <Page title="Đợt claim">{r.error ? <ErrorBox error={r.error} onRetry={r.reload} /> : <Loading />}</Page>;
  const b = v.batch;
  const editable = b.status === 'draft' || b.status === 'built';
  const savedFiles = files ?? parseDossier(b.dossier);
  const setLine = (l: BatchLine, patch: { included?: boolean; invoiceNo?: string }) => run('Đã lưu.', () => api(`/claim-batches/${b.id}/lines`, { body: { lines: [{ vehicleSaleId: l.vehicleSaleId, ...patch }] } }));
  const sendFiles = (kind: 'invoice' | 'thanks', list: FileList | null) =>
    list?.length &&
    run('Đã tải file.', async () => {
      const fd = new FormData();
      for (const f of Array.from(list)) fd.append('files', f);
      setUpload(await api<Upload>('/claim-files', { method: 'POST', body: fd, query: { kind } }));
    });

  return (
    <Page title={`Đợt claim ${b.batchNo}`} actions={<Link to="/claims">← Các đợt</Link>}>
      {ok && <Notice tone="ok">{ok}</Notice>}
      <ErrorBox error={err} />
      <div className="card kv">
        <span>Trạng thái</span>
        <strong>{BATCH_STATUS[b.status]}</strong>
        <span>Xe xuất hóa đơn tới</span>
        <span>{fmtDate(b.upTo)}</span>
        <span>Tổng đề nghị</span>
        <strong>{fmtMoney(b.total)}</strong>
        {b.dmsDcNo && (
          <>
            <span>Mã đề nghị DMS</span>
            <span>
              {b.dmsDcNo} · {b.dmsStatus ?? ''}
            </span>
          </>
        )}
        {b.dmsReason && (
          <>
            <span>Lý do VF</span>
            <span>{b.dmsReason}</span>
          </>
        )}
      </div>
      {editable && (v.ready ? <Notice tone="ok">Đủ hồ sơ: tạo bộ hồ sơ rồi tải về.</Notice> : <Notice tone="warn">Còn xe thiếu giấy tờ (xem cột Thiếu), hoặc chưa tick xe nào.</Notice>)}

      <DataTable
        rows={v.lines}
        rowKey={(l) => l.id}
        columns={[
          {
            key: 'i',
            label: 'Claim',
            render: (l) => <input type="checkbox" aria-label={`Claim ${l.vin}`} disabled={!editable || busy} checked={l.included} onChange={(e) => setLine(l, { included: e.target.checked })} />,
          },
          { key: 'v', label: 'Số khung', render: (l) => l.vin },
          { key: 'm', label: 'Xe', render: (l) => l.model },
          { key: 'p', label: 'Chính sách', render: (l) => l.policyCode ?? <span className="error">chưa có</span> },
          {
            key: 'h',
            label: 'Số HĐ',
            render: (l) =>
              editable ? (
                <Input aria-label={`Số hóa đơn ${l.vin}`} defaultValue={l.invoiceNo ?? ''} onBlur={(e) => e.target.value.trim() && e.target.value !== (l.invoiceNo ?? '') && setLine(l, { invoiceNo: e.target.value.trim() })} style={{ width: 120 }} />
              ) : (
                (l.invoiceNo ?? '')
              ),
          },
          { key: 'a', label: 'Số tiền', align: 'right', render: (l) => fmtMoney(l.amount) },
          { key: 'x', label: 'Thiếu', render: (l) => (l.problems.length ? <span className="error">{l.problems.join(', ')}</span> : '') },
        ]}
      />

      {editable && (
        <div className="card stack">
          <h2>File PDF hóa đơn, tri ân</h2>
          <p className="muted">Tên file có số hóa đơn hoặc số khung thì tự gắn vào đúng xe.</p>
          <div className="row">
            <label className="btn btn-secondary">
              Tải hóa đơn (PDF)
              <input type="file" accept="application/pdf" multiple hidden aria-label="Tải hóa đơn" onChange={(e) => (void sendFiles('invoice', e.target.files), (e.target.value = ''))} />
            </label>
            <label className="btn btn-secondary">
              Tải tri ân (PDF)
              <input type="file" accept="application/pdf" multiple hidden aria-label="Tải tri ân" onChange={(e) => (void sendFiles('thanks', e.target.files), (e.target.value = ''))} />
            </label>
          </div>
          {upload && (
            <ul>
              {upload.files.map((f) => (
                <li key={f.fileName}>
                  {f.fileName}: {UPLOAD_STATUS[f.status]}
                  {f.vin ? ` (${f.vin})` : ''}
                  {f.status === 'unmatched' && f.fileId && (
                    <select
                      className="input"
                      aria-label={`Gắn ${f.fileName}`}
                      defaultValue=""
                      onChange={(e) => e.target.value && run(`Đã gắn ${f.fileName}.`, () => api(`/claim-files/${f.fileId}/link`, { body: { batchId: b.id, vehicleSaleId: e.target.value } }))}
                    >
                      <option value="">Gắn vào xe…</option>
                      {v.lines.map((l) => (
                        <option key={l.id} value={l.vehicleSaleId}>
                          {l.vin}
                        </option>
                      ))}
                    </select>
                  )}
                </li>
              ))}
            </ul>
          )}
          <Button
            busy={busy}
            disabled={!v.ready}
            onClick={() =>
              run('Đã tạo bộ hồ sơ.', async () => {
                setFiles((await api<{ files: { name: string; bytes: number }[] }>(`/claim-batches/${b.id}/dossier`, { method: 'POST' })).files);
              })
            }
          >
            Tạo bộ hồ sơ
          </Button>
        </div>
      )}

      {savedFiles && b.status !== 'draft' && (
        <div className="card stack">
          <h2>Bộ hồ sơ</h2>
          {savedFiles.map((f) => (
            <Button key={f.name} kind="ghost" onClick={() => download(`/claim-batches/${b.id}/dossier/${encodeURIComponent(f.name)}`, f.name)}>
              ⬇ {f.name} ({Math.ceil(f.bytes / 1024)} KB)
            </Button>
          ))}
        </div>
      )}

      {b.status === 'built' && (
        <div className="card stack">
          <h2>Đã Gửi đến VF trên DMS?</h2>
          <p className="muted">Bấm sau khi đã tạo đề nghị và bấm Gửi đến VF trên DMS. PM ghi khoản VinFast nợ.</p>
          <Input placeholder="Mã đề nghị trên DMS (nếu đã thấy)" value={dcNo} onChange={(e) => setDcNo(e.target.value)} />
          <Button busy={busy} onClick={() => run('Đã ghi VinFast nợ cho đợt này.', () => api(`/claim-batches/${b.id}/sent`, { body: { dmsDcNo: dcNo || undefined }, idempotencyKey: sentKey }))}>
            Đã gửi VF
          </Button>
        </div>
      )}

      {b.status !== 'cancelled' && b.status !== 'approved' && (
        <details className="card">
          <summary>{b.status === 'sent' || b.status === 'rejected' ? 'Mở lại đợt (VF trả về) / hủy đợt' : 'Hủy đợt'}</summary>
          <div className="stack">
            <Textarea placeholder="Lý do (ít nhất 3 chữ)" value={reason} onChange={(e) => setReason(e.target.value)} />
            <div className="row">
              {(b.status === 'sent' || b.status === 'rejected') && (
                <Button kind="secondary" busy={busy} disabled={reason.trim().length < 3} onClick={() => run('Đã mở lại đợt.', () => api(`/claim-batches/${b.id}/reopen`, { body: { reason }, idempotencyKey: crypto.randomUUID() }))}>
                  Mở lại đợt
                </Button>
              )}
              <Button kind="danger" busy={busy} disabled={reason.trim().length < 3} onClick={() => run('Đã hủy đợt.', () => api(`/claim-batches/${b.id}/cancel`, { body: { reason }, idempotencyKey: crypto.randomUUID() }))}>
                Hủy đợt
              </Button>
            </div>
          </div>
        </details>
      )}
    </Page>
  );
}


// W44 vòng 1 (Gemini): hồ sơ hỏng không làm trắng màn hình đợt claim.
function parseDossier(raw: string | null | undefined): { name: string; bytes: number }[] | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as unknown;
    return Array.isArray(v) ? (v as { name: string; bytes: number }[]) : null;
  } catch {
    return null;
  }
}
