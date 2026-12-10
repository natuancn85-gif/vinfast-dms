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
import { KvRow, Modal } from './Modal';
import { useApi } from '../lib/use-api';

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
  /** W39: người phụ trách (tài khoản nhân viên), Facebook. */
  ownerUserId?: string | null;
  facebook?: string | null;
  createdByName?: string | null;
  createdAt?: string;
}
/** W29: bỏ ô Tỉnh/Thành phố, Phường/Xã, Địa chỉ (anh dặn), thay bằng Khu vực. Dữ liệu cũ vẫn giữ trên máy chủ. */
// `address` không còn ô trên màn, chỉ giữ địa chỉ đọc từ căn cước (khai VinFast cần).
/** W44 vòng 3 (Gemini): ô tìm gõ 12 số (CCCD) rồi bấm Khách mới → điền vào ô CCCD, không điền nhầm vào ô Điện thoại. */
export function newFromQuery(raw: string): { phone?: string; idNo?: string; name?: string } {
  const q = raw.trim();
  if (/^\d{12}$/.test(q)) return { idNo: q };
  if (/^\+?\d{9,11}$/.test(q)) return { phone: q };
  if (/^\d+$/.test(q)) return {};
  return { name: q };
}

const EXTRA_KEYS = ['subPhone', 'email', 'customerType', 'companyName', 'taxCode', 'idNo', 'birthDate', 'gender', 'area', 'address', 'source', 'groupName', 'note', 'ownerUserId', 'facebook'] as const;
type FormKey = 'name' | 'phone' | (typeof EXTRA_KEYS)[number];
export type CustomerDraft = Record<FormKey, string>;
type Form = CustomerDraft;
export const emptyForm = (p: Partial<Form> = {}): Form => ({ name: '', phone: '', ...(Object.fromEntries(EXTRA_KEYS.map((k) => [k, ''])) as Record<(typeof EXTRA_KEYS)[number], string>), ...p });
const formOf = (c: Customer): Form => emptyForm(Object.fromEntries((['name', 'phone', ...EXTRA_KEYS] as FormKey[]).map((k) => [k, (c as unknown as Record<string, string | null>)[k] ?? ''])));
/** Nguồn khách: gợi ý chọn nhanh, gõ khác cũng được. */
/** W29: khu vực gợi ý (gõ khác cũng được). */
const AREAS = ['TP Hòa Bình', 'Kim Bôi', 'Lương Sơn', 'Cao Phong', 'Tân Lạc', 'Lạc Sơn', 'Lạc Thủy', 'Yên Thủy', 'Đà Bắc', 'Mai Châu'];
const SOURCES = ['Khách đi ngang', 'Người quen giới thiệu', 'Facebook', 'Zalo', 'TikTok', 'Web cửa hàng', 'Khách cũ'];

/**
 * Các ô khách hàng. W38 (anh dặn, như KiotViet "Thêm khách hàng"): hai cột nhãn trái / ô phải, đủ trường, không gấp.
 * Chỉ Họ tên (và SĐT khi bán xe) bắt buộc.
 */
export function CustomerForm({ form, setForm, requirePhone }: { form: Form; setForm: (f: Form) => void; requirePhone?: boolean; openExtra?: boolean }) {
  const set = (k: FormKey) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value });
  const org = form.customerType === 'Tổ chức';
  return (
    <div className="kv-grid">
      <div className="kv-col">
        <KvRow label="Mã khách hàng">
          <Input aria-label="Mã khách hàng" disabled placeholder="Mã tự động" />
        </KvRow>
        <KvRow req label="Tên khách hàng">
          <Input aria-label="Tên khách hàng" value={form.name} onChange={set('name')} autoFocus maxLength={120} />
        </KvRow>
        <KvRow req={requirePhone} label="Điện thoại">
          <Input aria-label="Điện thoại" inputMode="tel" value={form.phone} onChange={set('phone')} maxLength={14} />
        </KvRow>
        <KvRow label="SĐT phụ, Zalo">
          <Input aria-label="SĐT phụ" inputMode="tel" value={form.subPhone} onChange={set('subPhone')} maxLength={14} />
        </KvRow>
        <KvRow label="Ngày sinh">
          <Input aria-label="Ngày sinh" type="date" value={form.birthDate} onChange={set('birthDate')} />
        </KvRow>
        <KvRow label="Giới tính">
          <span className="kv-inline" role="group" aria-label="Giới tính">
            {['Nam', 'Nữ'].map((g) => (
              <label key={g} className="row">
                <input type="radio" name="kh-gioi-tinh" checked={form.gender === g} onChange={() => setForm({ ...form, gender: g })} /> {g}
              </label>
            ))}
          </span>
        </KvRow>
        <KvRow label="Số CCCD" hint="12 số, cần khi khai DMS">
          <Input aria-label="Số CCCD" inputMode="numeric" value={form.idNo} onChange={(e) => setForm({ ...form, idNo: e.target.value.replace(/\D/g, '').slice(0, 12) })} maxLength={12} />
        </KvRow>
        <KvRow label="Email">
          <Input aria-label="Email" type="email" value={form.email} onChange={set('email')} maxLength={120} />
        </KvRow>
      </div>
      <div className="kv-col">
        <KvRow label="Loại khách">
          <span className="kv-inline">
            {['Cá nhân', 'Tổ chức'].map((t) => (
              <label key={t} className="row">
                <input type="radio" name="kh-loai" checked={(form.customerType || 'Cá nhân') === t} onChange={() => setForm({ ...form, customerType: t === 'Cá nhân' ? '' : t })} /> {t}
              </label>
            ))}
          </span>
        </KvRow>
        {org && (
          <>
            <KvRow label="Tên công ty" hint="Để xuất hóa đơn">
              <Input aria-label="Tên công ty" value={form.companyName} onChange={set('companyName')} />
            </KvRow>
            <KvRow label="Mã số thuế">
              <Input aria-label="Mã số thuế" value={form.taxCode} onChange={set('taxCode')} />
            </KvRow>
          </>
        )}
        <KvRow label="Khu vực">
          <Input aria-label="Khu vực" list="khu-vuc" value={form.area} onChange={set('area')} placeholder="VD: TP Hòa Bình, Kim Bôi…" />
          <datalist id="khu-vuc">
            {AREAS.map((x) => (
              <option key={x} value={x} />
            ))}
          </datalist>
        </KvRow>
        <KvRow label="Nhóm khách">
          <Input aria-label="Nhóm khách" list="customer-groups" value={form.groupName} onChange={set('groupName')} placeholder="Khách VIP, Khách sỉ…" />
          <datalist id="customer-groups">
            {['Khách lẻ', 'Khách VIP', 'Khách sỉ', 'Shipper', 'Nhân viên'].map((x) => (
              <option key={x} value={x} />
            ))}
          </datalist>
        </KvRow>
        <KvRow label="Biết cửa hàng qua">
          <Input aria-label="Nguồn khách" list="customer-sources" value={form.source} onChange={set('source')} />
          <datalist id="customer-sources">
            {SOURCES.map((x) => (
              <option key={x} value={x} />
            ))}
          </datalist>
        </KvRow>
        <KvRow label="Người phụ trách" hint="Nhân viên chăm sóc khách này.">
          <OwnerPick value={form.ownerUserId} onChange={(v) => set('ownerUserId')({ target: { value: v } })} />
        </KvRow>
        <KvRow label="Facebook">
          <Input aria-label="Facebook khách" placeholder="Tên hoặc đường dẫn Facebook" value={form.facebook} onChange={set('facebook')} maxLength={200} />
        </KvRow>
        <KvRow label="Ghi chú">
          <Input aria-label="Ghi chú khách" value={form.note} onChange={set('note')} maxLength={500} />
        </KvRow>
      </div>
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
          <Modal
            title="Sửa thông tin khách hàng"
            onClose={() => setEdit(null)}
            footer={
              <>
                <Button kind="ghost" onClick={() => setEdit(null)}>
                  Bỏ qua
                </Button>
                <Button busy={busy} disabled={!edit.name.trim()} onClick={saveEdit}>
                  Lưu
                </Button>
              </>
            }
          >
            <CustomerForm form={edit} setForm={setEdit} requirePhone={requirePhone} />
            <ErrorBox error={err} />
          </Modal>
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
        <Button kind="ghost" onClick={() => setForm(emptyForm(newFromQuery(q)))}>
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
        <Modal
          title="Thêm khách hàng"
          onClose={() => setForm(null)}
          footer={
            <>
              <Button kind="ghost" onClick={() => setForm(null)}>
                Bỏ qua
              </Button>
              <Button busy={busy} disabled={!form.name.trim() || (requireIdCard && !form.idNo) || (requirePhone && !form.phone.trim())} onClick={create}>
                Lưu
              </Button>
            </>
          }
        >
          {warn && <Notice tone="warn">{warn}</Notice>}
          <CustomerForm form={form} setForm={setForm} requirePhone={requirePhone} />
          {requireIdCard && !form.idNo && <Notice tone="warn">Bán xe cần số CCCD (DMS bắt buộc).</Notice>}
          <ErrorBox error={err} />
        </Modal>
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

/** W39: chọn người phụ trách khách trong nhân viên đang làm ở chi nhánh. */
export function OwnerPick({ value, onChange, label = 'Người phụ trách', emptyLabel = 'Chưa giao' }: { value: string; onChange: (id: string) => void; label?: string; emptyLabel?: string }) {
  const r = useApi<{ id: string; name: string; username: string }[]>('/staff/sellers');
  return (
    <select className="input" aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{emptyLabel}</option>
      {(r.data ?? []).map((u) => (
        <option key={u.id} value={u.id}>
          {u.name} ({u.username})
        </option>
      ))}
    </select>
  );
}
