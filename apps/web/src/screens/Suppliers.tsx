/**
 * W39 — Nhà cung cấp (lấy từ cấu trúc KiotViet anh gửi, docs/kiotviet/CAU-TRUC.md, áp vào app đang có):
 * danh sách tìm theo mã / tên / SĐT / MST, lọc nhóm, công nợ, trạng thái; dòng tổng Nợ cần trả, Tổng mua.
 * Bấm dòng: chi tiết ngay dưới dòng (Thông tin · Nợ cần trả NCC), nút Chỉnh sửa, Thanh toán (phiếu chi trả NCC), Ngừng hoạt động.
 * Công nợ NCC đọc từ sổ tiền (nhập hàng chọn NCC ghi tăng nợ, phiếu chi trả NCC ghi giảm nợ).
 */
import { Fragment, useState } from 'react';
import { DOC_TYPES } from '@vin/shared';
import { Button, ErrorBox, Loading, Notice, Page } from '../components/ui';
import { CheckList, ChipPick, FilterGroup, ListLayout, SearchBar, matchText, usePager } from '../components/ListKit';
import { api } from '../lib/api';
import { fmtDate, fmtDateTime, fmtMoney } from '../lib/format';
import { useSession } from '../lib/session';
import { useApi } from '../lib/use-api';
import { Voucher } from './Cash';
import { SupplierForm, toForm, type Supplier } from '../components/SupplierForm';

export { SupplierForm, SupplierPick, type Supplier } from '../components/SupplierForm';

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
