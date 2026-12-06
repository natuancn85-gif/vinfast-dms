/**
 * Chọn khách (T08, T09): tìm theo SĐT / tên / số CCCD, quét QR CCCD gắn chip (điền sẵn), hoặc tạo khách mới.
 * Không gõ lại cái CCCD đã có: quét là đủ tên, số, ngày sinh, giới tính, địa chỉ 2 cấp.
 */
import { useState } from 'react';
import { api } from '../lib/api';
import { maskPhone } from '../lib/format';
import { ScanInput } from './ScanInput';
import { Button, ErrorBox, Field, Input, Notice, Select } from './ui';

export interface Customer {
  id: string;
  name: string;
  phone: string | null;
  idNo: string | null;
  address: string | null;
  birthDate: string | null;
  gender: 'Nam' | 'Nữ' | null;
}
interface CccdScan {
  info: { idNo: string; name: string; birthDate: string | null; gender: 'Nam' | 'Nữ' | null; rawAddress: string };
  address: { full: string; needsCheck: boolean };
  existing: Customer | null;
}

export function CustomerPicker({ value, onChange, requireIdCard }: { value: Customer | null; onChange: (c: Customer | null) => void; requireIdCard?: boolean }) {
  const [q, setQ] = useState('');
  const [found, setFound] = useState<Customer[] | null>(null);
  const [form, setForm] = useState<{ name: string; phone: string; idNo: string; address: string; birthDate: string; gender: string } | null>(null);
  const [warn, setWarn] = useState<string | null>(null);
  const [err, setErr] = useState<Error | null>(null);
  const [busy, setBusy] = useState(false);

  if (value)
    return (
      <div className="card row">
        <div className="stack" style={{ flex: 1, gap: 2 }}>
          <strong>{value.name}</strong>
          <span className="small muted">
            {maskPhone(value.phone)}
            {value.idNo ? ` · CCCD …${value.idNo.slice(-4)}` : ''}
          </span>
        </div>
        <Button kind="ghost" onClick={() => onChange(null)}>
          Đổi khách
        </Button>
      </div>
    );

  const search = async () => {
    setErr(null);
    try {
      setFound(await api<Customer[]>('/customers', { query: { q } }));
    } catch (e) {
      setErr(e as Error);
    }
  };
  const scanned = async (qr: string) => {
    setErr(null);
    try {
      const r = await api<CccdScan>('/customers/cccd', { body: { qr } });
      if (r.existing) return onChange(r.existing);
      setWarn(r.address.needsCheck ? 'Địa chỉ cần soát lại (tên xã / tỉnh sau sáp nhập).' : null);
      setForm({ name: r.info.name, phone: '', idNo: r.info.idNo, address: r.address.full, birthDate: r.info.birthDate ?? '', gender: r.info.gender ?? '' });
    } catch (e) {
      setErr(e as Error);
    }
  };
  const create = async () => {
    if (!form) return;
    setBusy(true);
    setErr(null);
    try {
      const c = await api<Customer>('/customers', {
        body: { name: form.name, phone: form.phone || undefined, idNo: form.idNo || undefined, address: form.address || undefined, birthDate: form.birthDate || undefined, gender: form.gender || undefined },
      });
      onChange(c);
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card stack">
      <ScanInput mode="raw" continuous={false} label="Quét QR trên CCCD gắn chip" onScan={scanned} />
      <div className="row">
        <Input placeholder="Hoặc tìm: SĐT, tên, số CCCD" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), void search())} style={{ flex: 1 }} />
        <Button kind="secondary" onClick={search} disabled={q.trim().length < 2}>
          Tìm
        </Button>
        <Button kind="ghost" onClick={() => setForm({ name: '', phone: q.match(/^\d+$/) ? q : '', idNo: '', address: '', birthDate: '', gender: '' })}>
          Khách mới
        </Button>
      </div>
      {found && (
        <ul className="scan-list">
          {found.map((c) => (
            <li key={c.id}>
              <span>
                <strong>{c.name}</strong> <span className="small muted">{maskPhone(c.phone)}</span>
              </span>
              <Button kind="secondary" onClick={() => onChange(c)}>
                Chọn
              </Button>
            </li>
          ))}
          {!found.length && <li className="muted">Không thấy khách. Quét CCCD hoặc bấm Khách mới.</li>}
        </ul>
      )}
      {form && (
        <div className="stack">
          {warn && <Notice tone="warn">{warn}</Notice>}
          <Field label="Họ tên">
            <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </Field>
          <Field label="Số điện thoại">
            <Input inputMode="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
          </Field>
          <Field label="Số CCCD">
            <Input inputMode="numeric" value={form.idNo} onChange={(e) => setForm({ ...form, idNo: e.target.value })} />
          </Field>
          <Field label="Địa chỉ">
            <Input value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
          </Field>
          <div className="row">
            <Input type="date" aria-label="Ngày sinh" value={form.birthDate} onChange={(e) => setForm({ ...form, birthDate: e.target.value })} style={{ width: 'auto' }} />
            <Select aria-label="Giới tính" value={form.gender} onChange={(e) => setForm({ ...form, gender: e.target.value })} style={{ width: 'auto' }}>
              <option value="">Giới tính</option>
              <option>Nam</option>
              <option>Nữ</option>
            </Select>
          </div>
          {requireIdCard && !form.idNo && <Notice tone="warn">Bán xe cần số CCCD (DMS bắt buộc).</Notice>}
          <Button busy={busy} disabled={!form.name.trim() || (requireIdCard && !form.idNo)} onClick={create}>
            Lưu khách
          </Button>
        </div>
      )}
      <ErrorBox error={err} />
    </div>
  );
}
