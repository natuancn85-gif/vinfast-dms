/** Ô nhập tiền khách trả: tiền mặt / chuyển khoản / trừ tiền cọc còn lại. Tiền là chuỗi số đồng (không number). */
import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { Button, Input } from './ui';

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
function useBankAccounts() {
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
export const dots = (s: string) => s.replace(/\B(?=(\d{3})+(?!\d))/g, '.');

export function MoneyInput({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  return <Input inputMode="numeric" aria-label={label} placeholder="0" value={dots(value)} onChange={(e) => onChange(onlyDigits(e.target.value))} />;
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
 * W25: một hóa đơn trả được bằng tiền mặt, chuyển khoản, hoặc cả hai. `due` (số còn phải thu) → nút điền nhanh
 * "Trả hết tiền mặt" / "Phần còn lại chuyển khoản" và dòng tổng khách trả.
 */
export function PaymentsInput({ value, onChange, customerId, due }: { value: PayRow[]; onChange: (v: PayRow[]) => void; customerId?: string | null; due?: string }) {
  const free = useFreeDeposit(customerId);
  const accounts = useBankAccounts();
  // W23: đổi / bỏ khách thì bỏ dòng "trừ tiền cọc" của khách trước (máy chủ vẫn chặn cọc không đủ, đây để màn hình khỏi nhầm).
  const prevCustomer = useRef(customerId);
  useEffect(() => {
    if (prevCustomer.current === customerId) return;
    prevCustomer.current = customerId;
    if (value.some((p) => p.method === 'deposit')) onChange(value.filter((p) => p.method !== 'deposit'));
  }, [customerId, value, onChange]);
  const get = (m: PayRow['method']) => value.find((p) => p.method === m)?.amount ?? '';
  const ref = value.find((p) => p.method === 'bank')?.ref ?? '';
  const acc = value.find((p) => p.method === 'bank')?.bankAccountId ?? accounts?.find((a) => a.isDefault)?.id ?? accounts?.[0]?.id ?? '';
  const bankExtra = (r?: string, id?: string) => ({ ref: r ?? ref, ...((id ?? acc) ? { bankAccountId: id ?? acc } : {}) });
  const set = (m: PayRow['method'], a: string, r?: string, id?: string) =>
    onChange([...value.filter((p) => p.method !== m), ...(a && a !== '0' ? [{ method: m, amount: a, ...(m === 'bank' ? bankExtra(r, id) : {}) }] : [])]);
  const hasBank = !!get('bank') && get('bank') !== '0';
  return (
    <div className="stack">
    <div className="row">
      <label className="field" style={{ flex: 1 }}>
        <span className="field-label">Tiền mặt</span>
        <MoneyInput label="Tiền mặt" value={get('cash')} onChange={(a) => set('cash', a)} />
      </label>
      <label className="field" style={{ flex: 1 }}>
        <span className="field-label">Chuyển khoản</span>
        <MoneyInput label="Chuyển khoản" value={get('bank')} onChange={(a) => set('bank', a)} />
      </label>
    </div>
      {(BigInt(free || '0') > 0n || !!get('deposit')) && (
        <label className="field">
          <span className="field-label">Trừ tiền cọc khách còn lại (còn {dots(free)}đ)</span>
          <MoneyInput label="Trừ tiền cọc" value={get('deposit')} onChange={(a) => set('deposit', BigInt(a || '0') > BigInt(free || '0') ? free : a)} />
        </label>
      )}
      {due !== undefined && BigInt(due || '0') > 0n && (
        <div className="row small">
          <Button kind="ghost" onClick={() => onChange([{ method: 'cash', amount: due }])}>
            Trả hết tiền mặt
          </Button>
          <Button kind="ghost" onClick={() => onChange([{ method: 'bank', amount: due, ...bankExtra() }])}>
            Trả hết chuyển khoản
          </Button>
          {!!get('cash') && BigInt(get('cash')) < BigInt(due) && (
            <Button kind="ghost" onClick={() => set('bank', (BigInt(due) - BigInt(get('cash')) - BigInt(get('deposit') || '0')).toString())}>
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
      {hasBank && accounts && (
        <label className="field">
          <span className="field-label">Tài khoản nhận</span>
          {accounts.length ? (
            <select className="input" aria-label="Tài khoản nhận" value={acc} onChange={(e) => set('bank', get('bank'), undefined, e.target.value)}>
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
      {hasBank && (
        <label className="field">
          <span className="field-label">Mã giao dịch chuyển khoản (trên điện thoại khách / sao kê)</span>
          <Input aria-label="Mã giao dịch" placeholder="VD: FT26340123456" value={ref} onChange={(e) => set('bank', get('bank'), e.target.value)} />
        </label>
      )}
    </div>
  );
}

/** Chuyển khoản mà chưa ghi mã giao dịch (khóa nút ghi). */
export const missingRef = (v: readonly PayRow[]) => v.some((p) => p.method === 'bank' && (p.ref ?? '').trim().length < 3);

/** Cộng tiền dạng chuỗi số nguyên (BigInt, không làm tròn). */
export const sumMoney = (xs: string[]) => xs.reduce((s, x) => s + BigInt(x || '0'), 0n).toString();
