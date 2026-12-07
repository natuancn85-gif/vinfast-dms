/**
 * Chọn khách (T08, T09): tìm theo SĐT / tên / số CCCD, quét QR CCCD gắn chip (điền sẵn), hoặc tạo khách mới.
 * Không gõ lại cái CCCD đã có: quét là đủ tên, số, ngày sinh, giới tính, địa chỉ 2 cấp.
 * W25: khách mới chỉ cần Họ tên + SĐT; các ô khác (như app kiot-dvnn của anh) nằm trong "Thêm thông tin", để trống vẫn lưu.
 * Khách đã chọn: bấm "Bổ sung thông tin" để điền thêm sau.
 */
import { useEffect, useState } from 'react';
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
  subPhone?: string | null;
  email?: string | null;
  customerType?: string | null;
  companyName?: string | null;
  taxCode?: string | null;
  province?: string | null;
  ward?: string | null;
  source?: string | null;
  note?: string | null;
  /** W26: nhóm khách (như app kiot-dvnn). */
  groupName?: string | null;
  /** W29: khu vực (thay tỉnh / xã / địa chỉ). */
  area?: string | null;
  createdByName?: string | null;
  createdAt?: string;
}
/** W29: bỏ ô Tỉnh/Thành phố, Phường/Xã, Địa chỉ (anh dặn), thay bằng Khu vực. Dữ liệu cũ vẫn giữ trên máy chủ. */
// `address` không còn ô trên màn, chỉ giữ địa chỉ đọc từ căn cước (khai VinFast cần).
const EXTRA_KEYS = ['subPhone', 'email', 'customerType', 'companyName', 'taxCode', 'idNo', 'birthDate', 'gender', 'area', 'address', 'source', 'groupName', 'note'] as const;
type FormKey = 'name' | 'phone' | (typeof EXTRA_KEYS)[number];
export type CustomerDraft = Record<FormKey, string>;
type Form = CustomerDraft;
export const emptyForm = (p: Partial<Form> = {}): Form => ({ name: '', phone: '', ...(Object.fromEntries(EXTRA_KEYS.map((k) => [k, ''])) as Record<(typeof EXTRA_KEYS)[number], string>), ...p });
const formOf = (c: Customer): Form => emptyForm(Object.fromEntries((['name', 'phone', ...EXTRA_KEYS] as FormKey[]).map((k) => [k, (c as unknown as Record<string, string | null>)[k] ?? ''])));
/** Nguồn khách: gợi ý chọn nhanh, gõ khác cũng được. */
/** W29: khu vực gợi ý (gõ khác cũng được). */
const AREAS = ['TP Hòa Bình', 'Kim Bôi', 'Lương Sơn', 'Cao Phong', 'Tân Lạc', 'Lạc Sơn', 'Lạc Thủy', 'Yên Thủy', 'Đà Bắc', 'Mai Châu'];
const SOURCES = ['Khách đi ngang', 'Người quen giới thiệu', 'Facebook', 'Zalo', 'TikTok', 'Web cửa hàng', 'Khách cũ'];

/** Các ô khách hàng. Chỉ Họ tên (và SĐT khi bán xe) bắt buộc; phần còn lại gấp trong "Thêm thông tin". */
export function CustomerForm({ form, setForm, requirePhone, openExtra }: { form: Form; setForm: (f: Form) => void; requirePhone?: boolean; openExtra?: boolean }) {
  const set = (k: FormKey) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value });
  return (
    <div className="stack">
      <Field label="Họ tên *">
        <Input value={form.name} onChange={set('name')} autoFocus />
      </Field>
      <Field label={requirePhone ? 'Số điện thoại *' : 'Số điện thoại'}>
        <Input inputMode="tel" value={form.phone} onChange={set('phone')} />
      </Field>
      <div className="row">
        <div className="field">
          <span className="field-label">Giới tính</span>
          <div className="chips" role="group" aria-label="Giới tính">
            {['Nam', 'Nữ'].map((g) => (
              <button key={g} type="button" className={`chip${form.gender === g ? ' on' : ''}`} onClick={() => setForm({ ...form, gender: form.gender === g ? '' : g })}>
                {g}
              </button>
            ))}
          </div>
        </div>
        <Field label="Khu vực">
          <Input aria-label="Khu vực" list="khu-vuc" value={form.area} onChange={set('area')} placeholder="VD: TP Hòa Bình, Kim Bôi, Lương Sơn…" />
          <datalist id="khu-vuc">
            {AREAS.map((x) => (
              <option key={x} value={x} />
            ))}
          </datalist>
        </Field>
      </div>
      <details open={openExtra}>
        <summary>Thêm thông tin (không bắt buộc)</summary>
        <div className="stack" style={{ marginTop: 8 }}>
          <div className="row">
            <Field label="SĐT phụ / Zalo">
              <Input inputMode="tel" value={form.subPhone} onChange={set('subPhone')} />
            </Field>
            <Field label="Email">
              <Input type="email" value={form.email} onChange={set('email')} />
            </Field>
          </div>
          <div className="row">
            <Field label="Loại khách">
              <Select value={form.customerType} onChange={set('customerType')}>
                <option value="">Cá nhân</option>
                <option>Tổ chức</option>
              </Select>
            </Field>
            <Field label="Ngày sinh">
              <Input type="date" value={form.birthDate} onChange={set('birthDate')} />
            </Field>
          </div>
          {form.customerType === 'Tổ chức' && (
            <div className="row">
              <Field label="Tên công ty (xuất hóa đơn)">
                <Input value={form.companyName} onChange={set('companyName')} />
              </Field>
              <Field label="Mã số thuế">
                <Input value={form.taxCode} onChange={set('taxCode')} />
              </Field>
            </div>
          )}
          <Field label="Số CCCD (12 số, cần khi khai DMS)">
            <Input inputMode="numeric" value={form.idNo} onChange={set('idNo')} />
          </Field>
          <Field label="Khách biết cửa hàng qua">
            <Input list="customer-sources" value={form.source} onChange={set('source')} />
            <datalist id="customer-sources">
              {SOURCES.map((x) => (
                <option key={x} value={x} />
              ))}
            </datalist>
          </Field>
          <Field label="Nhóm khách">
            <Input list="customer-groups" value={form.groupName} onChange={set('groupName')} placeholder="VD: Khách VIP, Khách sỉ, Shipper…" />
            <datalist id="customer-groups">
              {['Khách lẻ', 'Khách VIP', 'Khách sỉ', 'Shipper', 'Nhân viên'].map((x) => (
                <option key={x} value={x} />
              ))}
            </datalist>
          </Field>
          <Field label="Ghi chú">
            <Input value={form.note} onChange={set('note')} />
          </Field>
        </div>
      </details>
    </div>
  );
}

/** Thân gửi API: bỏ ô trống khi tạo; khi sửa gửi cả ô trống (= xóa ô). */
export function customerBody(form: Form, forUpdate = false) {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(form)) {
    const t = v.trim();
    if (t || (forUpdate && k !== 'name')) out[k] = t;
  }
  return out;
}

export interface CccdScan {
  info: { idNo: string; name: string; birthDate: string | null; gender: 'Nam' | 'Nữ' | null; rawAddress: string };
  address: { full: string; needsCheck: boolean };
  existing: Customer | null;
}

export function CustomerPicker({ value, onChange, requireIdCard, requirePhone, searchOnly }: { value: Customer | null; onChange: (c: Customer | null) => void; requireIdCard?: boolean; requirePhone?: boolean; searchOnly?: boolean }) {
  const [q, setQ] = useState('');
  const [found, setFound] = useState<Customer[] | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [edit, setEdit] = useState<Form | null>(null);
  const [warn, setWarn] = useState<string | null>(null);
  const [err, setErr] = useState<Error | null>(null);
  const [busy, setBusy] = useState(false);

  const saveEdit = async () => {
    if (!value || !edit) return;
    setBusy(true);
    setErr(null);
    try {
      const c = await api<Customer>(`/customers/${value.id}`, { method: 'PATCH', body: customerBody(edit, true) });
      setEdit(null);
      onChange(c);
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };

  if (value)
    return (
      <div className="card stack">
        <div className="row">
          <div className="stack" style={{ flex: 1, gap: 2 }}>
            <strong>{value.name}</strong>
            <span className="small muted">
              {maskPhone(value.phone)}
              {value.idNo ? ` · CCCD …${value.idNo.slice(-4)}` : ''}
            </span>
          </div>
          {!edit && (
            <Button kind="ghost" onClick={() => setEdit(formOf(value))}>
              Bổ sung thông tin
            </Button>
          )}
          <Button kind="ghost" onClick={() => (setEdit(null), onChange(null))}>
            Đổi khách
          </Button>
        </div>
        {requirePhone && !value.phone && !edit && <Notice tone="warn">Bán xe cần SĐT của khách (DMS gửi mã OTP về số này): bấm Bổ sung thông tin.</Notice>}
        {edit && (
          <>
            <CustomerForm form={edit} setForm={setEdit} requirePhone={requirePhone} openExtra />
            <div className="row">
              <Button busy={busy} disabled={!edit.name.trim()} onClick={saveEdit}>
                Lưu thông tin
              </Button>
              <Button kind="ghost" onClick={() => setEdit(null)}>
                Thôi
              </Button>
            </div>
          </>
        )}
        <ErrorBox error={err} />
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
      setForm(emptyForm({ name: r.info.name, idNo: r.info.idNo, area: r.address.full, address: r.address.full, birthDate: r.info.birthDate ?? '', gender: r.info.gender ?? '' }));
    } catch (e) {
      setErr(e as Error);
    }
  };
  const create = async () => {
    if (!form) return;
    setBusy(true);
    setErr(null);
    try {
      const c = await api<Customer>('/customers', { body: customerBody(form) });
      onChange(c);
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card stack">
      {!searchOnly && <ScanInput mode="raw" continuous={false} label="Quét QR trên CCCD gắn chip" onScan={scanned} />}
      <div className="row">
        <Input placeholder="Hoặc tìm: SĐT, tên, số CCCD" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), void search())} style={{ flex: 1 }} />
        <Button kind="secondary" onClick={search} disabled={q.trim().length < 2}>
          Tìm
        </Button>
{!searchOnly && (
        <Button kind="ghost" onClick={() => setForm(emptyForm({ phone: q.match(/^\d+$/) ? q : '', name: q.match(/^\d+$/) ? '' : q }))}>
          Khách mới
        </Button>
)}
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
          <CustomerForm form={form} setForm={setForm} requirePhone={requirePhone} openExtra={!!form.idNo} />
          {requireIdCard && !form.idNo && <Notice tone="warn">Bán xe cần số CCCD (DMS bắt buộc).</Notice>}
          <Button busy={busy} disabled={!form.name.trim() || (requireIdCard && !form.idNo) || (requirePhone && !form.phone.trim())} onClick={create}>
            Lưu khách
          </Button>
        </div>
      )}
      <ErrorBox error={err} />
    </div>
  );
}

/**
 * W25 (anh góp ý lần 2): màn bán xe mở ra là gõ ngay Họ tên + SĐT, không phải quét hay tìm trước.
 * Gõ đủ SĐT mà trùng khách cũ → hiện "Dùng khách cũ". Quét CCCD để tự điền nằm phụ bên dưới.
 * Khách mới được lưu lúc bấm Chốt đơn (màn bán gọi `customerBody(draft)`).
 */
export function CustomerQuick({ value, onChange, draft, setDraft }: { value: Customer | null; onChange: (c: Customer | null) => void; draft: CustomerDraft; setDraft: (d: CustomerDraft) => void }) {
  const [old, setOld] = useState<Customer | null>(null);
  const [warn, setWarn] = useState<string | null>(null);
  const [err, setErr] = useState<Error | null>(null);
  const digits = draft.phone.replace(/\D/g, '');
  useEffect(() => {
    setOld(null);
    if (value || digits.length < 10) return;
    let live = true;
    void api<Customer[]>('/customers', { query: { q: digits } }).then(
      (r) => live && setOld(r.find((c) => (c.phone ?? '').replace(/\D/g, '').endsWith(digits.slice(-9))) ?? null),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [digits, value]);
  if (value) return <CustomerPicker value={value} onChange={onChange} requirePhone />;
  const scanned = async (qr: string) => {
    setErr(null);
    try {
      const r = await api<CccdScan>('/customers/cccd', { body: { qr } });
      if (r.existing) return onChange(r.existing);
      setWarn(r.address.needsCheck ? 'Địa chỉ cần soát lại (tên xã / tỉnh sau sáp nhập).' : null);
      setDraft({ ...draft, name: draft.name || r.info.name, idNo: r.info.idNo, area: r.address.full, address: r.address.full, birthDate: r.info.birthDate ?? '', gender: r.info.gender ?? '' });
    } catch (e) {
      setErr(e as Error);
    }
  };
  return (
    <div className="stack">
      <CustomerForm form={draft} setForm={setDraft} requirePhone />
      {old && (
        <Notice tone="info">
          SĐT này là khách cũ <strong>{old.name}</strong>.{' '}
          <Button kind="secondary" onClick={() => onChange(old)}>
            Dùng khách cũ
          </Button>
        </Notice>
      )}
      {warn && <Notice tone="warn">{warn}</Notice>}
      <details>
        <summary>Quét CCCD để tự điền / tìm khách cũ theo tên</summary>
        <div className="stack" style={{ marginTop: 8 }}>
          <ScanInput mode="raw" continuous={false} label="Quét QR trên CCCD gắn chip" onScan={scanned} />
          <CustomerPicker value={null} onChange={onChange} requirePhone searchOnly />
        </div>
      </details>
      <ErrorBox error={err} />
    </div>
  );
}
