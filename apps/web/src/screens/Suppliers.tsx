/**
 * W39 — Nhà cung cấp (lấy từ cấu trúc KiotViet anh gửi, docs/kiotviet/CAU-TRUC.md, áp vào app đang có):
 * danh sách tìm theo mã / tên / SĐT / MST, lọc nhóm, công nợ, trạng thái; dòng tổng Nợ cần trả, Tổng mua.
 * Bấm dòng: chi tiết ngay dưới dòng (Thông tin · Nợ cần trả NCC), nút Chỉnh sửa, Thanh toán (phiếu chi trả NCC), Ngừng hoạt động.
 * Công nợ NCC đọc từ sổ tiền (nhập hàng chọn NCC ghi tăng nợ, phiếu chi trả NCC ghi giảm nợ).
 */
import { Fragment, useState } from 'react';
import { DOC_TYPES } from '@vin/shared';
import { Button, ErrorBox, Input, Loading, Notice, Page, Textarea } from '../components/ui';
import { CheckList, ChipPick, FilterGroup, ListLayout, SearchBar, matchText, usePager } from '../components/ListKit';
import { KvCol, KvGrid, KvRow, KvSection, Modal } from '../components/Modal';
import { api } from '../lib/api';
import { fmtDate, fmtDateTime, fmtMoney } from '../lib/format';
import { useSession } from '../lib/session';
import { useApi } from '../lib/use-api';
import { Voucher } from './Cash';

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
const toForm = (s?: Supplier | null): Form => Object.fromEntries(FIELDS.map((k) => [k, (s?.[k] as string | null) ?? ''])) as Form;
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

interface LedgerLine {
  docNo: string;
  docType: string;
  at: string;
  amount: string;
  memo: string | null;
  branch: string;
  balance: string;
}

function Detail({ s, canEdit, canPay, onEdit, onChanged }: { s: Supplier; canEdit: boolean; canPay: boolean; onEdit: () => void; onChanged: (msg: string) => void }) {
  const [tab, setTab] = useState<'info' | 'debt'>('info');
  const led = useApi<LedgerLine[]>(tab === 'debt' ? `/suppliers/${s.id}/ledger` : null);
  const [pay, setPay] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const toggle = async () => {
    setErr(null);
    try {
      await api(`/suppliers/${s.id}`, { method: 'PUT', body: { ...toForm(s), code: s.code, active: !s.active } });
      onChanged(s.active ? `Đã ngừng hoạt động NCC ${s.code}.` : `Đã mở lại NCC ${s.code}.`);
    } catch (e) {
      setErr(e as Error);
    }
  };
  const info: [string, string | null][] = [
    ['Mã NCC', s.code],
    ['Tên NCC', s.name],
    ['Điện thoại', s.phone],
    ['Email', s.email],
    ['Nhóm NCC', s.groupName],
    ['Địa chỉ', [s.address, s.ward, s.province].filter(Boolean).join(', ') || null],
    ['Tên công ty', s.companyName],
    ['Mã số thuế', s.taxCode],
    ['Số CCCD', s.idNo],
    ['Chi nhánh tạo', s.branchName],
    ['Người tạo', s.createdByName],
    ['Ngày tạo', fmtDate(s.createdAt)],
    ['Ghi chú', s.note],
  ];
  return (
    <div className="stack">
      <div className="row">
        <ChipPick
          options={
            [
              ['info', 'Thông tin'],
              ['debt', 'Nợ cần trả NCC'],
            ] as const
          }
          value={tab}
          onChange={setTab}
        />
        <span style={{ flex: 1 }} />
        {canPay && Number(s.debt) > 0 && <Button onClick={() => setPay(true)}>Thanh toán</Button>}
        {canEdit && (
          <>
            <Button kind="secondary" onClick={onEdit}>
              Chỉnh sửa
            </Button>
            <Button kind="ghost" onClick={toggle}>
              {s.active ? 'Ngừng hoạt động' : 'Cho hoạt động lại'}
            </Button>
          </>
        )}
      </div>
      <ErrorBox error={err} />
      {tab === 'info' ? (
        <div className="kv-grid">
          {info.map(([k, v]) => (
            <div key={k} className="kv-row">
              <span className="kv-label">{k}</span>
              <span>{v || <span className="muted">—</span>}</span>
            </div>
          ))}
        </div>
      ) : (
        <>
          <ErrorBox error={led.error} onRetry={led.reload} />
          {led.loading && !led.data && <Loading />}
          {led.data && (
            <table className="table">
              <thead>
                <tr>
                  <th>Mã phiếu</th>
                  <th>Thời gian</th>
                  <th>Loại</th>
                  <th>Chi nhánh</th>
                  <th className="num">Giá trị</th>
                  <th className="num">Nợ cần trả</th>
                </tr>
              </thead>
              <tbody>
                {led.data.length === 0 && (
                  <tr>
                    <td colSpan={6} className="muted">
                      Chưa có phát sinh công nợ với NCC này.
                    </td>
                  </tr>
                )}
                {[...led.data].reverse().map((l) => (
                  <tr key={`${l.docNo}-${l.at}-${l.amount}`}>
                    <td className="mono">{l.docNo}</td>
                    <td>{fmtDateTime(l.at)}</td>
                    <td>
                      {(DOC_TYPES as Record<string, string>)[l.docType] ?? l.docType}
                      {l.memo ? <span className="small muted"> · {l.memo}</span> : null}
                    </td>
                    <td>{l.branch}</td>
                    <td className="num">{fmtMoney(l.amount)}</td>
                    <td className="num">{fmtMoney(l.balance)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
      {pay && <Voucher dir="chi" initial="supplier_pay" presetSupplierId={s.id} onClose={() => setPay(false)} onDone={() => onChanged(`Đã ghi phiếu chi trả NCC ${s.code}.`)} />}
    </div>
  );
}

export function Suppliers() {
  const { can } = useSession();
  const r = useApi<Supplier[]>('/suppliers');
  const [text, setText] = useState('');
  const [groups, setGroups] = useState<string[]>([]);
  const [debt, setDebt] = useState<'' | 'yes' | 'no'>('');
  const [st, setSt] = useState<'' | 'on' | 'off'>('on');
  const [open, setOpen] = useState<string | null>(null);
  const [form, setForm] = useState<Supplier | 'new' | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const all = r.data ?? [];
  const groupNames = [...new Set(all.map((s) => s.groupName).filter((g): g is string => !!g))];
  const rows = all.filter(
    (s) =>
      (!groups.length || groups.includes(s.groupName ?? '-')) &&
      (!debt || (debt === 'yes') === Number(s.debt) > 0) &&
      (!st || (st === 'on') === s.active) &&
      matchText(text, [s.code, s.name, s.phone, s.email, s.taxCode, s.companyName, s.groupName, s.address, s.province, s.ward, s.idNo, s.note]),
  );
  const sum = (k: 'debt' | 'totalBought') => rows.reduce((a, s) => a + BigInt(s[k] || '0'), 0n).toString();
  const { view, pager } = usePager(rows, 'nhà cung cấp', JSON.stringify([text, groups, debt, st]));
  const done = (m: string) => (setMsg(m), r.reload());
  return (
    <Page title="Nhà cung cấp">
      <ListLayout
        filters={
          <>
            <FilterGroup title="Nhóm NCC">
              <CheckList options={[['-', 'Chưa có nhóm'] as const, ...groupNames.map((g) => [g, g] as const)]} value={groups} onChange={setGroups} />
            </FilterGroup>
            <FilterGroup title="Nợ hiện tại">
              <ChipPick
                options={
                  [
                    ['', 'Tất cả'],
                    ['yes', 'Còn nợ'],
                    ['no', 'Hết nợ'],
                  ] as const
                }
                value={debt}
                onChange={setDebt}
              />
            </FilterGroup>
            <FilterGroup title="Trạng thái">
              <ChipPick
                options={
                  [
                    ['', 'Tất cả'],
                    ['on', 'Đang hoạt động'],
                    ['off', 'Ngừng'],
                  ] as const
                }
                value={st}
                onChange={setSt}
              />
            </FilterGroup>
            <Button kind="ghost" onClick={() => (setGroups([]), setDebt(''), setSt('on'), setText(''))}>
              Bỏ hết lọc
            </Button>
          </>
        }
        search={<SearchBar label="Tìm nhà cung cấp" placeholder="Mã, tên, SĐT, MST, công ty, địa chỉ…" value={text} onChange={setText} />}
        actions={can('supplier.create') && <Button onClick={() => (setMsg(null), setForm('new'))}>+ Nhà cung cấp</Button>}
      >
        {msg && <Notice tone="ok">{msg}</Notice>}
        <ErrorBox error={r.error} onRetry={r.reload} />
        {r.loading && !r.data && <Loading />}
        {r.data && (
          <div className="inv-table card">
            <table className="table">
              <thead>
                <tr>
                  <th>Mã NCC</th>
                  <th>Tên nhà cung cấp</th>
                  <th>Điện thoại</th>
                  <th>Nhóm NCC</th>
                  <th>Công ty · MST</th>
                  <th className="num">Nợ cần trả</th>
                  <th className="num">Tổng mua</th>
                  <th>Trạng thái</th>
                </tr>
              </thead>
              <tbody>
                <tr className="inv-total">
                  <td>{rows.length} NCC</td>
                  <td colSpan={4} />
                  <td className="num">{fmtMoney(sum('debt'))}</td>
                  <td className="num">{fmtMoney(sum('totalBought'))}</td>
                  <td />
                </tr>
                {view.length === 0 && (
                  <tr>
                    <td colSpan={8} className="muted">
                      Chưa có nhà cung cấp nào khớp. Bấm "+ Nhà cung cấp" để thêm.
                    </td>
                  </tr>
                )}
                {view.map((s) => (
                  <Fragment key={s.id}>
                    <tr className="clickable" aria-expanded={open === s.id} onClick={() => setOpen(open === s.id ? null : s.id)}>
                      <td className="mono">
                        <strong>{s.code}</strong>
                      </td>
                      <td>{s.name}</td>
                      <td>{s.phone ?? ''}</td>
                      <td>{s.groupName ?? ''}</td>
                      <td>{[s.companyName, s.taxCode].filter(Boolean).join(' · ')}</td>
                      <td className="num">{fmtMoney(s.debt)}</td>
                      <td className="num">{fmtMoney(s.totalBought)}</td>
                      <td>{s.active ? 'Đang hoạt động' : <span className="muted">Ngừng</span>}</td>
                    </tr>
                    {open === s.id && (
                      <tr className="row-detail">
                        <td colSpan={8}>
                          <Detail s={s} canEdit={can('supplier.update')} canPay={can('cashbook.create')} onEdit={() => setForm(s)} onChanged={done} />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
            {pager}
          </div>
        )}
      </ListLayout>
      {form && <SupplierForm sup={form === 'new' ? null : form} groups={groupNames} onClose={() => setForm(null)} onSaved={(s) => (setForm(null), done(`Đã lưu nhà cung cấp ${s.code} · ${s.name}.`))} />}
    </Page>
  );
}

/** Chọn NCC trong danh mục (đang hoạt động), có nút thêm nhanh. Dùng ở Nhập hàng ngoài và phiếu chi trả NCC. */
export function SupplierPick({ value, onChange, allowNew }: { value: string; onChange: (id: string, s: Supplier | null) => void; allowNew?: boolean }) {
  const r = useApi<Supplier[]>('/suppliers');
  const [adding, setAdding] = useState(false);
  const list = (r.data ?? []).filter((s) => s.active || s.id === value);
  return (
    <span className="kv-inline">
      <select
        className="input"
        aria-label="Chọn nhà cung cấp"
        value={value}
        onChange={(e) => {
          if (e.target.value === '+') return setAdding(true);
          onChange(e.target.value, list.find((s) => s.id === e.target.value) ?? null);
        }}
      >
        <option value="">{r.loading ? 'Đang tải…' : 'Chọn nhà cung cấp'}</option>
        {list.map((s) => (
          <option key={s.id} value={s.id}>
            {s.code} · {s.name}
            {Number(s.debt) > 0 ? ` · nợ ${fmtMoney(s.debt)}` : ''}
          </option>
        ))}
        {allowNew && <option value="+">+ Thêm nhà cung cấp mới…</option>}
      </select>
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
