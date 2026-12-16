/** Khung thêm / sửa nhà cung cấp và ô chọn NCC (W51 vòng 7, tiêu chí 4.12: tách khỏi Suppliers.tsx để Cash.tsx dùng mà không vòng import). */
import { useState } from 'react';
import { Button, ErrorBox, Input, Textarea } from './ui';
import { KvCol, KvGrid, KvRow, KvSection, Modal } from './Modal';
import { api } from '../lib/api';
import { fmtMoney } from '../lib/format';
import { useApi } from '../lib/use-api';
import { SuggestPick } from './Suggest';

export interface Supplier {
  id: string;
  code: string;
  name: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  province: string | null;
  ward: string | null;
  groupName: string | null;
  companyName: string | null;
  taxCode: string | null;
  idNo: string | null;
  note: string | null;
  active: boolean;
  branchName: string | null;
  createdByName: string | null;
  createdAt: string;
  debt: string;
  totalBought: string;
  lastAt: string | null;
}
const FIELDS = ['code', 'name', 'phone', 'email', 'address', 'province', 'ward', 'groupName', 'companyName', 'taxCode', 'idNo', 'note'] as const;
type Form = Record<(typeof FIELDS)[number], string>;
export const toForm = (s?: Supplier | null): Form => Object.fromEntries(FIELDS.map((k) => [k, (s?.[k] as string | null) ?? ''])) as Form;
const phoneOk = (v: string) => !v.trim() || /^(\+?84|0)\d{9,10}$/.test(v.replace(/[\s.]/g, ''));
const emailOk = (v: string) => !v.trim() || /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/.test(v.trim());

export function SupplierForm({ sup, groups, onClose, onSaved }: { sup: Supplier | null; groups: string[]; onClose: () => void; onSaved: (s: Supplier) => void }) {
  const [f, setF] = useState<Form>(() => toForm(sup));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const set = (k: keyof Form) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const bad = f.name.trim().length < 2 || (!f.phone.includes('*') && !phoneOk(f.phone)) || !emailOk(f.email) || (!!f.idNo.trim() && !/^\d{12}$/.test(f.idNo.trim()));
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      // W42: số đang bị che (vai trò không được xem SĐT NCC) thì không gửi lại, máy chủ giữ số cũ.
      const body = { ...f, phone: f.phone.includes('*') ? undefined : f.phone.replace(/[\s.]/g, ''), code: f.code.trim() || undefined };
      const s = await api<Supplier>(sup ? `/suppliers/${sup.id}` : '/suppliers', { method: sup ? 'PUT' : 'POST', body });
      onSaved(s);
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title={sup ? `Sửa nhà cung cấp ${sup.code}` : 'Thêm nhà cung cấp'}
      size="lg"
      note="Nhà cung cấp dùng chung mọi chi nhánh. Nhập hàng chọn NCC thì công nợ NCC tự cộng; trả tiền NCC bằng phiếu chi."
      onClose={onClose}
      footer={
        <>
          <Button kind="secondary" onClick={onClose}>
            Bỏ qua
          </Button>
          <Button busy={busy} disabled={bad} onClick={save}>
            Lưu
          </Button>
        </>
      }
    >
      <KvGrid>
        <KvCol>
          <KvRow label="Mã NCC" hint="Để trống: tự sinh NCC000001…">
            <Input aria-label="Mã NCC" placeholder="Mã tự động" value={f.code} maxLength={30} onChange={set('code')} />
          </KvRow>
          <KvRow label="Tên NCC" req>
            <Input aria-label="Tên NCC" autoFocus value={f.name} maxLength={200} onChange={set('name')} />
          </KvRow>
          <KvRow label="Điện thoại" hint={phoneOk(f.phone) ? undefined : <span className="error">Số điện thoại 10–11 số.</span>}>
            <Input aria-label="Điện thoại NCC" inputMode="tel" value={f.phone} maxLength={15} disabled={f.phone.includes('*')} title={f.phone.includes('*') ? 'Vai trò của bạn không được xem, sửa số điện thoại NCC' : ''} onChange={set('phone')} />
          </KvRow>
          <KvRow label="Email" hint={emailOk(f.email) ? undefined : <span className="error">Email chưa đúng.</span>}>
            <Input aria-label="Email NCC" type="email" value={f.email} maxLength={120} onChange={set('email')} />
          </KvRow>
          <KvRow label="Nhóm NCC" hint="Gõ nhóm mới hoặc chọn nhóm có sẵn.">
            <Input aria-label="Nhóm NCC" list="sup-groups" value={f.groupName} maxLength={80} onChange={set('groupName')} />
            <datalist id="sup-groups">
              {groups.map((g) => (
                <option key={g} value={g} />
              ))}
            </datalist>
          </KvRow>
        </KvCol>
        <KvCol>
          <KvRow label="Địa chỉ">
            <Input aria-label="Địa chỉ NCC" value={f.address} maxLength={300} onChange={set('address')} />
          </KvRow>
          <KvRow label="Khu vực">
            <Input aria-label="Tỉnh / thành phố" placeholder="Tỉnh / thành phố" value={f.province} maxLength={100} onChange={set('province')} />
          </KvRow>
          <KvRow label="Phường / xã">
            <Input aria-label="Phường / xã" value={f.ward} maxLength={100} onChange={set('ward')} />
          </KvRow>
          <KvRow label="Ghi chú">
            <Textarea aria-label="Ghi chú NCC" rows={3} value={f.note} maxLength={1000} onChange={set('note')} />
          </KvRow>
        </KvCol>
      </KvGrid>
      <KvSection title="Thông tin xuất hóa đơn">
        <KvGrid>
          <KvCol>
            <KvRow label="Tên công ty">
              <Input aria-label="Tên công ty" value={f.companyName} maxLength={200} onChange={set('companyName')} />
            </KvRow>
            <KvRow label="Mã số thuế">
              <Input aria-label="Mã số thuế" inputMode="numeric" value={f.taxCode} maxLength={20} onChange={(e) => setF({ ...f, taxCode: e.target.value.replace(/[^\d-]/g, '') })} />
            </KvRow>
          </KvCol>
          <KvCol>
            <KvRow label="Số CCCD" hint={!f.idNo.trim() || /^\d{12}$/.test(f.idNo.trim()) ? undefined : <span className="error">CCCD 12 chữ số.</span>}>
              <Input aria-label="Số CCCD NCC" inputMode="numeric" value={f.idNo} maxLength={12} onChange={(e) => setF({ ...f, idNo: e.target.value.replace(/\D/g, '') })} />
            </KvRow>
          </KvCol>
        </KvGrid>
      </KvSection>
      <ErrorBox error={err} />
    </Modal>
  );
}

/** Chọn NCC trong danh mục (đang hoạt động), có nút thêm nhanh. Dùng ở Nhập hàng ngoài và phiếu chi trả NCC. */
export function SupplierPick({ value, onChange, allowNew }: { value: string; onChange: (id: string, s: Supplier | null) => void; allowNew?: boolean }) {
  const r = useApi<Supplier[]>('/suppliers');
  const [adding, setAdding] = useState(false);
  const list = (r.data ?? []).filter((s) => s.active || s.id === value);
  return (
    <span className="kv-inline">
      {/* W52 (anh dặn): gõ mã, tên, SĐT, MST là gợi ý ngay (thay ô chọn thả xuống dài). */}
      <SuggestPick
        label="Chọn nhà cung cấp"
        placeholder="Gõ tên, mã, SĐT nhà cung cấp…"
        loading={r.loading}
        value={value}
        options={list.map((s) => ({ value: s.id, label: s.name, sub: [s.code, s.phone, Number(s.debt) > 0 ? `nợ ${fmtMoney(s.debt)}` : ''].filter(Boolean).join(' · '), keywords: [s.taxCode, s.companyName, s.groupName].filter(Boolean).join(' ') }))}
        onChange={(id) => onChange(id, list.find((s) => s.id === id) ?? null)}
        extra={allowNew ? { label: '+ Thêm nhà cung cấp mới…', onPick: () => setAdding(true) } : undefined}
      />
      {adding && (
        <SupplierForm
          sup={null}
          groups={[]}
          onClose={() => setAdding(false)}
          onSaved={(s) => {
            setAdding(false);
            r.reload();
            onChange(s.id, s);
          }}
        />
      )}
    </span>
  );
}
