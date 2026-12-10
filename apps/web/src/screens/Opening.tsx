/**
 * Chuyển từ KiotViet sang PM (W7, T07): số đầu kỳ theo 4 bước, mỗi bước xem trước rồi mới ghi (chứng từ OB), cuối cùng đặt ngày bắt đầu dùng.
 * Thứ tự theo docs/huong-dan/trien-khai.md mục 4: phụ tùng → khách → xe (file Kho Xe máy điện DMS) → tiền. Quyền org.manage.
 */
import { useRef, useState } from 'react';
import { Button, DataTable, ErrorBox, Field, Input, Loading, Notice, Page, Select } from '../components/ui';
import { api, ApiError, newKey } from '../lib/api';
import { fmtDate, fmtDateTime, fmtMoney } from '../lib/format';
import { useApi } from '../lib/use-api';
import { useWarehouses, whLabel } from '../lib/warehouses';

type Kind = 'parts' | 'customers' | 'vehicles' | 'cash';
interface Err {
  rowNo?: number;
  vin?: string;
  message: string;
}
export interface OpeningImport {
  id: string;
  kind: Kind;
  status: 'preview' | 'posted' | 'discarded';
  fileName: string | null;
  summary: Record<string, unknown>;
  errors: Err[];
  errorCount?: number;
  cancelled?: boolean;
  createdAt: string;
}
interface Status {
  parts: boolean;
  customers: boolean;
  cash: boolean;
  vehiclesMissing: number;
  goLive: string | null;
  imports: OpeningImport[];
}

export const OPENING_STEPS: { kind: Kind; label: string; hint: string }[] = [
  { kind: 'parts', label: '1. Phụ tùng, phụ kiện', hint: 'File "Hàng hóa" xuất từ KiotViet (Excel). Tồn theo Giá vốn KiotViet.' },
  { kind: 'customers', label: '2. Khách hàng và nợ', hint: 'File "Khách hàng" xuất từ KiotViet. Khách trùng số điện thoại dùng lại.' },
  { kind: 'vehicles', label: '3. Xe đang có trong kho', hint: 'Lấy từ file Kho Xe máy điện DMS đã thả ở màn "Việc DMS hôm nay". Giá vốn theo đơn giao hàng DMS.' },
  { kind: 'cash', label: '4. Tiền mặt, ngân hàng', hint: 'Số tiền mặt đếm được và số dư tài khoản ngân hàng cuối ngày khóa sổ KiotViet.' },
];

/**
 * W20: một dòng "Số khung  Giá vốn" dán từ Excel. Giá có thể là "25.000.000", "25,000,000.00", "25000000,00":
 * phần lẻ ".00" / ",00" ở cuối bỏ đi (không nhân 100 lần), rồi bỏ dấu nghìn.
 */
export function parseVinCost(line: string): { vin: string; cost: string } | null {
  const m = /^\s*([A-Za-z0-9]+)[\s;\t,]+(.+?)\s*$/.exec(line);
  if (!m) return null;
  const raw = m[2]!.replace(/[^\d.,]/g, '');
  const noDec = raw.replace(/[.,]\d{1,2}$/, '');
  const cost = noDec.replace(/\D/g, '');
  return cost ? { vin: m[1]!, cost } : null;
}

const SUMMARY_LABEL: Record<string, [string, 'money' | 'n']> = {
  lines: ['Số mã', 'n'],
  withStock: ['Mã còn tồn', 'n'],
  newItems: ['Mã mới (chưa có trong danh mục)', 'n'],
  value: ['Giá trị tồn', 'money'],
  customers: ['Số khách', 'n'],
  alreadyInApp: ['Đã có trên PM', 'n'],
  withDebt: ['Khách còn nợ', 'n'],
  debtTotal: ['Tổng nợ', 'money'],
  vehicles: ['Số xe sẽ nhập', 'n'],
  alreadyInStock: ['Xe đã có trên PM (bỏ qua)', 'n'],
  cash: ['Tiền mặt', 'money'],
  bank: ['Ngân hàng', 'money'],
};

export function summaryLines(s: Record<string, unknown>): [string, string][] {
  const out: [string, string][] = [];
  for (const [k, v] of Object.entries(s)) {
    const l = SUMMARY_LABEL[k];
    if (!l) continue;
    out.push([l[0], l[1] === 'money' ? fmtMoney(String(v)) : String(v)]);
  }
  return out;
}

function Preview({ imp, onDone }: { imp: OpeningImport; onDone: (msg: string) => void }) {
  const key = useRef(newKey());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const unknown = (imp.summary.unknownColumns as string[] | undefined) ?? [];
  const badPhones = (imp.summary.badPhones as { rowNo: number; name: string; phone: string }[] | undefined) ?? [];
  const act = async (what: 'post' | 'discard') => {
    setBusy(true);
    setErr(null);
    try {
      const r = await api<{ docNo?: string }>(`/opening/${imp.id}/${what}`, { method: 'POST', idempotencyKey: what === 'post' ? key.current : undefined });
      onDone(what === 'post' ? `Đã ghi đầu kỳ${r.docNo ? `, chứng từ ${r.docNo}` : ''}.` : 'Đã bỏ bản xem trước.');
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="card stack" data-testid="opening-preview">
      <h3>Xem trước{imp.fileName ? `: ${imp.fileName}` : ''}</h3>
      <dl className="kv">
        {summaryLines(imp.summary).map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      {unknown.length > 0 && <Notice tone="warn">Cột lạ, không đọc: {unknown.join(', ')}.</Notice>}
      {badPhones.length > 0 && (
        <Notice tone="warn">
          {badPhones.length} khách có SĐT sai dạng, sẽ nhập KHÔNG có SĐT (dễ thành khách trùng): {badPhones.slice(0, 10).map((b) => `dòng ${b.rowNo} ${b.name} (${b.phone})`).join('; ')}
          {badPhones.length > 10 ? '…' : ''}. Nên sửa trên KiotViet rồi xem trước lại.
        </Notice>
      )}
      {imp.errors.length > 0 ? (
        <>
          <Notice tone="warn">Còn {imp.errors.length} dòng lỗi. Sửa file (hoặc gõ giá vốn) rồi xem trước lại, chưa ghi được.</Notice>
          <ul className="errors">
            {imp.errors.slice(0, 50).map((e, i) => (
              <li key={i}>{e.rowNo ? `Dòng ${e.rowNo}: ` : ''}{e.message}</li>
            ))}
          </ul>
        </>
      ) : (
        <p>Số liệu đúng thì bấm Ghi. Ghi rồi muốn làm lại phải hủy chứng từ đầu kỳ (quản lý).</p>
      )}
      <ErrorBox error={err} />
      <div className="row">
        <Button busy={busy} disabled={imp.errors.length > 0} onClick={() => act('post')}>
          Ghi đầu kỳ
        </Button>
        <Button kind="ghost" disabled={busy} onClick={() => act('discard')}>
          Bỏ
        </Button>
      </div>
    </div>
  );
}

function FileStep({ kind, onPreview }: { kind: 'parts' | 'customers'; onPreview: (i: OpeningImport) => void }) {
  const wh = useWarehouses();
  const [whId, setWhId] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const warehouse = whId || wh.main?.id || '';
  const send = async (f: File) => {
    if (kind === 'parts' && !warehouse) return setErr(new Error('Chờ tải danh sách kho rồi chọn file lại.'));
    setBusy(true);
    setErr(null);
    try {
      const fd = new FormData();
      fd.append('file', f, f.name);
      onPreview(await api<OpeningImport>(`/opening/${kind}`, { body: fd, query: kind === 'parts' ? { warehouseId: warehouse } : undefined }));
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="stack">
      {kind === 'parts' && (
        <Field label="Kho nhận tồn">
          <Select value={warehouse} onChange={(e) => setWhId(e.target.value)}>
            {wh.mine.filter((w) => w.kind !== 'scrap').map((w) => (
              <option key={w.id} value={w.id}>
                {whLabel(w)}
              </option>
            ))}
          </Select>
        </Field>
      )}
      <label className={`btn btn-secondary${busy ? ' busy' : ''}`}>
        {busy ? 'Đang đọc file…' : 'Chọn file Excel'}
        <input
          type="file"
          hidden
          accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          aria-label={kind === 'parts' ? 'File Hàng hóa KiotViet' : 'File Khách hàng KiotViet'}
          disabled={busy || (kind === 'parts' && !warehouse)}
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) void send(f);
          }}
        />
      </label>
      <ErrorBox error={err} />
    </div>
  );
}

function VehicleStep({ missing, onPreview }: { missing: number; onPreview: (i: OpeningImport) => void }) {
  const wh = useWarehouses();
  const [whId, setWhId] = useState('');
  const [costs, setCosts] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const warehouse = whId || wh.main?.id || '';
  const run = async () => {
    setBusy(true);
    setErr(null);
    try {
      // W23: dòng không đọc được thì báo, không lặng lẽ bỏ.
      const lines = costs.split('\n').filter((l) => l.trim());
      const bad = lines.filter((l) => !parseVinCost(l));
      if (bad.length) throw new Error(`Không đọc được ${bad.length} dòng (cần "số khung  giá vốn"): ${bad.slice(0, 3).join(' | ')}`);
      const list = lines.map(parseVinCost).filter((x): x is { vin: string; cost: string } => !!x);
      onPreview(await api<OpeningImport>('/opening/vehicles', { method: 'POST', body: { warehouseId: warehouse, costs: list } }));
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="stack">
      <p className="muted">{missing > 0 ? `Còn ${missing} xe có trên DMS mà PM chưa có.` : 'Xe trên file DMS đều đã có trên PM (hoặc chưa thả file Kho Xe máy điện).'}</p>
      <Field label="Kho nhận xe">
        <Select value={warehouse} onChange={(e) => setWhId(e.target.value)}>
          {wh.mine.filter((w) => w.kind !== 'scrap').map((w) => (
            <option key={w.id} value={w.id}>
              {whLabel(w)}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Giá vốn gõ tay (nếu DMS không có)" hint="Mỗi dòng: số khung, khoảng trắng, giá vốn. Để trống nếu không cần.">
        <textarea className="input" rows={3} value={costs} onChange={(e) => setCosts(e.target.value)} placeholder="RPXV6AAA000000001 25000000" />
      </Field>
      <Button kind="secondary" busy={busy} disabled={!warehouse} onClick={run}>
        Xem trước xe
      </Button>
      <ErrorBox error={err} />
    </div>
  );
}

function CashStep({ onPreview }: { onPreview: (i: OpeningImport) => void }) {
  const [cash, setCash] = useState('');
  const [bank, setBank] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const run = async () => {
    setBusy(true);
    setErr(null);
    try {
      onPreview(await api<OpeningImport>('/opening/cash', { method: 'POST', body: { cash: cash || '0', bank: bank || '0' } }));
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };
  const digits = (s: string) => s.replace(/\D/g, '');
  return (
    <div className="stack">
      <div className="row">
        <Field label="Tiền mặt (đ)">
          <Input inputMode="numeric" value={cash} onChange={(e) => setCash(digits(e.target.value))} />
        </Field>
        <Field label="Ngân hàng (đ)">
          <Input inputMode="numeric" value={bank} onChange={(e) => setBank(digits(e.target.value))} />
        </Field>
      </div>
      <Button kind="secondary" busy={busy} disabled={!cash && !bank} onClick={run}>
        Xem trước tiền
      </Button>
      <ErrorBox error={err} />
    </div>
  );
}

function GoLive({ current, onSaved }: { current: string | null; onSaved: () => void }) {
  const [date, setDate] = useState(current?.slice(0, 10) ?? '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<ApiError | Error | null>(null);
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      await api('/opening/go-live', { method: 'POST', body: { date } });
      onSaved();
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="card stack">
      <h2>5. Ngày bắt đầu dùng phần mềm</h2>
      <p className="muted">
        Từ ngày này PM mới báo "chỉ có trên DMS" (đơn bán xe, lệnh sửa chữa, đơn giao hàng cũ trước ngày này không báo).
        {current ? ` Đang đặt: ${fmtDate(current)}.` : ' Chưa đặt.'}
      </p>
      <div className="row">
        <Input type="date" aria-label="Ngày bắt đầu dùng" value={date} onChange={(e) => setDate(e.target.value)} />
        <Button busy={busy} disabled={!date} onClick={save}>
          Lưu ngày
        </Button>
      </div>
      <ErrorBox error={err} />
    </div>
  );
}

function CancelPosted({ imp, onDone, onClose }: { imp: OpeningImport; onDone: (msg: string) => void; onClose: () => void }) {
  const key = useRef(newKey());
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const run = async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = await api<{ docNo: string }>(`/opening/${imp.id}/cancel`, { method: 'POST', body: { reason }, idempotencyKey: key.current });
      onDone(`Đã hủy phần ${KIND_LABEL[imp.kind].toLowerCase()} đầu kỳ (chứng từ đảo ${r.docNo}). Làm lại bước đó được rồi.`);
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="card stack" data-testid="opening-cancel">
      <h3>Hủy phần {KIND_LABEL[imp.kind].toLowerCase()} đã ghi</h3>
      <p className="muted">Phần mềm ghi một chứng từ đảo lại số đầu kỳ này (không xóa). Khách, mã hàng đã tạo vẫn giữ; nhập lại sẽ dùng lại.</p>
      <Field label="Lý do hủy">
        <Input value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
      </Field>
      <ErrorBox error={err} />
      <div className="row">
        <Button kind="danger" busy={busy} disabled={reason.trim().length < 3} onClick={run}>
          Hủy phần này
        </Button>
        <Button kind="ghost" disabled={busy} onClick={onClose}>
          Thôi
        </Button>
      </div>
    </div>
  );
}

const KIND_LABEL: Record<Kind, string> = { parts: 'Phụ tùng', customers: 'Khách hàng', vehicles: 'Xe', cash: 'Tiền' };
const STATUS_LABEL: Record<OpeningImport['status'], string> = { preview: 'Xem trước', posted: 'Đã ghi', discarded: 'Đã bỏ' };

export function Opening() {
  const st = useApi<Status>('/opening');
  const [open, setOpen] = useState<Kind | null>(null);
  const [preview, setPreview] = useState<OpeningImport | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [cancel, setCancel] = useState<OpeningImport | null>(null);
  const done = (k: Kind) => (k === 'vehicles' ? st.data?.vehiclesMissing === 0 : !!st.data?.[k]);
  const [loadErr, setLoadErr] = useState<Error | null>(null);
  const show = async (id: string) => {
    setMsg(null);
    setLoadErr(null);
    // W44 vòng 1 (Gemini): mở bản xem trước lỗi mạng thì báo, không im lặng.
    try {
      setPreview(await api<OpeningImport>(`/opening/${id}`));
    } catch (e) {
      setLoadErr(e as Error);
    }
  };
  return (
    <Page title="Chuyển từ KiotViet (số đầu kỳ)">
      <Notice>
        Làm sau khi khóa sổ KiotViet cuối ngày. Mỗi bước: chọn file hoặc gõ số → xem trước → Ghi. File xuất từ KiotViet có dữ liệu khách: chỉ để trên máy cửa hàng.
      </Notice>
      {msg && <Notice tone="ok">{msg}</Notice>}
      {loadErr && <ErrorBox error={loadErr} />}
      <ErrorBox error={st.error} onRetry={st.reload} />
      {st.loading && !st.data && <Loading />}
      {preview ? (
        <Preview
          imp={preview}
          onDone={(m) => {
            setPreview(null);
            setOpen(null);
            setMsg(m);
            st.reload();
          }}
        />
      ) : (
        st.data &&
        OPENING_STEPS.map((s) => (
          <div className="card stack" key={s.kind}>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <h2>{s.label}</h2>
              {done(s.kind) ? <span className="badge badge-ok">Đã xong</span> : <Button kind="ghost" onClick={() => (setMsg(null), setOpen(open === s.kind ? null : s.kind))}>{open === s.kind ? 'Đóng' : 'Làm bước này'}</Button>}
            </div>
            <p className="muted">{s.hint}</p>
            {open === s.kind && !done(s.kind) && (
              <>
                {(s.kind === 'parts' || s.kind === 'customers') && <FileStep kind={s.kind} onPreview={setPreview} />}
                {s.kind === 'vehicles' && <VehicleStep missing={st.data!.vehiclesMissing} onPreview={setPreview} />}
                {s.kind === 'cash' && <CashStep onPreview={setPreview} />}
              </>
            )}
          </div>
        ))
      )}
      {st.data && !preview && <GoLive current={st.data.goLive} onSaved={() => (setMsg('Đã lưu ngày bắt đầu dùng.'), st.reload())} />}
      {cancel && !preview && (
        <CancelPosted
          key={cancel.id}
          imp={cancel}
          onClose={() => setCancel(null)}
          onDone={(m) => {
            setCancel(null);
            setMsg(m);
            st.reload();
          }}
        />
      )}
      {st.data && st.data.imports.length > 0 && !preview && (
        <div className="card">
          <h2>Đã làm</h2>
          <DataTable
            rows={st.data.imports}
            rowKey={(i) => i.id}
            onRow={(i) => (i.status === 'preview' ? void show(i.id) : undefined)}
            columns={[
              { key: 't', label: 'Lúc', render: (i) => fmtDateTime(i.createdAt) },
              { key: 'k', label: 'Phần', render: (i) => KIND_LABEL[i.kind] },
              { key: 'f', label: 'File', render: (i) => i.fileName ?? '' },
              { key: 's', label: 'Trạng thái', render: (i) => (i.cancelled ? 'Đã hủy' : STATUS_LABEL[i.status]) },
              { key: 'e', label: 'Lỗi', align: 'right', render: (i) => String(i.errorCount ?? 0) },
              {
                key: 'x',
                label: '',
                render: (i) =>
                  i.status === 'posted' && !i.cancelled ? (
                    <Button kind="ghost" onClick={() => (setMsg(null), setCancel(i))}>
                      Hủy
                    </Button>
                  ) : i.status === 'preview' ? (
                    <Button kind="ghost" onClick={() => void show(i.id)}>
                      Mở
                    </Button>
                  ) : null,
              },
            ]}
          />
        </div>
      )}
    </Page>
  );
}
