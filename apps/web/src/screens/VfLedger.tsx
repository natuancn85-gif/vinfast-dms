/**
 * Công nợ VinFast (T12A, T13): bảng tiền VinFast còn nợ, khoản còn mở, chờ ghi sổ (bảo hành, GSM đã duyệt),
 * ghi tiền VinFast trả / trả VinFast / bù trừ, sổ theo kỳ (tải Excel), dán bảng đối soát công nợ từ DMS.
 */
import { X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { copyText } from '../components/CopySheet';
import { MoneyInput } from '../components/Payments';
import { AskApproval } from '../components/AskApproval';
import { Button, DataTable, ErrorBox, Field, Input, Loading, Notice, Page, Select, Textarea } from '../components/ui';
import { api, download } from '../lib/api';
import { fmtDate, fmtMoney } from '../lib/format';
import { useSession } from '../lib/session';
import { FilterGroup, ListLayout, SearchBar, matchText } from '../components/ListKit';
import { useApi } from '../lib/use-api';
import { KvCol, KvGrid, KvRow, KvSection, Modal } from '../components/Modal';

type Account = 'ap_vf' | 'ar_vf_dc' | 'ar_vf_warranty' | 'ar_vf_gsm' | 'ar_vf_other';
export const ACCOUNT_LABEL: Record<Account, string> = {
  ap_vf: 'Đại lý nợ VinFast',
  ar_vf_dc: 'VinFast nợ: hỗ trợ bán xe (DC)',
  ar_vf_warranty: 'VinFast nợ: bảo hành',
  ar_vf_gsm: 'VinFast nợ: GSM',
  ar_vf_other: 'VinFast nợ: khác',
};
interface Receivables {
  grand: string;
  totals: { kind: string; label: string; count: number; owed: string; red: string }[];
  items: { kind: string; dmsRef: string; requested: string | null; approved: string | null; owed: string; dmsStatus: string; stage: string; daysPending: number | null; red: boolean }[];
}
interface OpenItem {
  account: Account;
  name: string;
  ref: string;
  open: string;
  wrongSide: boolean;
  since: string;
  days: number;
  docNos: string[];
}
interface Pending {
  warranty: { dmsWcNo: string; roNo: string; dmsRoNo: string; approved: string | null; requested: string | null }[];
  changed?: { dmsWcNo: string; booked: string; approved: string; dmsStatus: string }[];
  gsm: { dmsGsmNo: string; amount: string; dmsStatus: string }[];
}
interface Ledger {
  period: string;
  accounts: { account: Account; name: string; opening: string; debit: string; credit: string; closing: string }[];
  lines: { txnTime: string; docId?: string; docNo: string; docType: string; account: Account; ref: string; memo: string | null; amount: string }[];
}
interface Recon {
  id: string;
  period: string;
  group: 'vehicle' | 'parts' | 'other';
  status: 'open' | 'answered' | 'superseded';
  agreeAll: boolean;
  vfTotal: string;
  pmTotal: string;
  answer: string;
  answeredAgree: boolean | null;
  createdAt: string;
}
interface ReconView {
  recon: Recon;
  lines: { id: string; rowNo: number; ref: string; vfDate: string | null; description: string | null; vfNet: string | null; pmNet: string | null; result: string; reason: string | null }[];
  parseErrors?: string[];
}
const GROUP = { vehicle: 'Xe máy điện', parts: 'Phụ tùng', other: 'Khác' } as const;
const thisPeriod = () => {
  const d = new Date();
  return `${d.getMonth() + 1}/${d.getFullYear()}`;
};

function Owed({ q = '' }: { q?: string }) {
  const r = useApi<Receivables>('/vf-receivables');
  if (r.error) return <ErrorBox error={r.error} onRetry={r.reload} />;
  if (!r.data) return <Loading />;
  return (
    <div className="stack">
      <p>
        VinFast còn nợ (theo file DMS): <strong>{fmtMoney(r.data.grand)}</strong>
      </p>
      <DataTable
        rows={r.data.totals}
        rowKey={(t) => t.kind}
        columns={[
          { key: 'l', label: 'Loại', render: (t) => t.label },
          { key: 'c', label: 'Số hồ sơ', align: 'right', render: (t) => String(t.count) },
          { key: 'o', label: 'Còn nợ', align: 'right', render: (t) => fmtMoney(t.owed) },
          { key: 'r', label: 'Chờ lâu', align: 'right', render: (t) => (t.red !== '0' ? <span className="error">{fmtMoney(t.red)}</span> : '') },
        ]}
      />
      <DataTable
        rows={r.data.items.filter((i) => matchText(q, [i.dmsRef, i.stage, i.dmsStatus, i.kind]))}
        rowKey={(i) => `${i.kind}-${i.dmsRef}`}
        columns={[
          { key: 'r', label: 'Mã DMS', render: (i) => (i.red ? <strong className="error">{i.dmsRef}</strong> : i.dmsRef) },
          { key: 's', label: 'Đang ở bước', render: (i) => i.stage },
          { key: 'd', label: 'Chờ (ngày)', align: 'right', render: (i) => (i.daysPending === null ? '' : String(i.daysPending)) },
          { key: 'o', label: 'Còn nợ', align: 'right', render: (i) => fmtMoney(i.owed) },
        ]}
      />
    </div>
  );
}

function PaymentForm({ preset, onDone, onClose }: { preset: OpenItem[]; onDone: () => void; onClose: () => void }) {
  const [kind, setKind] = useState<'in' | 'out' | 'offset'>('in');
  const [method, setMethod] = useState<'bank' | 'cash'>('bank');
  const [txnDate, setDate] = useState('');
  const [bankRef, setBankRef] = useState('');
  const [lines, setLines] = useState(() => (preset.length ? preset.map((p) => ({ account: p.account, ref: p.ref, amount: p.open })) : [{ account: 'ar_vf_other' as Account, ref: '', amount: '' }]));
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const total = lines.reduce((s, l) => s + BigInt(l.amount || '0'), 0n);
  const needRef = kind !== 'offset' && method === 'bank';
  const go = async (approvalId?: string) => {
    setBusy(true);
    setErr(null);
    try {
      const r = await api<{ docNo?: string; doc?: { docNo: string } }>('/vf-payments', { body: { kind, method, txnDate: txnDate || undefined, bankRef: bankRef || undefined, lines, approvalId }, idempotencyKey: key });
      setOk(`Đã ghi ${r.docNo ?? r.doc?.docNo ?? ''}.`);
      setKey(crypto.randomUUID());
      onDone();
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };
  const setLine = (i: number, p: Partial<(typeof lines)[number]>) => setLines(lines.map((x, j) => (j === i ? { ...x, ...p } : x)));
  return (
    <Modal
      title="Ghi tiền với VinFast"
      size="lg"
      note="Mỗi dòng là một khoản công nợ VinFast (mã DMS / số chứng từ). Chuyển khoản bắt buộc số tham chiếu ngân hàng để đối chiếu sao kê."
      onClose={onClose}
      footer={
        <>
          <Button kind="secondary" onClick={onClose}>
            {ok ? 'Đóng' : 'Bỏ qua'}
          </Button>
          {!ok && (
            <Button busy={busy} disabled={(needRef && bankRef.trim().length < 3) || !lines.length || lines.some((l) => !l.ref.trim() || !l.amount)} onClick={() => void go()}>
              Ghi sổ
            </Button>
          )}
        </>
      }
    >
      {ok ? (
        <Notice tone="ok">{ok}</Notice>
      ) : (
        <>
          <KvGrid>
            <KvCol>
              <KvRow label="Mã phiếu">
                <Input aria-label="Mã phiếu" value="Tự động" disabled />
              </KvRow>
              <KvRow label="Loại" req>
                <Select aria-label="Loại" value={kind} onChange={(e) => setKind(e.target.value as 'in' | 'out' | 'offset')}>
                  <option value="in">VinFast trả tiền cho đại lý</option>
                  <option value="out">Đại lý trả tiền VinFast</option>
                  <option value="offset">VinFast bù trừ công nợ</option>
                </Select>
              </KvRow>
              {kind !== 'offset' && (
                <KvRow label="Hình thức" req>
                  <Select aria-label="Hình thức" value={method} onChange={(e) => setMethod(e.target.value as 'bank' | 'cash')}>
                    <option value="bank">Chuyển khoản</option>
                    <option value="cash">Tiền mặt</option>
                  </Select>
                </KvRow>
              )}
            </KvCol>
            <KvCol>
              <KvRow label="Ngày" hint="Trống = hôm nay.">
                <Input type="date" aria-label="Ngày" value={txnDate} onChange={(e) => setDate(e.target.value)} />
              </KvRow>
              <KvRow label="Số tham chiếu" req={needRef} hint={needRef ? 'Ít nhất 3 ký tự.' : undefined}>
                <Input aria-label="Số tham chiếu ngân hàng" placeholder="Mã giao dịch ngân hàng" value={bankRef} maxLength={100} onChange={(e) => setBankRef(e.target.value)} />
              </KvRow>
              <KvRow label="Tổng tiền">
                <strong>{fmtMoney(total.toString())}</strong>
              </KvRow>
            </KvCol>
          </KvGrid>
          <KvSection title="Các khoản">
            <table className="table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Loại công nợ</th>
                  <th>Mã DMS / số chứng từ</th>
                  <th className="num">Số tiền</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {lines.map((l, i) => (
                  <tr key={i}>
                    <td>{i + 1}</td>
                    <td>
                      <Select aria-label="Tài khoản" value={l.account} onChange={(e) => setLine(i, { account: e.target.value as Account })}>
                        {Object.entries(ACCOUNT_LABEL).map(([k, v]) => (
                          <option key={k} value={k}>
                            {v}
                          </option>
                        ))}
                      </Select>
                    </td>
                    <td>
                      <Input aria-label="Mã khoản" placeholder="Mã DMS / số chứng từ" value={l.ref} onChange={(e) => setLine(i, { ref: e.target.value })} />
                    </td>
                    <td style={{ width: 160 }}>
                      <MoneyInput label={`Số tiền dòng ${i + 1}`} value={l.amount} onChange={(v) => setLine(i, { amount: v })} />
                    </td>
                    <td>
                      <Button kind="ghost" aria-label="Bỏ dòng" onClick={() => setLines(lines.filter((_, j) => j !== i))}>
                        <X size={18} strokeWidth={2} aria-hidden />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Button kind="ghost" onClick={() => setLines([...lines, { account: 'ar_vf_other', ref: '', amount: '' }])}>
              + Thêm dòng
            </Button>
          </KvSection>
          <ErrorBox error={err} />
          <AskApproval error={err} onApproved={(id) => void go(id)} />
        </>
      )}
    </Modal>
  );
}

function OpenItems({ q = '', openForm = 0 }: { q?: string; openForm?: number }) {
  const { can } = useSession();
  const r = useApi<OpenItem[]>('/vf-ledger/open');
  const [picked, setPicked] = useState<string[]>([]);
  const [form, setForm] = useState<OpenItem[] | null>(null);
  useEffect(() => {
    if (openForm && r.data) setForm(r.data.filter((i) => picked.includes(`${i.account}|${i.ref}`)));
  }, [openForm, !!r.data]);
  const k = (i: OpenItem) => `${i.account}|${i.ref}`;
  if (r.error) return <ErrorBox error={r.error} onRetry={r.reload} />;
  if (!r.data) return <Loading />;
  return (
    <div className="stack">
      {form && <PaymentForm preset={form} onClose={() => setForm(null)} onDone={() => (r.reload(), setPicked([]))} />}
      {can('vf_ledger.update') && <Button onClick={() => setForm(r.data!.filter((i) => picked.includes(k(i))))}>{picked.length ? `Ghi tiền cho ${picked.length} khoản đã chọn` : 'Ghi tiền với VinFast'}</Button>}
      <DataTable
        rows={r.data.filter((i) => matchText(q, [i.ref, i.name, ACCOUNT_LABEL[i.account], ...i.docNos]))}
        rowKey={k}
        columns={[
          {
            key: 'x',
            label: '',
            render: (i) => (
              <input type="checkbox" aria-label={`Chọn ${i.ref}`} checked={picked.includes(k(i))} onChange={(e) => setPicked(e.target.checked ? [...picked, k(i)] : picked.filter((x) => x !== k(i)))} />
            ),
          },
          { key: 'a', label: 'Loại', render: (i) => ACCOUNT_LABEL[i.account] ?? i.name },
          { key: 'r', label: 'Mã khoản', render: (i) => i.ref },
          { key: 'o', label: 'Còn mở', align: 'right', render: (i) => (i.wrongSide ? <span className="error">{fmtMoney(i.open)} (ngược chiều)</span> : fmtMoney(i.open)) },
          { key: 'd', label: 'Ngày', align: 'right', render: (i) => String(i.days) },
          { key: 'c', label: 'Chứng từ', render: (i) => i.docNos.join(', ') },
        ]}
      />
    </div>
  );
}

function PendingBook() {
  const { can } = useSession();
  const r = useApi<Pending>('/vf-ledger/pending');
  const [err, setErr] = useState<Error | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const book = async (path: string, label: string) => {
    setErr(null);
    setOk(null);
    try {
      await api(path, { method: 'POST', idempotencyKey: crypto.randomUUID() });
      setOk(`Đã ghi sổ ${label}.`);
      r.reload();
    } catch (e) {
      setErr(e as Error);
    }
  };
  if (r.error) return <ErrorBox error={r.error} onRetry={r.reload} />;
  if (!r.data) return <Loading />;
  const manage = can('vf_ledger.update');
  return (
    <div className="stack">
      {ok && <Notice tone="ok">{ok}</Notice>}
      <ErrorBox error={err} />
      {manage && (r.data.changed ?? []).length > 0 && (
        <>
          <h2>Bảo hành đã ghi sổ, VinFast đổi số duyệt / khóa</h2>
          <DataTable
            rows={r.data.changed!}
            rowKey={(w) => w.dmsWcNo}
            columns={[
              { key: 'n', label: 'ĐXBH', render: (w) => w.dmsWcNo },
              { key: 's', label: 'Trạng thái DMS', render: (w) => w.dmsStatus },
              { key: 'o', label: 'Đã ghi', align: 'right', render: (w) => fmtMoney(w.booked) },
              { key: 'a', label: 'DMS bây giờ', align: 'right', render: (w) => fmtMoney(w.approved) },
              {
                key: 'b',
                label: '',
                render: (w) => (
                  <Button
                    onClick={async () => {
                      const reason = window.prompt(`Lý do ghi lại ĐXBH ${w.dmsWcNo} (ít nhất 5 ký tự):`, 'VinFast đổi số duyệt trên DMS');
                      if (!reason || reason.trim().length < 5) return;
                      setErr(null);
                      setOk(null);
                      try {
                        await api(`/vf-ledger/warranty/${encodeURIComponent(w.dmsWcNo)}/rebook`, { body: { reason }, idempotencyKey: crypto.randomUUID() });
                        setOk(`Đã ghi lại ${w.dmsWcNo} theo DMS.`);
                        r.reload();
                      } catch (e) {
                        setErr(e as Error);
                      }
                    }}
                  >
                    Ghi lại theo DMS
                  </Button>
                ),
              },
            ]}
          />
        </>
      )}
      <h2>Bảo hành VinFast đã duyệt, chưa ghi sổ</h2>
      <DataTable
        rows={r.data.warranty}
        rowKey={(w) => w.dmsWcNo}
        columns={[
          { key: 'n', label: 'ĐXBH', render: (w) => w.dmsWcNo },
          { key: 'r', label: 'Lệnh', render: (w) => `${w.roNo} (${w.dmsRoNo})` },
          { key: 'q', label: 'Đề nghị', align: 'right', render: (w) => fmtMoney(w.requested) },
          { key: 'a', label: 'Duyệt', align: 'right', render: (w) => fmtMoney(w.approved) },
          { key: 'b', label: '', render: (w) => manage && <Button onClick={() => book(`/vf-ledger/warranty/${encodeURIComponent(w.dmsWcNo)}/book`, w.dmsWcNo)}>Ghi sổ</Button> },
        ]}
      />
      <h2>GSM đã duyệt, chưa ghi sổ</h2>
      <DataTable
        rows={r.data.gsm}
        rowKey={(g) => g.dmsGsmNo}
        columns={[
          { key: 'n', label: 'GSM', render: (g) => g.dmsGsmNo },
          { key: 's', label: 'Trạng thái DMS', render: (g) => g.dmsStatus },
          { key: 'a', label: 'Số tiền', align: 'right', render: (g) => fmtMoney(g.amount) },
          { key: 'b', label: '', render: (g) => can('claim.create') && <Button onClick={() => book(`/gsm-claims/${encodeURIComponent(g.dmsGsmNo)}/book`, g.dmsGsmNo)}>Ghi sổ</Button> },
        ]}
      />
    </div>
  );
}

function PeriodLedger() {
  const [period, setPeriod] = useState(thisPeriod);
  const r = useApi<Ledger>('/vf-ledger', { period });
  const { can } = useSession();
  const [err, setErr] = useState<Error | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  /** Kiểm tra 13/12: hủy phiếu tiền VinFast ghi nhầm (chứng từ đảo, cần quyền duyệt cấp quản lý). */
  const cancelTv = async (docId: string, docNo: string) => {
    const reason = window.prompt(`Lý do hủy phiếu ${docNo} (ít nhất 5 ký tự):`);
    if (!reason || reason.trim().length < 5) return;
    setErr(null);
    setOk(null);
    try {
      await api(`/vf-payments/${docId}/cancel`, { body: { reason: reason.trim() }, idempotencyKey: crypto.randomUUID() });
      setOk(`Đã hủy phiếu ${docNo}.`);
      r.reload();
    } catch (e) {
      setErr(e as Error);
    }
  };
  return (
    <div className="stack">
      <div className="row">
        <Input aria-label="Kỳ" placeholder="tháng/năm" value={period} onChange={(e) => setPeriod(e.target.value)} style={{ width: 120 }} />
        <Button kind="secondary" onClick={() => download('/vf-ledger/export', `so-cong-no-vinfast-${period.replace('/', '-')}.xlsx`, { period })}>
          Tải Excel
        </Button>
      </div>
      <ErrorBox error={r.error} />
      <ErrorBox error={err} />
      {ok && <Notice>{ok}</Notice>}
      {r.data && (
        <>
          <DataTable
            rows={r.data.accounts}
            rowKey={(a) => a.account}
            columns={[
              { key: 'n', label: 'Tài khoản', render: (a) => ACCOUNT_LABEL[a.account] ?? a.name },
              { key: 'o', label: 'Đầu kỳ', align: 'right', render: (a) => fmtMoney(a.opening) },
              { key: 'd', label: 'Nợ', align: 'right', render: (a) => fmtMoney(a.debit) },
              { key: 'c', label: 'Có', align: 'right', render: (a) => fmtMoney(a.credit) },
              { key: 'e', label: 'Cuối kỳ', align: 'right', render: (a) => fmtMoney(a.closing) },
            ]}
          />
          <DataTable
            rows={r.data.lines}
            rowKey={(l) => `${l.docNo}-${l.account}-${l.ref}-${l.amount}`}
            columns={[
              { key: 't', label: 'Ngày', render: (l) => fmtDate(l.txnTime) },
              { key: 'd', label: 'Chứng từ', render: (l) => l.docNo },
              { key: 'a', label: 'Tài khoản', render: (l) => ACCOUNT_LABEL[l.account] ?? l.account },
              { key: 'r', label: 'Mã khoản', render: (l) => l.ref },
              { key: 'm', label: 'Số tiền', align: 'right', render: (l) => fmtMoney(l.amount) },
              {
                key: 'x',
                label: '',
                render: (l) =>
                  l.docType === 'TV' && l.docId && can('vf_ledger.update') ? (
                    <Button kind="secondary" onClick={() => void cancelTv(l.docId!, l.docNo)}>
                      Hủy phiếu
                    </Button>
                  ) : null,
              },
            ]}
          />
        </>
      )}
    </div>
  );
}

function ReconDetail({ id, onBack }: { id: string; onBack: () => void }) {
  const { can } = useSession();
  const r = useApi<ReconView>(`/vf-recons/${id}`);
  const [err, setErr] = useState<Error | null>(null);
  const [copied, setCopied] = useState(false);
  const answered = async (agree: boolean) => {
    setErr(null);
    try {
      await api(`/vf-recons/${id}/answered`, { body: { agree } });
      r.reload();
    } catch (e) {
      setErr(e as Error);
    }
  };
  if (!r.data) return r.error ? <ErrorBox error={r.error} /> : <Loading />;
  const { recon, lines } = r.data;
  return (
    <div className="stack">
      <Button kind="ghost" onClick={onBack}>
        ← Các lần đối soát
      </Button>
      <Notice tone={recon.agreeAll ? 'ok' : 'warn'}>
        {GROUP[recon.group]} kỳ {recon.period}: VinFast {fmtMoney(recon.vfTotal)}, sổ đại lý {fmtMoney(recon.pmTotal)}. {recon.agreeAll ? 'Khớp hết: bấm Đồng ý trên DMS.' : 'Có dòng lệch: xem dưới, trả lời Không đồng ý kèm câu soạn sẵn.'}
      </Notice>
      <div className="card stack">
        <h2>Câu trả lời soạn sẵn</h2>
        <pre className="answer">{recon.answer}</pre>
        <Button kind="secondary" onClick={async () => setCopied(await copyText(recon.answer))}>
          {copied ? 'Đã chép' : 'Chép câu trả lời'}
        </Button>
      </div>
      <DataTable
        rows={lines}
        rowKey={(l) => l.id}
        columns={[
          { key: 'n', label: 'Dòng', render: (l) => String(l.rowNo) },
          { key: 'r', label: 'Mã', render: (l) => l.ref },
          { key: 'v', label: 'VinFast', align: 'right', render: (l) => fmtMoney(l.vfNet) },
          { key: 'p', label: 'Sổ đại lý', align: 'right', render: (l) => fmtMoney(l.pmNet) },
          { key: 's', label: 'Kết quả', render: (l) => (l.result === 'match' ? 'Khớp' : <span className="error">{l.reason ?? l.result}</span>) },
        ]}
      />
      <ErrorBox error={err} />
      {recon.status === 'open' && can('vf_ledger.update') && (
        <div className="row">
          <Button onClick={() => answered(true)}>Đã bấm Đồng ý trên DMS</Button>
          <Button kind="secondary" onClick={() => answered(false)}>
            Đã trả lời Không đồng ý
          </Button>
        </div>
      )}
      {recon.status !== 'open' && <p className="muted">Trạng thái: {recon.status === 'answered' ? (recon.answeredAgree ? 'đã Đồng ý' : 'đã Không đồng ý') : 'đã có bản dán mới hơn'}.</p>}
    </div>
  );
}

function Recons() {
  const { can } = useSession();
  const r = useApi<Recon[]>('/vf-recons');
  const [open, setOpen] = useState<string | null>(null);
  const [period, setPeriod] = useState(thisPeriod);
  const [group, setGroup] = useState<'vehicle' | 'parts' | 'other'>('vehicle');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const [warn, setWarn] = useState<string[]>([]);
  const paste = async () => {
    setBusy(true);
    setErr(null);
    try {
      const v = await api<ReconView>('/vf-recons', { body: { period, group, text } });
      setWarn(v.parseErrors ?? []);
      setText('');
      r.reload();
      setOpen(v.recon.id);
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };
  if (open) return <ReconDetail id={open} onBack={() => (setOpen(null), r.reload())} />;
  return (
    <div className="stack">
      {can('vf_ledger.update') && (
        <div className="card stack">
          <h2>Dán bảng đối soát từ DMS</h2>
          <p className="muted">Trên DMS mở Đối soát công nợ phải thu, bôi đen cả bảng, chép, dán vào đây.</p>
          <div className="row">
            <Input aria-label="Kỳ đối soát" value={period} onChange={(e) => setPeriod(e.target.value)} style={{ width: 120 }} />
            <Select aria-label="Nhóm" value={group} onChange={(e) => setGroup(e.target.value as 'vehicle' | 'parts' | 'other')} style={{ width: 'auto' }}>
              {Object.entries(GROUP).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </Select>
          </div>
          <Textarea aria-label="Bảng đối soát" rows={6} value={text} onChange={(e) => setText(e.target.value)} />
          <ErrorBox error={err} />
          <Button busy={busy} disabled={!text.trim()} onClick={paste}>
            So với sổ đại lý
          </Button>
        </div>
      )}
      {warn.length > 0 && <Notice tone="warn">Có dòng không đọc được: {warn.join('; ')}</Notice>}
      <ErrorBox error={r.error} />
      {r.data && (
        <DataTable
          rows={r.data}
          rowKey={(x) => x.id}
          onRow={(x) => setOpen(x.id)}
          columns={[
            { key: 'p', label: 'Kỳ', render: (x) => x.period },
            { key: 'g', label: 'Nhóm', render: (x) => GROUP[x.group] },
            { key: 'v', label: 'VinFast', align: 'right', render: (x) => fmtMoney(x.vfTotal) },
            { key: 'm', label: 'Sổ đại lý', align: 'right', render: (x) => fmtMoney(x.pmTotal) },
            { key: 's', label: 'Kết quả', render: (x) => (x.status === 'superseded' ? 'Bản cũ' : x.agreeAll ? 'Khớp' : 'Có lệch') + (x.status === 'answered' ? ', đã trả lời' : '') },
            { key: 'o', label: '', render: (x) => <Button kind="ghost" onClick={() => setOpen(x.id)}>Xem</Button> },
          ]}
        />
      )}
    </div>
  );
}

const TABS = { owed: 'VinFast còn nợ', open: 'Khoản còn mở', pending: 'Chờ ghi sổ', ledger: 'Sổ theo kỳ', recon: 'Đối soát' } as const;

/** W31: khuôn chung: chọn sổ ở cột trái, ô tìm ở trên (lọc mã khoản, mã DMS, chứng từ), nút "+ Ghi tiền với VinFast". */
export function VfLedger() {
  const { can } = useSession();
  const [tab, setTab] = useState<keyof typeof TABS>('owed');
  const [q, setQ] = useState('');
  const [pay, setPay] = useState(0);
  return (
    <Page title="Công nợ VinFast">
      <ListLayout
        filters={
          <FilterGroup title="Xem">
            <div className="radio-list">
              {(Object.keys(TABS) as (keyof typeof TABS)[]).map((t) => (
                <label key={t}>
                  <input type="radio" name="vf-tab" checked={tab === t} onChange={() => setTab(t)} /> {TABS[t]}
                </label>
              ))}
            </div>
          </FilterGroup>
        }
        search={<SearchBar label="Tìm công nợ VinFast" placeholder="Theo mã DMS, mã khoản, số chứng từ, bước đang chờ…" value={q} onChange={setQ} />}
        actions={can('vf_ledger.update') && <Button onClick={() => (setTab('open'), setPay((n) => n + 1))}>+ Ghi tiền với VinFast</Button>}
      >
        {tab === 'owed' && <Owed q={q} />}
        {tab === 'open' && <OpenItems q={q} openForm={pay} />}
        {tab === 'pending' && <PendingBook />}
        {tab === 'ledger' && <PeriodLedger />}
        {tab === 'recon' && <Recons />}
      </ListLayout>
    </Page>
  );
}
