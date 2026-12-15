/**
 * W47 (anh dặn 14/12/2026) — Kế toán → Công nợ trả góp.
 * Đơn xe trả góp: phần đơn vị trả góp (công ty tài chính / ngân hàng) trả cho cửa hàng ghi vào công nợ của đơn vị đó khi giao xe.
 * Sau vài ngày đơn vị chuyển khoản, một lần có thể gộp tiền nhiều xe: "Ghi tiền về" chọn các xe của lần chuyển đó, chia số tiền
 * vào từng xe. Danh sách phiếu tiền về có mã giao dịch, ngày, số tiền để anh so với tin nhắn ngân hàng (app không tự đọc tin nhắn).
 */
import { vnDay } from '@vin/shared';
import { useMemo, useState } from 'react';
import { KvRow, Modal } from '../components/Modal';
import { MoneyInput, useBankAccounts } from '../components/Payments';
import { Button, DataTable, ErrorBox, Input, Loading, Notice, Page, Select } from '../components/ui';
import { api } from '../lib/api';
import { fmtDate, fmtMoney } from '../lib/format';
import { navigate } from '../lib/router';
import { useSession } from '../lib/session';
import { useApi } from '../lib/use-api';

interface FinanceCompany {
  id: string;
  name: string;
  phone: string | null;
  note: string | null;
  active: boolean;
}
interface Summary extends FinanceCompany {
  owed: string;
  owedCount: number;
  pending: string;
  pendingCount: number;
  collected: string;
  oldestDays: number | null;
  bookBalance: string;
}
interface FinanceSale {
  id: string;
  financeCompanyId: string;
  customerName: string;
  vin: string | null;
  productCode: string;
  contractNo: string | null;
  status: string;
  financeAmount: string;
  collected: string;
  remaining: string;
  deliveredAt: string | null;
  ageDays: number | null;
}
interface Receipt {
  id: string;
  financeCompanyId: string;
  financeCompanyName: string;
  amount: string;
  bankRef: string;
  receivedOn: string;
  note: string | null;
  docNo: string;
  cancelled: boolean;
  reconciled: boolean;
  bankAccount: string | null;
  createdBy: string | null;
  lines: { vehicleSaleId: string; amount: string; vin: string | null; customerName: string; productCode: string; contractNo: string | null }[];
}

const big = (v: string) => BigInt(v || '0');

function CompanyForm({ fc, onDone }: { fc: FinanceCompany | null; onDone: () => void }) {
  const [f, setF] = useState({ name: fc?.name ?? '', phone: fc?.phone ?? '', note: fc?.note ?? '', active: fc?.active ?? true });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      await api(fc ? `/finance/companies/${fc.id}` : '/finance/companies', { method: fc ? 'PUT' : 'POST', body: { ...f, phone: f.phone || undefined, note: f.note || undefined } });
      onDone();
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title={fc ? 'Sửa đơn vị trả góp' : 'Thêm đơn vị trả góp'}
      size="sm"
      note="Công ty tài chính hoặc ngân hàng cho khách vay mua xe. Dùng chung mọi chi nhánh."
      onClose={onDone}
      footer={
        <>
          <Button kind="ghost" onClick={onDone}>
            Bỏ qua
          </Button>
          <Button busy={busy} disabled={f.name.trim().length < 2} onClick={() => void save()}>
            Lưu
          </Button>
        </>
      }
    >
      <KvRow req label="Tên đơn vị">
        <Input aria-label="Tên đơn vị" value={f.name} maxLength={120} onChange={(e) => setF({ ...f, name: e.target.value })} />
      </KvRow>
      <KvRow label="Điện thoại">
        <Input aria-label="Điện thoại" value={f.phone} maxLength={30} onChange={(e) => setF({ ...f, phone: e.target.value })} />
      </KvRow>
      <KvRow label="Ghi chú">
        <Input aria-label="Ghi chú" value={f.note} maxLength={300} onChange={(e) => setF({ ...f, note: e.target.value })} />
      </KvRow>
      <KvRow label="Đang dùng">
        <label className="row">
          <input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> Đang dùng (bỏ tick thì không chọn được ở đơn mới)
        </label>
      </KvRow>
      <ErrorBox error={err} />
    </Modal>
  );
}

function Companies({ onClose }: { onClose: () => void }) {
  const list = useApi<FinanceCompany[]>('/finance/companies');
  const [edit, setEdit] = useState<FinanceCompany | null | 'new'>(null);
  if (edit !== null)
    return (
      <CompanyForm
        fc={edit === 'new' ? null : edit}
        onDone={() => {
          setEdit(null);
          list.reload();
        }}
      />
    );
  return (
    <Modal
      title="Đơn vị trả góp"
      onClose={onClose}
      footer={
        <>
          <Button kind="ghost" onClick={onClose}>
            Đóng
          </Button>
          <Button onClick={() => setEdit('new')}>+ Thêm đơn vị</Button>
        </>
      }
    >
      <ErrorBox error={list.error} onRetry={list.reload} />
      {list.data && list.data.length === 0 && <Notice>Chưa có đơn vị nào. Bấm "Thêm đơn vị".</Notice>}
      {list.data && list.data.length > 0 && (
        <DataTable
          rows={list.data}
          rowKey={(x) => x.id}
          onRow={(x) => setEdit(x)}
          columns={[
            { key: 'n', label: 'Tên', render: (x) => <strong>{x.name}</strong> },
            { key: 'p', label: 'Điện thoại', render: (x) => x.phone ?? '' },
            { key: 'g', label: 'Ghi chú', render: (x) => x.note ?? '' },
            { key: 'a', label: '', render: (x) => (x.active ? '' : 'Ngừng dùng') },
          ]}
        />
      )}
    </Modal>
  );
}

/** Ghi một lần đơn vị trả góp chuyển tiền: chọn đơn vị, số tiền, mã giao dịch (trên tin nhắn ngân hàng), tick các xe và số tiền từng xe. */
// eslint-disable-next-line complexity -- nợ kỹ thuật W51 (docs/no-ky-thuat.md)
function ReceiptForm({ companies, preset, onDone }: { companies: Summary[]; preset: string; onDone: (msg?: string) => void }) {
  const accounts = useBankAccounts();
  const [fc, setFc] = useState(preset || (companies.length === 1 ? companies[0]!.id : ''));
  const [amount, setAmount] = useState('');
  const [bankRef, setBankRef] = useState('');
  const [day, setDay] = useState(() => vnDay(new Date()));
  const [acc, setAcc] = useState('');
  const [note, setNote] = useState('');
  const [pick, setPick] = useState<Record<string, string>>({});
  const [key] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const sales = useApi<FinanceSale[]>(fc ? '/finance/sales' : null, fc ? { financeCompanyId: fc, open: '1' } : undefined);
  const owing = (sales.data ?? []).filter((s) => s.status === 'delivered' && big(s.remaining) > 0n);
  const waiting = (sales.data ?? []).filter((s) => s.status !== 'delivered');
  const split = Object.values(pick).reduce((a, v) => a + big(v), 0n);
  const diff = big(amount) - split;
  const account = acc || accounts?.find((a) => a.isDefault)?.id || accounts?.[0]?.id || '';
  const over = owing.some((s) => pick[s.id] !== undefined && big(pick[s.id]!) > big(s.remaining));
  // Chia tự động: xe giao trước nhận trước, mỗi xe tối đa số còn nợ.
  const autoSplit = () => {
    let rest = big(amount);
    const next: Record<string, string> = {};
    for (const s of owing) {
      if (rest <= 0n) break;
      const take = rest > big(s.remaining) ? big(s.remaining) : rest;
      next[s.id] = take.toString();
      rest -= take;
    }
    setPick(next);
  };
  const toggle = (s: FinanceSale, on: boolean) =>
    setPick((p) => {
      const n = { ...p };
      if (on) n[s.id] = s.remaining;
      else delete n[s.id];
      return n;
    });
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      const lines = Object.entries(pick)
        .filter(([, v]) => big(v) > 0n)
        .map(([vehicleSaleId, v]) => ({ vehicleSaleId, amount: v }));
      const r = await api<{ docNo: string }>('/finance/receipts', {
        body: { financeCompanyId: fc, amount, bankRef: bankRef.trim(), receivedOn: day, bankAccountId: account || undefined, note: note.trim() || undefined, lines },
        idempotencyKey: key,
      });
      onDone(`Đã ghi ${r.docNo}: ${fmtMoney(amount)} cho ${lines.length} xe.`);
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };
  const ready = !!fc && big(amount) > 0n && bankRef.trim().length >= 6 && split > 0n && diff === 0n && !over;
  return (
    <Modal
      title="Ghi tiền đơn vị trả góp chuyển về"
      size="lg"
      note="Mở tin nhắn ngân hàng báo có: gõ đúng số tiền và mã giao dịch, rồi tick các xe của lần chuyển này. Tổng tiền các xe phải bằng số tiền về."
      onClose={() => onDone()}
      footer={
        <>
          <Button kind="ghost" onClick={() => onDone()}>
            Bỏ qua
          </Button>
          <Button busy={busy} disabled={!ready} onClick={() => void save()}>
            Lưu
          </Button>
        </>
      }
    >
      <KvRow req label="Đơn vị trả góp">
        <Select aria-label="Đơn vị trả góp" value={fc} onChange={(e) => (setFc(e.target.value), setPick({}))}>
          <option value="">— Chọn đơn vị —</option>
          {companies.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name} {big(c.owed) > 0n ? `(đang nợ ${fmtMoney(c.owed)})` : ''}
            </option>
          ))}
        </Select>
      </KvRow>
      <KvRow req label="Số tiền về">
        <MoneyInput label="Số tiền về" value={amount} onChange={setAmount} />
      </KvRow>
      <KvRow req label="Mã giao dịch" hint="Trên tin nhắn / sao kê ngân hàng, ít nhất 6 ký tự">
        <Input aria-label="Mã giao dịch" value={bankRef} maxLength={60} onChange={(e) => setBankRef(e.target.value)} />
      </KvRow>
      <KvRow req label="Ngày tiền về">
        <Input type="date" aria-label="Ngày tiền về" value={day} onChange={(e) => setDay(e.target.value)} />
      </KvRow>
      <KvRow label="Vào tài khoản">
        <Select aria-label="Vào tài khoản" value={account} onChange={(e) => setAcc(e.target.value)}>
          {(accounts ?? []).length === 0 && <option value="">(chưa có tài khoản ngân hàng)</option>}
          {(accounts ?? []).map((a) => (
            <option key={a.id} value={a.id}>
              {a.bankName} · {a.accountNo}
            </option>
          ))}
        </Select>
      </KvRow>
      <KvRow label="Ghi chú">
        <Input aria-label="Ghi chú" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
      </KvRow>
      {fc && (
        <div className="stack" style={{ marginTop: 12 }}>
          <div className="row">
            <strong>Các xe đang nợ</strong>
            {big(amount) > 0n && owing.length > 0 && (
              <Button kind="secondary" onClick={autoSplit}>
                Chia tự động (xe giao trước trả trước)
              </Button>
            )}
          </div>
          {sales.loading && !sales.data && <Loading />}
          {sales.data && owing.length === 0 && <Notice tone="warn">Đơn vị này không còn xe nào đang nợ (đã giao xe).</Notice>}
          {owing.length > 0 && (
            <DataTable
              rows={owing}
              rowKey={(s) => s.id}
              columns={[
                {
                  key: 't',
                  label: '',
                  render: (s) => <input type="checkbox" aria-label={`Chọn xe ${s.vin ?? s.customerName}`} checked={pick[s.id] !== undefined} onChange={(e) => toggle(s, e.target.checked)} />,
                },
                { key: 'c', label: 'Khách', render: (s) => s.customerName },
                { key: 'v', label: 'Số khung', render: (s) => <span className="mono">{s.vin ?? ''}</span> },
                { key: 'h', label: 'HĐ vay', render: (s) => s.contractNo ?? '' },
                { key: 'd', label: 'Giao xe', render: (s) => fmtDate(s.deliveredAt) },
                { key: 'r', label: 'Còn nợ', align: 'right', render: (s) => fmtMoney(s.remaining) },
                {
                  key: 'a',
                  label: 'Tiền lần này',
                  align: 'right',
                  render: (s) => (pick[s.id] !== undefined ? <MoneyInput label={`Tiền xe ${s.vin ?? s.customerName}`} value={pick[s.id]!} onChange={(v) => setPick((p) => ({ ...p, [s.id]: v }))} /> : ''),
                },
              ]}
            />
          )}
          {waiting.length > 0 && <p className="small muted">{waiting.length} xe trả góp chưa giao: giao xe xong mới ghi tiền về được.</p>}
          {big(amount) > 0n && (
            <Notice tone={diff === 0n && !over ? 'ok' : 'warn'}>
              Đã chia {fmtMoney(split.toString())} / {fmtMoney(amount)}.{' '}
              {over ? 'Có xe chia quá số còn nợ.' : diff > 0n ? `Còn ${fmtMoney(diff.toString())} chưa chia vào xe nào.` : diff < 0n ? `Chia thừa ${fmtMoney((-diff).toString())}.` : 'Khớp.'}
            </Notice>
          )}
        </div>
      )}
      <ErrorBox error={err} />
    </Modal>
  );
}

function CancelReceipt({ r, onDone }: { r: Receipt; onDone: (msg?: string) => void }) {
  const [reason, setReason] = useState('');
  const [key] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  return (
    <Modal
      title={`Hủy phiếu ${r.docNo}`}
      size="sm"
      note="Chỉ hủy phiếu ghi nhầm (sai số tiền, sai xe). Hủy xong các xe trở lại đang nợ, mã giao dịch dùng lại được cho phiếu đúng."
      onClose={() => onDone()}
      footer={
        <>
          <Button kind="ghost" onClick={() => onDone()}>
            Bỏ qua
          </Button>
          <Button
            kind="danger"
            busy={busy}
            disabled={reason.trim().length < 3}
            onClick={async () => {
              setBusy(true);
              setErr(null);
              try {
                await api(`/finance/receipts/${r.id}/cancel`, { body: { reason: reason.trim() }, idempotencyKey: key });
                onDone(`Đã hủy phiếu ${r.docNo}.`);
              } catch (e) {
                setErr(e as Error);
              } finally {
                setBusy(false);
              }
            }}
          >
            Hủy phiếu
          </Button>
        </>
      }
    >
      <KvRow req label="Lý do">
        <Input aria-label="Lý do hủy" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
      </KvRow>
      <ErrorBox error={err} />
    </Modal>
  );
}

// eslint-disable-next-line complexity -- nợ kỹ thuật W51 (docs/no-ky-thuat.md)
export function Installments() {
  const { can } = useSession();
  const sum = useApi<Summary[]>('/finance/summary');
  const [fc, setFc] = useState('');
  const sales = useApi<FinanceSale[]>('/finance/sales', { open: '1', ...(fc ? { financeCompanyId: fc } : {}) });
  const receipts = useApi<Receipt[]>('/finance/receipts', fc ? { financeCompanyId: fc } : undefined);
  const [modal, setModal] = useState<'companies' | 'receipt' | Receipt | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const reload = () => (sum.reload(), sales.reload(), receipts.reload());
  const close = (msg?: string) => {
    setModal(null);
    if (msg) setOk(msg);
    reload();
  };
  const name = useMemo(() => new Map((sum.data ?? []).map((c) => [c.id, c.name])), [sum.data]);
  const total = (sum.data ?? []).reduce((a, c) => a + big(c.owed), 0n);
  const off = (sum.data ?? []).filter((c) => c.bookBalance !== c.owed);
  return (
    <Page
      title="Công nợ trả góp"
      actions={
        <div className="row">
          {can('finance.manage') && (
            <Button kind="secondary" onClick={() => setModal('companies')}>
              Đơn vị trả góp
            </Button>
          )}
          {can('finance.collect') && <Button onClick={() => setModal('receipt')}>+ Ghi tiền về</Button>}
        </div>
      }
    >
      {modal === 'companies' && <Companies onClose={() => close()} />}
      {modal === 'receipt' && <ReceiptForm companies={(sum.data ?? []).filter((c) => c.active || big(c.owed) > 0n)} preset={fc} onDone={close} />}
      {modal && typeof modal === 'object' && <CancelReceipt r={modal} onDone={close} />}
      {ok && <Notice tone="ok">{ok}</Notice>}
      <ErrorBox error={sum.error} onRetry={sum.reload} />
      {sum.loading && !sum.data && <Loading />}
      {sum.data && sum.data.length === 0 && (
        <Notice tone="warn">Chưa có đơn vị trả góp. {can('finance.manage') ? 'Bấm "Đơn vị trả góp" để thêm (VD công ty tài chính, ngân hàng cho khách vay).' : 'Nhờ quản lý thêm.'}</Notice>
      )}
      {off.length > 0 && <Notice tone="warn">Số nợ trên sổ khác số tính từ các xe ở: {off.map((c) => c.name).join(', ')}. Báo người làm phần mềm kiểm tra.</Notice>}
      {sum.data && sum.data.length > 0 && (
        <div className="kpis">
          <button type="button" className={`kpi${fc === '' ? ' kpi-blue' : ''}`} onClick={() => setFc('')}>
            <span className="kpi-label">Tất cả đơn vị đang nợ</span>
            <span className="kpi-num">{fmtMoney(total.toString())}</span>
            <span className="kpi-sub">{(sum.data ?? []).reduce((a, c) => a + c.owedCount, 0)} xe đã giao chờ tiền về</span>
          </button>
          {sum.data.map((c) => (
            <button type="button" key={c.id} className={`kpi${fc === c.id ? ' kpi-blue' : ''}`} onClick={() => setFc(c.id)}>
              <span className="kpi-label">{c.name}</span>
              <span className="kpi-num">{fmtMoney(c.owed)}</span>
              <span className="kpi-sub">
                {c.owedCount} xe đang nợ{c.oldestDays !== null ? `, lâu nhất ${c.oldestDays} ngày` : ''}
                {c.pendingCount > 0 ? ` · ${c.pendingCount} xe chưa giao (${fmtMoney(c.pending)})` : ''}
              </span>
            </button>
          ))}
        </div>
      )}

      <div className="card stack">
        <h2>Xe trả góp chưa về đủ tiền{fc ? `: ${name.get(fc) ?? ''}` : ''}</h2>
        <ErrorBox error={sales.error} onRetry={sales.reload} />
        {sales.data && sales.data.length === 0 && <p className="muted">Không còn xe nào chờ tiền trả góp.</p>}
        {sales.data && sales.data.length > 0 && (
          <DataTable
            rows={sales.data}
            rowKey={(s) => s.id}
            onRow={(s) => navigate(`/sales/vehicles/${s.id}`)}
            columns={[
              { key: 'f', label: 'Đơn vị', render: (s) => name.get(s.financeCompanyId) ?? '' },
              { key: 'c', label: 'Khách', render: (s) => s.customerName },
              { key: 'v', label: 'Số khung', render: (s) => <span className="mono">{s.vin ?? ''}</span> },
              { key: 'h', label: 'HĐ vay', render: (s) => s.contractNo ?? '' },
              { key: 'd', label: 'Giao xe', render: (s) => (s.deliveredAt ? `${fmtDate(s.deliveredAt)} (${s.ageDays} ngày)` : <span className="muted">chưa giao</span>) },
              { key: 'a', label: 'Trả góp', align: 'right', render: (s) => fmtMoney(s.financeAmount) },
              { key: 'g', label: 'Đã về', align: 'right', render: (s) => fmtMoney(s.collected) },
              { key: 'r', label: 'Còn nợ', align: 'right', render: (s) => (s.status === 'delivered' ? <strong>{fmtMoney(s.remaining)}</strong> : <span className="muted">chờ giao xe</span>) },
            ]}
          />
        )}
      </div>

      <div className="card stack">
        <h2>Tiền đã về (so với tin nhắn ngân hàng)</h2>
        <ErrorBox error={receipts.error} onRetry={receipts.reload} />
        {receipts.data && receipts.data.length === 0 && <p className="muted">Chưa ghi lần tiền về nào.</p>}
        {receipts.data && receipts.data.length > 0 && (
          <DataTable
            rows={receipts.data}
            rowKey={(r) => r.id}
            columns={[
              { key: 'd', label: 'Ngày về', render: (r) => fmtDate(r.receivedOn) },
              { key: 'f', label: 'Đơn vị', render: (r) => r.financeCompanyName },
              { key: 'a', label: 'Số tiền', align: 'right', render: (r) => <strong className={r.cancelled ? 'muted' : ''}>{fmtMoney(r.amount)}</strong> },
              { key: 'b', label: 'Mã giao dịch', render: (r) => <span className="mono">{r.bankRef}</span> },
              { key: 't', label: 'Tài khoản', render: (r) => r.bankAccount ?? '' },
              {
                key: 'x',
                label: 'Các xe',
                render: (r) => (
                  <div className="small">
                    {r.lines.map((l) => (
                      <div key={l.vehicleSaleId}>
                        <span className="mono">{l.vin}</span> · {l.customerName}: {fmtMoney(l.amount)}
                      </div>
                    ))}
                  </div>
                ),
              },
              { key: 'n', label: 'Phiếu', render: (r) => `${r.docNo}${r.createdBy ? ` · ${r.createdBy}` : ''}` },
              {
                key: 's',
                label: '',
                render: (r) =>
                  r.cancelled ? (
                    'Đã hủy'
                  ) : r.reconciled ? (
                    'Đã khớp sao kê'
                  ) : can('finance.cancel') ? (
                    <Button kind="ghost" onClick={() => setModal(r)}>
                      Hủy
                    </Button>
                  ) : (
                    ''
                  ),
              },
            ]}
          />
        )}
      </div>
    </Page>
  );
}
