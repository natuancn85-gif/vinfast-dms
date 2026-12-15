/** Ô nhập tiền khách trả: tiền mặt / chuyển khoản / trừ tiền cọc còn lại. Tiền là chuỗi số đồng (không number). */
import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { Button, Input } from './ui';
import { VietQr } from './VietQr';

export interface PayRow {
  /** `deposit` = trừ tiền cọc khách còn lại (W10): không vào két. */
  method: 'cash' | 'bank' | 'deposit';
  amount: string;
  /** Mã giao dịch ngân hàng (bắt buộc với chuyển khoản, để đối chiếu sao kê). */
  ref?: string;
  /** W26: tài khoản ngân hàng nhận tiền (Kế toán → Tài khoản ngân hàng). */
  bankAccountId?: string;
}

export interface BankAccount {
  id: string;
  bankName: string;
  accountNo: string;
  accountName: string;
  isDefault: boolean;
}

/** W26: tài khoản ngân hàng dùng được ở chi nhánh đang chọn (mặc định lên đầu). */
export function useBankAccounts() {
  const [v, setV] = useState<BankAccount[] | null>(null);
  useEffect(() => {
    let live = true;
    void api<BankAccount[]>('/bank-accounts').then(
      (r) => live && setV(Array.isArray(r) ? r : []),
      () => live && setV([]),
    );
    return () => {
      live = false;
    };
  }, []);
  return v;
}
export const onlyDigits = (s: string) => s.replace(/\D/g, '').replace(/^0+(?=\d)/, '');
/**
 * QA 14/12 vòng 5 (lỗi 9): DÁN số tiền có phần lẻ ("1.500.000,00", "500000.00 VND" từ tin nhắn ngân hàng) → bỏ phần lẻ 1–2 số cuối.
 * Trước: bỏ hết dấu rồi ghép số → 150.000.000 (gấp 100 lần), dễ thu / chi nhầm. Chỉ áp khi dán (gõ, xóa từng số vẫn như cũ).
 */
export const pastedMoney = (s: string) => onlyDigits(s.trim().replace(/[.,]\d{1,2}\s*(?:đ|₫|vnd)?$/i, ''));
/** Gắn vào ô tiền gõ tay khác (giá nhập, giá bán): dán số có phần lẻ thì bỏ phần lẻ. */
export const moneyPaste = (set: (v: string) => void) => (e: { clipboardData: DataTransfer; preventDefault: () => void }) => {
  const t = e.clipboardData.getData('text');
  if (/[.,]\d{1,2}\s*(?:đ|₫|vnd)?\s*$/i.test(t.trim())) {
    e.preventDefault();
    set(pastedMoney(t));
  }
};
export const dots = (s: string) => s.replace(/\B(?=(\d{3})+(?!\d))/g, '.');

export function MoneyInput({ value, onChange, label, disabled, title }: { value: string; onChange: (v: string) => void; label: string; disabled?: boolean; title?: string }) {
  return (
    <Input
      inputMode="numeric"
      aria-label={label}
      placeholder="0"
      value={dots(value)}
      disabled={disabled}
      title={title}
      onChange={(e) => onChange(onlyDigits(e.target.value))}
      onPaste={moneyPaste(onChange)}
    />
  );
}

/** Tiền cọc khách còn dùng được (không tính tiền đã gắn vào đơn xe chưa giao). */
function useFreeDeposit(customerId: string | null | undefined) {
  const [v, setV] = useState('0');
  useEffect(() => {
    setV('0');
    if (!customerId) return;
    let live = true;
    void api<{ freeDeposit?: string }>(`/customers/${encodeURIComponent(customerId)}`).then(
      (c) => live && setV(c.freeDeposit ?? '0'),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [customerId]);
  return v;
}

/**
 * W25/W27: một hóa đơn trả được bằng tiền mặt, chuyển khoản, hoặc cả hai; chuyển khoản được nhiều lần vào nhiều tài khoản khác nhau
 * (mỗi dòng: số tiền, tài khoản nhận, mã giao dịch). `due` (số phải thu) → nút điền nhanh và dòng tổng khách trả.
 */
export function PaymentsInput({ value, onChange, customerId, due, qrNote, tabs }: { value: PayRow[]; onChange: (v: PayRow[]) => void; customerId?: string | null; due?: string; /** W49: nội dung chuyển khoản trên mã QR. */ qrNote?: string; /** W49 (kiểu KiotViet): thẻ chọn cách trả Tiền mặt / Chuyển khoản / Nhiều cách. */ tabs?: boolean }) {
  const free = useFreeDeposit(customerId);
  const [mode, setMode] = useState<PayMode>(() => modeOf(value));
  const accounts = useBankAccounts();
  // Dòng chuyển khoản mới chưa gõ tiền (chưa vào `value`).
  const [blank, setBlank] = useState(0);
  // W23: đổi / bỏ khách thì bỏ dòng "trừ tiền cọc" của khách trước (máy chủ vẫn chặn cọc không đủ, đây để màn hình khỏi nhầm).
  const prevCustomer = useRef(customerId);
  useEffect(() => {
    if (prevCustomer.current === customerId) return;
    prevCustomer.current = customerId;
    if (value.some((p) => p.method === 'deposit')) onChange(value.filter((p) => p.method !== 'deposit'));
  }, [customerId, value, onChange]);
  const defAcc = accounts?.find((a) => a.isDefault)?.id ?? accounts?.[0]?.id ?? '';
  // QA 14/12 vòng 7 (lỗi 10): đơn lưu tạm / đổi chi nhánh còn giữ tài khoản đã ngừng dùng hoặc của chi nhánh khác: ô chọn hiện tài khoản
  // đầu danh sách nhưng số gửi đi vẫn là tài khoản cũ → máy chủ báo "tài khoản không dùng được", mã QR không hiện. Đổi về tài khoản mặc định.
  useEffect(() => {
    if (!accounts || !defAcc) return;
    const ok = new Set(accounts.map((a) => a.id));
    if (value.some((r) => r.method === 'bank' && r.bankAccountId && !ok.has(r.bankAccountId)))
      onChange(value.map((r) => (r.method === 'bank' && r.bankAccountId && !ok.has(r.bankAccountId) ? { ...r, bankAccountId: defAcc } : r)));
  }, [accounts, defAcc, value, onChange]);
  const get = (m: 'cash' | 'deposit') => value.find((p) => p.method === m)?.amount ?? '';
  const banks = value.filter((p) => p.method === 'bank');
  const emit = (cash: string, deposit: string, bank: PayRow[]) =>
    onChange([...(cash && cash !== '0' ? [{ method: 'cash' as const, amount: cash }] : []), ...(deposit && deposit !== '0' ? [{ method: 'deposit' as const, amount: deposit }] : []), ...bank]);
  const setOne = (m: 'cash' | 'deposit', a: string) => emit(m === 'cash' ? a : get('cash'), m === 'deposit' ? a : get('deposit'), banks);
  const bankRow = (amount: string, ref = '', id = defAcc): PayRow => ({ method: 'bank', amount, ref, ...(id ? { bankAccountId: id } : {}) });
  const rows: (PayRow | null)[] = [...banks, ...Array.from({ length: blank }, () => null)];
  if (!rows.length) rows.push(null);
  const setBank = (i: number, patch: Partial<PayRow>) => {
    const cur = rows[i] ?? bankRow('');
    const next = { ...cur, ...patch, method: 'bank' as const };
    if (!next.bankAccountId && defAcc) next.bankAccountId = defAcc;
    const list = rows.map((r, j) => (j === i ? next : r));
    const kept = list.filter((r): r is PayRow => !!r && !!r.amount && r.amount !== '0');
    setBlank(Math.max(0, list.length - kept.length - (kept.length === 0 ? 1 : 0)));
    emit(get('cash'), get('deposit'), kept);
  };
  const removeBank = (i: number) => {
    if (rows[i]) emit(get('cash'), get('deposit'), banks.filter((_, j) => j !== i));
    else setBlank((b) => Math.max(0, b - 1));
  };
  const paidOther = BigInt(get('cash') || '0') + BigInt(get('deposit') || '0');
  const label = (s: string, i: number) => (i === 0 ? s : `${s} ${i + 1}`);
  const show = { cash: !tabs || mode !== 'bank', bank: !tabs || mode !== 'cash', quick: !tabs || mode === 'mix' };
  const hasDue = due !== undefined && BigInt(due || '0') > 0n;
  // QA 14/12 vòng 7 (lỗi 1): số tự điền khi bấm thẻ Tiền mặt / Chuyển khoản phải đổi theo số cần trả khi quay lại sửa giỏ, bật trả góp…
  // Trước: giữ số cũ → mã QR hiện số cũ, khách chuyển thiếu / thừa; đơn ghi nợ khách hoặc thu dư mà người bán không để ý.
  const autoFilled = useRef<string | null>(null);
  const pickMode = (m: PayMode) => {
    setMode(m);
    setBlank(0);
    // Chọn một cách trả: điền luôn đủ số khách cần trả (như KiotViet), sửa lại được.
    autoFilled.current = hasDue && m !== 'mix' ? due! : null;
    if (m === 'cash') onChange(hasDue ? [{ method: 'cash', amount: due! }] : []);
    if (m === 'bank') onChange(hasDue ? [bankRow(due!, banks[0]?.ref ?? '')] : []);
  };
  useEffect(() => {
    const was = autoFilled.current;
    if (was === null || due === undefined || due === was) return;
    const only = value.length === 1 ? value[0]! : null;
    if (!only || only.method === 'deposit' || only.amount !== was) {
      autoFilled.current = null; // người bán đã sửa số: không tự đổi nữa
      return;
    }
    autoFilled.current = BigInt(due || '0') > 0n ? due : null;
    onChange(BigInt(due || '0') > 0n ? [{ ...only, amount: due }] : []);
  }, [due, value, onChange]);
  return (
    <div className="stack">
      {tabs && (
        <div className="seg pay-tabs" role="tablist" aria-label="Cách trả">
          {PAY_MODES.map(([k, t]) => (
            <button key={k} type="button" role="tab" aria-selected={mode === k} className={`seg__btn${mode === k ? ' on' : ''}`} onClick={() => pickMode(k)}>
              {t}
            </button>
          ))}
        </div>
      )}
      {show.cash && (
      <label className="field">
        <span className="field-label">Tiền mặt</span>
        <MoneyInput label="Tiền mặt" value={get('cash')} onChange={(a) => setOne('cash', a)} />
      </label>
      )}
      {show.bank && rows.map((r, i) => (
        <div key={i} className="bank-row">
          <div className="row">
            <label className="field" style={{ flex: 1 }}>
              <span className="field-label">{label('Chuyển khoản', i)}</span>
              <MoneyInput label={label('Chuyển khoản', i)} value={r?.amount ?? ''} onChange={(a) => setBank(i, { amount: a })} />
            </label>
            {(rows.length > 1 || !!r) && (
              <button type="button" className="x-btn" aria-label={`Bỏ ${label('chuyển khoản', i)}`} onClick={() => removeBank(i)}>
                ×
              </button>
            )}
          </div>
          {r && accounts && (
            <label className="field">
              <span className="field-label">{label('Tài khoản nhận', i)}</span>
              {accounts.length ? (
                <select className="input" aria-label={label('Tài khoản nhận', i)} value={r.bankAccountId ?? defAcc} onChange={(e) => setBank(i, { bankAccountId: e.target.value })}>
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.bankName} · {a.accountNo} · {a.accountName}
                    </option>
                  ))}
                </select>
              ) : (
                <span className="small muted">Chưa có tài khoản: thêm ở Kế toán → Tài khoản ngân hàng.</span>
              )}
            </label>
          )}
          {/* W49: mã QR có sẵn số tiền của dòng chuyển khoản này, khách quét là chuyển đúng tài khoản, đúng tiền. */}
          {r && accounts && BigInt(r.amount || '0') > 0n && (() => {
            const acc = accounts.find((a) => a.id === (r.bankAccountId ?? defAcc));
            return acc ? <VietQr account={acc} amount={r.amount} {...(qrNote ? { note: qrNote } : {})} /> : null;
          })()}
          {r && (
            <label className="field">
              <span className="field-label">{label('Mã giao dịch', i)} (trên điện thoại khách / sao kê)</span>
              <Input aria-label={label('Mã giao dịch', i)} placeholder="VD: FT26340123456" value={r.ref ?? ''} onChange={(e) => setBank(i, { ref: e.target.value })} />
            </label>
          )}
        </div>
      ))}
      {show.bank && banks.length > 0 && (
        <Button kind="ghost" onClick={() => setBlank((b) => b + 1)}>
          + Thêm chuyển khoản (tài khoản khác)
        </Button>
      )}
      {(BigInt(free || '0') > 0n || !!get('deposit')) && (
        <label className="field">
          <span className="field-label">Trừ tiền cọc khách còn lại (còn {dots(free)}đ)</span>
          <MoneyInput label="Trừ tiền cọc" value={get('deposit')} onChange={(a) => setOne('deposit', BigInt(a || '0') > BigInt(free || '0') ? free : a)} />
        </label>
      )}
      {show.quick && hasDue && (
        <div className="row small">
          <Button kind="ghost" onClick={() => (setBlank(0), onChange([{ method: 'cash', amount: due }]))}>
            Trả hết tiền mặt
          </Button>
          <Button kind="ghost" onClick={() => (setBlank(0), onChange([bankRow(due, banks[0]?.ref ?? '')]))}>
            Trả hết chuyển khoản
          </Button>
          {paidOther > 0n && paidOther < BigInt(due) && banks.length === 0 && (
            <Button kind="ghost" onClick={() => (setBlank(0), emit(get('cash'), get('deposit'), [bankRow((BigInt(due) - paidOther).toString())]))}>
              Phần còn lại chuyển khoản
            </Button>
          )}
        </div>
      )}
      {value.length > 1 && (
        <p className="small">
          Khách trả: <strong>{dots(sumMoney(value.map((p) => p.amount)))}đ</strong> ({value.map((p) => `${p.method === 'cash' ? 'tiền mặt' : p.method === 'bank' ? 'chuyển khoản' : 'trừ cọc'} ${dots(p.amount)}đ`).join(' + ')})
        </p>
      )}
    </div>
  );
}

type PayMode = 'cash' | 'bank' | 'mix';
const PAY_MODES: [PayMode, string][] = [
  ['cash', 'Tiền mặt'],
  ['bank', 'Chuyển khoản'],
  ['mix', 'Nhiều cách'],
];
const modeOf = (v: readonly PayRow[]): PayMode => {
  const ms = new Set(v.map((p) => p.method));
  if (ms.size > 1 || ms.has('deposit')) return 'mix';
  return ms.has('bank') ? 'bank' : 'cash';
};

/** Chuyển khoản mà chưa ghi mã giao dịch (khóa nút ghi). */
export const missingRef = (v: readonly PayRow[]) => v.some((p) => p.method === 'bank' && (p.ref ?? '').trim().length < 3);

/** Cộng tiền dạng chuỗi số nguyên (BigInt, không làm tròn). */
export const sumMoney = (xs: string[]) => xs.reduce((s, x) => s + BigInt(x || '0'), 0n).toString();
