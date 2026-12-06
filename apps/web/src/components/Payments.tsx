/** Ô nhập tiền khách trả: tiền mặt / chuyển khoản. Tiền là chuỗi số đồng (không number). */
import { Input } from './ui';

export interface PayRow {
  method: 'cash' | 'bank';
  amount: string;
}
export const onlyDigits = (s: string) => s.replace(/\D/g, '').replace(/^0+(?=\d)/, '');
export const dots = (s: string) => s.replace(/\B(?=(\d{3})+(?!\d))/g, '.');

export function MoneyInput({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  return <Input inputMode="numeric" aria-label={label} placeholder="0" value={dots(value)} onChange={(e) => onChange(onlyDigits(e.target.value))} />;
}

export function PaymentsInput({ value, onChange }: { value: PayRow[]; onChange: (v: PayRow[]) => void }) {
  const get = (m: PayRow['method']) => value.find((p) => p.method === m)?.amount ?? '';
  const set = (m: PayRow['method'], a: string) => onChange([...value.filter((p) => p.method !== m), ...(a && a !== '0' ? [{ method: m, amount: a }] : [])]);
  return (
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
  );
}

/** Cộng tiền dạng chuỗi số nguyên (BigInt, không làm tròn). */
export const sumMoney = (xs: string[]) => xs.reduce((s, x) => s + BigInt(x || '0'), 0n).toString();
