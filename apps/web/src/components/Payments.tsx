/** Ô nhập tiền khách trả: tiền mặt / chuyển khoản. Tiền là chuỗi số đồng (không number). */
import { Input } from './ui';

export interface PayRow {
  method: 'cash' | 'bank';
  amount: string;
  /** Mã giao dịch ngân hàng (bắt buộc với chuyển khoản, để đối chiếu sao kê). */
  ref?: string;
}
export const onlyDigits = (s: string) => s.replace(/\D/g, '').replace(/^0+(?=\d)/, '');
export const dots = (s: string) => s.replace(/\B(?=(\d{3})+(?!\d))/g, '.');

export function MoneyInput({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  return <Input inputMode="numeric" aria-label={label} placeholder="0" value={dots(value)} onChange={(e) => onChange(onlyDigits(e.target.value))} />;
}

export function PaymentsInput({ value, onChange }: { value: PayRow[]; onChange: (v: PayRow[]) => void }) {
  const get = (m: PayRow['method']) => value.find((p) => p.method === m)?.amount ?? '';
  const ref = value.find((p) => p.method === 'bank')?.ref ?? '';
  const set = (m: PayRow['method'], a: string, r?: string) =>
    onChange([...value.filter((p) => p.method !== m), ...(a && a !== '0' ? [{ method: m, amount: a, ...(m === 'bank' ? { ref: r ?? ref } : {}) }] : [])]);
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
