/** Thu ngân (T09): mở ca, phiếu thu nợ / chi phí / nộp ngân hàng, kết ca (nhập tiền đếm). Quản lý xem ca cả ngày. */
import { useState } from 'react';
import { Decimal, parseVnMoney } from '@vin/shared';
import { CustomerPicker, type Customer } from '../components/CustomerPicker';
import { AskApproval } from '../components/AskApproval';
import { PasteTable, type PasteResult } from '../components/PasteTable';
import { MoneyInput, useBankAccounts, type BankAccount } from '../components/Payments';
import { Button, DataTable, ErrorBox, Field, Input, Loading, Notice, Page, Select } from '../components/ui';
import { api, ApiError } from '../lib/api';
import { fmtDateTime, fmtMoney } from '../lib/format';
import { useSession } from '../lib/session';
import { KvCol, KvGrid, KvRow, Modal } from '../components/Modal';
import { SupplierPick } from '../components/SupplierForm';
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

type VoucherKind = 'debt' | 'expense' | 'deposit_bank' | 'deposit_refund' | 'supplier_pay' | 'other_in';
const VOUCHER_KINDS: { k: VoucherKind; dir: 'thu' | 'chi'; label: string }[] = [
  { k: 'debt', dir: 'thu', label: 'Thu nợ khách' },
  { k: 'other_in', dir: 'thu', label: 'Thu khác' },
  { k: 'expense', dir: 'chi', label: 'Chi phí' },
  { k: 'supplier_pay', dir: 'chi', label: 'Trả nợ nhà cung cấp' },
  { k: 'deposit_bank', dir: 'chi', label: 'Nộp tiền mặt vào ngân hàng' },
  { k: 'deposit_refund', dir: 'chi', label: 'Trả lại tiền cọc / trả trước cho khách' },
];

/**
 * Phiếu thu / phiếu chi. W38 (anh dặn, theo KiotViet): mở ra khung riêng, hai cột:
 * trái Mã phiếu (tự động), Thời gian, Loại thu/chi, Hình thức, Mã giao dịch; phải Đối tượng (khách), Người nộp / nhận, Giá trị, Lý do.
 * `dir` giới hạn loại phiếu (thu chỉ có loại thu, chi chỉ có loại chi); `onClose` có thì hiện thành khung nổi.
 */
interface CashCategory {
  id: string;
  direction: 'in' | 'out';
  name: string;
  affectPnl: boolean;
  active: boolean;
  defaultFor: string | null;
}

/** W39: chọn loại thu / chi (danh mục, cờ hạch toán KQKD), tạo nhanh loại mới ngay trong phiếu. */
function CategoryPick({ direction, kind, value, onChange }: { direction: 'in' | 'out'; kind: VoucherKind; value: string; onChange: (id: string) => void }) {
  const r = useApi<CashCategory[]>('/cash/categories');
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [pnl, setPnl] = useState(true);
  const [err, setErr] = useState<Error | null>(null);
  const list = (r.data ?? []).filter((c) => c.direction === direction && c.active);
  const def = list.find((c) => c.defaultFor === kind);
  const cur = list.find((c) => c.id === value) ?? def;
  const add = async () => {
    setErr(null);
    try {
      const c = await api<CashCategory>('/cash/categories', { body: { direction, name: name.trim(), affectPnl: pnl } });
      setAdding(false);
      setName('');
      r.reload();
      onChange(c.id);
    } catch (e) {
      setErr(e as Error);
    }
  };
  return (
    <>
      <KvRow label={direction === 'in' ? 'Loại thu' : 'Loại chi'} hint={cur ? (cur.affectPnl ? 'Hạch toán vào kết quả kinh doanh.' : 'Không hạch toán vào kết quả kinh doanh.') : undefined}>
        <select className="input" aria-label={direction === 'in' ? 'Loại thu' : 'Loại chi'} value={cur?.id ?? ''} onChange={(e) => (e.target.value === '+' ? setAdding(true) : onChange(e.target.value))}>
          {list.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
          <option value="+">+ Thêm loại {direction === 'in' ? 'thu' : 'chi'} mới…</option>
        </select>
      </KvRow>
      {adding && (
        <div className="kv-check stack">
          <span className="kv-inline">
            <Input aria-label="Tên loại mới" autoFocus placeholder={direction === 'in' ? 'VD: Thu tiền thanh lý' : 'VD: Chi tiền điện'} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
            <Button disabled={name.trim().length < 2} onClick={add}>
              Lưu loại
            </Button>
            <Button kind="ghost" onClick={() => setAdding(false)}>
              Thôi
            </Button>
          </span>
          <label className="row small">
            <input type="checkbox" checked={pnl} onChange={(e) => setPnl(e.target.checked)} /> Hạch toán vào kết quả kinh doanh
          </label>
          <ErrorBox error={err} />
        </div>
      )}
    </>
  );
}

// eslint-disable-next-line complexity -- nợ kỹ thuật W51 (docs/no-ky-thuat.md)
export function Voucher({
  onDone,
  onClose,
  dir,
  initial = dir === 'chi' ? 'expense' : 'debt',
  presetSupplierId,
}: {
  onDone: () => void;
  onClose?: () => void;
  dir?: 'thu' | 'chi';
  initial?: VoucherKind;
  presetSupplierId?: string;
}) {
  const [kind, setKind] = useState<VoucherKind>(initial);
  const [categoryId, setCategoryId] = useState('');
  const [supplierId, setSupplierId] = useState(presetSupplierId ?? '');
  const [method, setMethod] = useState<'cash' | 'bank'>('cash');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [bankRef, setBankRef] = useState('');
  // W40 (Gemini vòng 14): chi nhánh nhiều tài khoản thì chọn tài khoản nhận / chi (trống = mặc định).
  const accounts = useBankAccounts();
  const [bankAccountId, setBankAccountId] = useState('');
  const [cust, setCust] = useState<Customer | null>(null);
  const [party, setParty] = useState('');
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [now] = useState(() => new Date().toISOString());
  const kinds = VOUCHER_KINDS.filter((x) => !dir || x.dir === dir);
  const isIn = kind === 'debt' || kind === 'other_in';
  const isSup = kind === 'supplier_pay';
  const needRef = kind === 'deposit_bank' || method === 'bank';
  const needNote = kind === 'expense' || kind === 'deposit_refund' || kind === 'other_in';
  const needCust = kind === 'debt' || kind === 'deposit_refund';
  const title = dir === 'thu' ? 'Lập phiếu thu' : dir === 'chi' ? 'Lập phiếu chi' : 'Phiếu thu / chi';
  const go = async (approvalId?: string) => {
    setBusy(true);
    setErr(null);
    setOk(null);
    try {
      const r = await api<{ docNo?: string }>('/cash/vouchers', {
        body: { kind, categoryId: categoryId || undefined, supplierId: isSup ? supplierId : undefined, method: kind === 'deposit_bank' ? 'cash' : method, amount, customerId: kind === 'deposit_bank' || isSup ? undefined : cust?.id, partyName: party.trim() || undefined, note: note || undefined, bankRef: needRef ? bankRef : undefined, bankAccountId: needRef && bankAccountId ? bankAccountId : undefined, approvalId },
        idempotencyKey: key,
      });
      setOk(`Đã ghi phiếu${r?.docNo ? ` ${r.docNo}` : ''}.`);
      setAmount('');
      setNote('');
      setBankRef('');
      setCust(null);
      setParty('');
      setKey(crypto.randomUUID());
      onDone();
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };
  const save = (
    <Button
      busy={busy}
      disabled={!amount || (needCust && !cust) || (isSup && !supplierId) || (needNote && note.trim().length < 3) || (needRef && bankRef.trim().length < 3)}
      onClick={() => go()}
    >
      Lưu phiếu
    </Button>
  );
  const body = (
    <>
      <KvGrid>
        <KvCol>
          <KvRow label="Mã phiếu" hint={`Tự sinh khi lưu (${isIn ? 'PT' : kind === 'deposit_refund' ? 'HX' : 'PC'}…), dùng để tìm lại ở Sổ quỹ.`}>
            <Input aria-label="Mã phiếu" value="Mã phiếu tự động" disabled />
          </KvRow>
          <KvRow label="Thời gian">
            <Input aria-label="Thời gian" value={fmtDateTime(now)} disabled />
          </KvRow>
          <KvRow label="Kiểu phiếu" req>
            <Select value={kind} onChange={(e) => (setKind(e.target.value as VoucherKind), setCategoryId(''))} aria-label="Loại phiếu">
              {kinds.map((x) => (
                <option key={x.k} value={x.k}>
                  {x.label}
                </option>
              ))}
            </Select>
          </KvRow>
          <CategoryPick direction={isIn ? 'in' : 'out'} kind={kind} value={categoryId} onChange={setCategoryId} />
          {kind !== 'deposit_bank' && (
            <KvRow label="Hình thức" req>
              <Select value={method} onChange={(e) => setMethod(e.target.value as typeof method)} aria-label="Hình thức">
                <option value="cash">Tiền mặt</option>
                <option value="bank">Chuyển khoản</option>
              </Select>
            </KvRow>
          )}
          {needRef && accounts && accounts.length > 1 && (
            <KvRow label="Tài khoản" hint="Tài khoản ngân hàng nhận / chi khoản này.">
              <Select value={bankAccountId || (accounts.find((a) => a.isDefault)?.id ?? '')} onChange={(e) => setBankAccountId(e.target.value)} aria-label="Tài khoản ngân hàng">
                {!accounts.some((a) => a.isDefault) && <option value="">— Chọn tài khoản —</option>}
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.bankName} · {a.accountNo}
                    {a.isDefault ? ' (mặc định)' : ''}
                  </option>
                ))}
              </Select>
            </KvRow>
          )}
          {needRef && (
            <KvRow label="Mã giao dịch" req hint="Ít nhất 3 ký tự. Dùng để đối chiếu sao kê ngân hàng.">
              <Input placeholder={kind === 'deposit_bank' ? 'Mã giao dịch / số phiếu nộp tiền' : 'Mã giao dịch chuyển khoản'} aria-label="Mã giao dịch" value={bankRef} maxLength={100} onChange={(e) => setBankRef(e.target.value)} />
            </KvRow>
          )}
        </KvCol>
        <KvCol>
          {isSup && (
            <KvRow label="Nhà cung cấp" req hint="Công nợ phải trả NCC giảm theo phiếu này.">
              <SupplierPick value={supplierId} onChange={(id) => setSupplierId(id)} />
            </KvRow>
          )}
          {kind !== 'deposit_bank' && !isSup && (
            <KvRow label={isIn ? 'Khách nộp' : 'Khách nhận'} req={needCust} hint={needCust ? 'Bắt buộc: công nợ của khách được trừ / cộng theo phiếu này.' : 'Không bắt buộc với chi phí.'}>
              <CustomerPicker value={cust} onChange={setCust} />
            </KvRow>
          )}
          <KvRow label={isIn ? 'Người nộp' : kind === 'deposit_bank' ? 'Người đi nộp' : 'Người nhận'}>
            <Input
              aria-label={isIn ? 'Tên người nộp' : 'Tên người nhận'}
              placeholder={kind === 'expense' ? 'Nhà cung cấp, thợ, điện nước…' : 'Người nộp / nhận thay (không bắt buộc)'}
              value={party}
              maxLength={200}
              onChange={(e) => setParty(e.target.value)}
            />
          </KvRow>
          <KvRow label="Giá trị" req>
            <MoneyInput label="Số tiền" value={amount} onChange={setAmount} />
          </KvRow>
          <KvRow label={needNote ? 'Lý do' : 'Ghi chú'} req={needNote} hint={needNote ? 'Ít nhất 3 ký tự.' : undefined}>
            <Input placeholder={needNote ? 'Lý do chi' : 'Ghi chú'} aria-label={kind === 'expense' ? 'Lý do chi' : needNote ? 'Lý do' : 'Ghi chú'} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
          </KvRow>
        </KvCol>
      </KvGrid>
      {kind === 'expense' && <p className="small muted">Thu ngân chi quá 500.000đ trong ngày thì bấm "Xin quản lý duyệt".</p>}
      {(kind === 'deposit_bank' || kind === 'deposit_refund') && <p className="small muted">Phiếu này cần quản lý duyệt.</p>}
      <ErrorBox error={err} />
      <AskApproval error={err} onApproved={(id) => void go(id)} />
      {ok && <Notice tone="ok">{ok}</Notice>}
    </>
  );
  if (onClose)
    return (
      <Modal
        title={title}
        size="lg"
        note="Phiếu ghi vào ca thu ngân đang mở của anh/chị, vào sổ quỹ ngay khi lưu; muốn sửa phải lập phiếu điều chỉnh."
        onClose={onClose}
        footer={
          <>
            <Button kind="secondary" onClick={onClose}>
              Bỏ qua
            </Button>
            {save}
          </>
        }
      >
        {body}
      </Modal>
    );
  return (
    <div className="card stack">
      <h2>{title}</h2>
      {body}
      <div className="row">{save}</div>
    </div>
  );
}

interface ShiftPayment {
  id: string;
  direction: 'in' | 'out';
  method: 'cash' | 'bank';
  amount: string;
  source: string;
  bankRef: string | null;
  docNo: string;
  createdAt: string;
  reconciledAt: string | null;
}

/** Quản lý: các dòng thu/chi của một ca đang mở, sửa nhầm tiền mặt ↔ chuyển khoản. */
function ShiftPayments({ shiftId }: { shiftId: string }) {
  const r = useApi<ShiftPayment[]>(`/cash/shift-payments/${shiftId}`);
  const [err, setErr] = useState<Error | null>(null);
  const fix = async (p: ShiftPayment) => {
    const to = p.method === 'cash' ? 'bank' : 'cash';
    const reason = window.prompt(`Đổi ${fmtMoney(p.amount)} sang ${to === 'bank' ? 'chuyển khoản' : 'tiền mặt'}. Lý do?`);
    if (!reason?.trim()) return;
    const bankRef = to === 'bank' ? window.prompt('Mã giao dịch chuyển khoản?') : undefined;
    if (to === 'bank' && !bankRef?.trim()) return;
    setErr(null);
    try {
      await api(`/cash/payments/${p.id}/fix`, { body: { method: to, bankRef: bankRef ?? undefined, reason }, idempotencyKey: crypto.randomUUID() });
      r.reload();
    } catch (e) {
      setErr(e as Error);
    }
  };
  return (
    <div className="stack">
      <ErrorBox error={r.error ?? err} />
      {r.data && (
        <DataTable
          rows={r.data}
          rowKey={(x) => x.id}
          columns={[
            { key: 't', label: 'Giờ', render: (x) => fmtDateTime(x.createdAt) },
            { key: 'd', label: 'Phiếu', render: (x) => x.docNo },
            { key: 'm', label: 'Hình thức', render: (x) => `${x.direction === 'in' ? 'Thu' : 'Chi'} ${x.method === 'cash' ? 'tiền mặt' : 'chuyển khoản'}${x.bankRef ? ` · ${x.bankRef}` : ''}` },
            { key: 'a', label: 'Số tiền', align: 'right', render: (x) => fmtMoney(x.amount) },
            { key: 'f', label: '', render: (x) => (x.source !== 'method_fix' && !x.reconciledAt ? <Button kind="ghost" onClick={() => fix(x)}>Sửa hình thức</Button> : '') },
          ]}
        />
      )}
    </div>
  );
}

type StmtKey = 'date' | 'credit' | 'debit' | 'amount' | 'text';
interface Unreconciled {
  id: string;
  at: string;
  source: string;
  amount: string;
  bankRef: string | null;
  ageDays: number;
}

const SOURCE: Record<string, string> = {
  pos: 'Bán quầy',
  workshop: 'Lệnh xưởng',
  vehicle_sale: 'Thu tiền xe',
  vehicle_refund: 'Hoàn tiền xe',
  finance_payment: 'Tiền trả góp về',
  debt: 'Thu nợ khách',
  expense: 'Chi phí',
  deposit_bank: 'Nộp tiền mặt vào NH',
  deposit_refund: 'Trả cọc khách',
  refund: 'Trả tiền khách',
  cancel: 'Hủy phiếu',
  method_fix: 'Sửa hình thức',
};

/** Kế toán / quản lý: dán sao kê ngân hàng, PM khớp theo số tiền + mã giao dịch; còn lại là dòng cần hỏi. */
/**
 * W21: số tiền trên sao kê: "1,500,000.00" / "1.500.000,00" / "1500000.00" → "1500000". Không đọc được → null
 * (trước đây bỏ hết dấu chấm phẩy, "1,500,000.00" thành 150000000).
 */
export function stmtMoney(v?: string): string | null {
  const s = (v ?? '').trim();
  // W23: ô không phát sinh ngân hàng ghi "-" / "—" / "–": coi là 0.
  if (!s || /^[-–—]+$/.test(s)) return '0';
  const p = parseVnMoney(s) ?? parseVnMoney(s.replace(/[.,]0{1,2}$/, ''));
  return p === null ? null : p.replace(/^-0$/, '0');
}

interface Handovers {
  method: 'cash' | 'bank';
  shifts: { id: string; cashier: string; closedAt: string; amount: string; waitingDiff: boolean }[];
}

/** W40 (anh chốt 08/12/2026): tiền mặt cuối ca nộp kế toán — kế toán duyệt nộp vào quỹ tiền mặt hoặc ngân hàng theo cách của chi nhánh. */
function CashHandover() {
  const { can } = useSession();
  const r = useApi<Handovers>('/cash/handovers');
  const [refs, setRefs] = useState<Record<string, string>>({});
  const [keys] = useState(() => new Map<string, string>());
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<Error | null>(null);
  const keyOf = (id: string) => keys.get(id) ?? (keys.set(id, crypto.randomUUID()), keys.get(id)!);
  const bank = r.data?.method === 'bank';
  // W40 (Gemini vòng 6): tick nhiều ca, nộp gộp một lần (một giấy nộp, một mã).
  const [pick, setPick] = useState<string[]>([]);
  const [groupRef, setGroupRef] = useState('');
  const ready = (r.data?.shifts ?? []).filter((x) => !x.waitingDiff);
  const picked = ready.filter((x) => pick.includes(x.id));
  const pickedSum = picked.reduce((a, x) => a.plus(x.amount), new Decimal(0)).toFixed(0);
  const handMany = async () => {
    const ids = picked.map((x) => x.id).sort();
    setBusy('many');
    setErr(null);
    try {
      await api('/cash/handovers', { body: { shiftIds: ids, ...(bank ? { bankRef: groupRef.trim() } : {}) }, idempotencyKey: keyOf(ids.join(',')) });
      setPick([]);
      setGroupRef('');
      r.reload();
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(null);
    }
  };
  const hand = async (id: string) => {
    setBusy(id);
    setErr(null);
    try {
      await api(`/cash/shifts/${id}/handover`, { body: bank ? { bankRef: refs[id]?.trim() } : {}, idempotencyKey: keyOf(id) });
      r.reload();
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(null);
    }
  };
  const setMethod = async (method: string) => {
    setErr(null);
    try {
      await api('/cash/handover-method', { method: 'PUT', body: { method } });
      r.reload();
    } catch (e) {
      setErr(e as Error);
    }
  };
  if (!r.data) return <ErrorBox error={r.error} />;
  return (
    <div className="card stack">
      <h2>Tiền ca chờ nộp kế toán</h2>
      <Field label="Chi nhánh nộp tiền ca vào">
        <Select value={r.data.method} disabled={!can('approve.manager')} onChange={(e) => void setMethod(e.target.value)}>
          <option value="cash">Quỹ tiền mặt (kế toán giữ)</option>
          <option value="bank">Ngân hàng (ghi mã phiếu nộp)</option>
        </Select>
      </Field>
      <ErrorBox error={err} />
      {r.data.shifts.length === 0 ? (
        <Notice tone="ok">Các ca đã nộp đủ.</Notice>
      ) : (
        <>
        {picked.length >= 2 && (
          <div className="row">
            <span>
              Nộp gộp {picked.length} ca: <b>{fmtMoney(pickedSum)}</b>
            </span>
            {bank && <Input placeholder="Mã phiếu nộp ngân hàng" value={groupRef} maxLength={60} onChange={(e) => setGroupRef(e.target.value)} />}
            <Button busy={busy === 'many'} disabled={bank && !groupRef.trim()} onClick={() => void handMany()}>
              Đã nhận, duyệt nộp gộp
            </Button>
          </div>
        )}
        <DataTable
          rows={r.data.shifts}
          rowKey={(x) => x.id}
          columns={[
            {
              key: 'c',
              label: '',
              render: (x) =>
                x.waitingDiff ? null : (
                  <input type="checkbox" aria-label="Chọn ca" checked={pick.includes(x.id)} onChange={(e) => setPick(e.target.checked ? [...pick, x.id] : pick.filter((i) => i !== x.id))} />
                ),
            },
            { key: 'n', label: 'Người', render: (x) => x.cashier },
            { key: 'k', label: 'Kết ca', render: (x) => fmtDateTime(x.closedAt) },
            { key: 'a', label: 'Tiền mặt', align: 'right', render: (x) => fmtMoney(x.amount) },
            {
              key: 'x',
              label: '',
              render: (x) =>
                x.waitingDiff ? (
                  'Lệch tiền, chờ quản lý duyệt kết ca'
                ) : (
                  <span className="row">
                    {bank && <Input placeholder="Mã phiếu nộp ngân hàng" value={refs[x.id] ?? ''} maxLength={60} onChange={(e) => setRefs({ ...refs, [x.id]: e.target.value })} />}
                    <Button busy={busy === x.id} disabled={bank && !(refs[x.id] ?? '').trim()} onClick={() => void hand(x.id)}>
                      Đã nhận, duyệt nộp
                    </Button>
                  </span>
                ),
            },
          ]}
        />
        </>
      )}
    </div>
  );
}

function BankReconcile() {
  const pending = useApi<Unreconciled[]>('/cash/bank/unreconciled');
  // W40: chọn sao kê của tài khoản nào, để không khớp nhầm sang dòng đã ghi cho tài khoản khác.
  const accounts = useApi<BankAccount[]>('/bank-accounts');
  const [accountId, setAccountId] = useState('');
  const [rows, setRows] = useState<PasteResult<StmtKey> | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const [res, setRes] = useState<{ matched: unknown[]; unmatched: { line: number; amount: string; text: string }[] } | null>(null);
  const read = (rows?.rows ?? []).map((r) => {
    const c = r.cells;
    const [a, cr, db] = [stmtMoney(c.amount), stmtMoney(c.credit), stmtMoney(c.debit)];
    const amount = c.amount ? a : cr === null || db === null ? null : String(BigInt(cr) - BigInt(db));
    return { date: c.date, amount, text: c.text ?? '' };
  });
  const bad = read.filter((l) => l.amount === null);
  const lines = read.filter((l): l is typeof l & { amount: string } => l.amount !== null && l.amount !== '0');
  const go = async () => {
    setBusy(true);
    setErr(null);
    try {
      setRes(await api('/cash/bank/reconcile', { body: { lines, ...(accountId ? { bankAccountId: accountId } : {}) } }));
      pending.reload();
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="card stack">
      <h2>Đối chiếu sao kê ngân hàng</h2>
      {accounts.data && accounts.data.length > 1 && (
        <Field label="Sao kê của tài khoản">
          <Select value={accountId} onChange={(e) => setAccountId(e.target.value)} aria-label="Sao kê của tài khoản">
            <option value="">Mọi tài khoản</option>
            {accounts.data.map((a) => (
              <option key={a.id} value={a.id}>
                {a.bankName} {a.accountNo}
              </option>
            ))}
          </Select>
        </Field>
      )}
      <PasteTable<StmtKey>
        want={{ date: ['Ngày', 'Ngày giao dịch'], credit: ['Ghi có', 'Có', 'Số tiền ghi có'], debit: ['Ghi nợ', 'Nợ', 'Số tiền ghi nợ'], amount: ['Số tiền'], text: ['Nội dung', 'Mô tả', 'Diễn giải'] }}
        required={['text']}
        onParsed={setRows}
        hint="Trên trang ngân hàng: bôi đen cả bảng sao kê (kể cả dòng tiêu đề, có cột Nội dung và Ghi có / Ghi nợ hoặc Số tiền), bấm Ctrl+C, rồi dán vào đây."
      />
      <ErrorBox error={err} />
      {bad.length > 0 && <Notice tone="warn">{bad.length} dòng không đọc được số tiền (bỏ qua): {bad.slice(0, 3).map((l) => `"${l.text}"`).join('; ')}. Kiểm cột Số tiền / Ghi có / Ghi nợ.</Notice>}
      <Button busy={busy} disabled={!lines.length} onClick={go}>
        Khớp {lines.length} dòng sao kê
      </Button>
      {res && (
        <Notice tone={res.unmatched.length ? 'warn' : 'ok'}>
          Khớp {res.matched.length} dòng. {res.unmatched.length > 0 && `Sao kê có ${res.unmatched.length} dòng không thấy trên phần mềm: ${res.unmatched.map((u) => `${fmtMoney(u.amount)} "${u.text}"`).join('; ')}.`}
        </Notice>
      )}
      {pending.data && pending.data.length > 0 && (
        <>
          <h3>Trên phần mềm có, chưa thấy trên sao kê ({pending.data.length})</h3>
          <p className="muted small">Dòng cũ hơn 1–2 ngày mà vẫn chưa khớp: hỏi người thu, có thể khách trả tiền mặt mà ghi "chuyển khoản".</p>
          <DataTable
            rows={pending.data}
            rowKey={(x) => x.id}
            columns={[
              { key: 't', label: 'Lúc', render: (x) => fmtDateTime(x.at) },
              { key: 's', label: 'Loại', render: (x) => SOURCE[x.source] ?? x.source },
              { key: 'r', label: 'Mã giao dịch', render: (x) => x.bankRef ?? '' },
              { key: 'a', label: 'Số tiền', align: 'right', render: (x) => fmtMoney(x.amount) },
              { key: 'g', label: 'Chờ', align: 'right', render: (x) => (x.ageDays > 1 ? <span className="error">{x.ageDays} ngày</span> : `${x.ageDays} ngày`) },
            ]}
          />
        </>
      )}
    </div>
  );
}

export function Cash() {
  const { can } = useSession();
  const mine = useApi<Shift | null>('/cash/shifts/mine');
  const today = useApi<DayShift[]>(can('shift.view') ? '/cash/shifts' : null);
  const [opening, setOpening] = useState('');
  const [counted, setCounted] = useState('');
  const [note, setNote] = useState('');
  const [key, setOpenKey] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const [closed, setClosed] = useState<Shift | null>(null);
  const [openShift, setOpenShift] = useState<string | null>(null);
  const [openNote, setOpenNote] = useState('');
  const gap = err instanceof ApiError && err.code === 'SHIFT_OPENING_GAP';
  const s = mine.data;

  const open = async (approvalId?: string) => {
    setBusy(true);
    setErr(null);
    try {
      await api('/cash/shifts', { body: { openingCash: opening || '0', note: openNote.trim() || undefined, approvalId }, idempotencyKey: key });
      // W23: mở ca xong thì đổi khóa: kết ca rồi mở ca mới trên cùng trang không nhận lại ca cũ.
      setOpenKey(crypto.randomUUID());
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
          {closed.countedCash && closed.countedCash !== '0' ? ` Nộp ${fmtMoney(closed.countedCash)} tiền mặt cho kế toán.` : ''}
        </Notice>
      )}
      {!mine.loading && !s && (
        <div className="card stack">
          <h2>Mở ca</h2>
          <Field label="Tiền mặt đầu ca" hint="Thường là 0đ: tiền ca trước đã nộp kế toán. Bỏ tiền lẻ vào két thì ghi số đó, quản lý duyệt.">
            <MoneyInput label="Tiền mặt đầu ca" value={opening} onChange={setOpening} />
          </Field>
          {(gap || openNote) && (
            <Field label="Lý do mở ca có tiền" hint="Ví dụ: bỏ 500.000đ tiền lẻ vào két để thối. Quản lý sẽ thấy cảnh báo này.">
              <Input value={openNote} maxLength={300} onChange={(e) => setOpenNote(e.target.value)} />
            </Field>
          )}
          <AskApproval error={err} onApproved={(id) => void open(id)} />
          <Button busy={busy} onClick={() => open()}>
            Mở ca
          </Button>
        </div>
      )}
      {s && (
        <>
          <Notice>
            Ca mở lúc {fmtDateTime(s.openedAt)}, tiền đầu ca {fmtMoney(s.openingCash)}
            {s.expectedCash != null && `, trong két lúc này phải có ${fmtMoney(s.expectedCash)}`}.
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
              {
                key: 'x',
                label: '',
                render: (r) =>
                  r.status === 'open' && can('cashbook.cancel') ? (
                    <Button kind="ghost" onClick={() => setOpenShift(openShift === r.id ? null : r.id)}>
                      Xem dòng thu/chi
                    </Button>
                  ) : (
                    ''
                  ),
              },
            ]}
          />
          {openShift && <ShiftPayments key={openShift} shiftId={openShift} />}
        </>
      )}
      {can('shift.handover') && <CashHandover />}
      {can('cashbook.reconcile') && <BankReconcile />}
    </Page>
  );
}
