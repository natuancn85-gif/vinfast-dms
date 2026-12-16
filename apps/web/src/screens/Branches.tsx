/**
 * W51 — Cài đặt → Chi nhánh (anh dặn 16/12: "app chỉ có 2 chi nhánh cố định, không có phần tạo thêm chi nhánh nếu cần").
 * Câu hỏi chính: công ty đang có những chi nhánh nào, thêm chi nhánh mới ở đâu.
 * Thêm, sửa (tên, mã đại lý DMS, có xưởng, nộp tiền cuối ca), ngừng hoạt động / mở lại. Chỉ quyền "Chi nhánh, kho" (chủ đại lý cấp).
 * Chi nhánh mới tự có đủ kho chung của công ty; người tạo và chủ đại lý chọn được ngay, nhân viên khác phân ở Quản lý người dùng.
 */
import { Building2, ChevronRight, Wrench } from 'lucide-react';
import { useState } from 'react';
import { Button, ErrorBox, Input, Loading, Notice, Page, Select } from '../components/ui';
import { KvGrid, KvCol, KvRow, Modal } from '../components/Modal';
import { api } from '../lib/api';
import { fmtDate } from '../lib/format';
import { useSession } from '../lib/session';
import { useApi } from '../lib/use-api';

export interface BranchRow {
  id: string;
  dealerCode: string;
  name: string;
  hasWorkshop: boolean;
  cashHandoverMethod: 'cash' | 'bank';
  active: boolean;
  createdAt: string;
  users: number;
  warehouses: number;
  current: boolean;
}

export function Branches() {
  const list = useApi<BranchRow[]>('/settings/branches');
  const { reloadBranches } = useSession();
  const [edit, setEdit] = useState<BranchRow | 'new' | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const rows = list.data ?? [];
  const active = rows.filter((b) => b.active).length;
  const saved = async (msg: string) => {
    setEdit(null);
    setOk(msg);
    list.reload();
    await reloadBranches().catch(() => undefined);
  };
  return (
    <Page
      title="Chi nhánh"
      actions={
        <Button onClick={() => setEdit('new')} disabled={!list.data}>
          Thêm chi nhánh
        </Button>
      }
    >
      <ErrorBox error={list.error} onRetry={list.reload} />
      {list.loading && !list.data && <Loading />}
      {ok && <Notice tone="ok">{ok}</Notice>}
      {list.data && (
        <div className="card stack" style={{ padding: 16, maxWidth: 760 }}>
          <p className="small muted">
            {active} chi nhánh đang hoạt động{rows.length > active ? `, ${rows.length - active} đã ngừng` : ''}. Bấm một chi nhánh để sửa hoặc ngừng hoạt động.
          </p>
          <ul className="glist" aria-label="Danh sách chi nhánh">
            {rows.map((b) => (
              <li key={b.id}>
                <button type="button" className={`glist-row${b.active ? '' : ' is-off'}`} onClick={() => setEdit(b)} aria-label={`Sửa chi nhánh ${b.name}`}>
                  <span className="glist-icon" aria-hidden>
                    {b.hasWorkshop ? <Wrench size={18} strokeWidth={1.75} /> : <Building2 size={18} strokeWidth={1.75} />}
                  </span>
                  <span className="glist-main">
                    <span className="glist-title">
                      {b.name}
                      {b.current && <span className="tag tag-ok">Đang làm việc</span>}
                      {!b.active && <span className="tag tag-muted">Đã ngừng</span>}
                    </span>
                    <span className="glist-sub">
                      Mã đại lý {b.dealerCode} · {b.hasWorkshop ? 'có xưởng' : 'không xưởng'} · {b.users} người dùng
                    </span>
                  </span>
                  <ChevronRight className="glist-chev" size={18} aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {edit && <BranchForm branch={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onSaved={saved} />}
    </Page>
  );
}

const CODE_RE = /^[A-Z0-9]{4,12}$/;

export function BranchForm({ branch, onClose, onSaved }: { branch: BranchRow | null; onClose: () => void; onSaved: (msg: string) => void }) {
  const [code, setCode] = useState(branch?.dealerCode ?? '');
  const [name, setName] = useState(branch?.name ?? '');
  const [ws, setWs] = useState(branch?.hasWorkshop ?? true);
  const [cash, setCash] = useState<'cash' | 'bank'>(branch?.cashHandoverMethod ?? 'cash');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const codeUp = code.trim().toUpperCase();
  const bad = !CODE_RE.test(codeUp) || name.trim().length < 2;
  const run = async (fn: () => Promise<unknown>, msg: string) => {
    setBusy(true);
    setErr(null);
    try {
      await fn();
      onSaved(msg);
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };
  const body = { dealerCode: codeUp, name: name.trim(), hasWorkshop: ws, cashHandoverMethod: cash };
  const save = () =>
    run(
      () => api(branch ? `/settings/branches/${branch.id}` : '/settings/branches', { method: branch ? 'PUT' : 'POST', body }),
      branch ? `Đã lưu chi nhánh ${body.name}.` : `Đã thêm chi nhánh ${body.name}. Vào Quản lý người dùng để phân nhân viên làm ở chi nhánh này.`,
    );
  const toggle = () =>
    run(
      () => api(`/settings/branches/${branch!.id}/active`, { method: 'PUT', body: { active: !branch!.active } }),
      branch!.active ? `Đã ngừng hoạt động chi nhánh ${branch!.name}.` : `Đã mở lại chi nhánh ${branch!.name}.`,
    );
  return (
    <Modal
      title={branch ? `Sửa chi nhánh ${branch.name}` : 'Thêm chi nhánh'}
      note={
        branch
          ? `Tạo ngày ${fmtDate(branch.createdAt)}, ${branch.warehouses} kho. Ngừng hoạt động không xóa dữ liệu, chỉ không ai chọn được chi nhánh để làm việc.`
          : 'Chi nhánh mới tự có đủ các kho chung của công ty. Anh và các chủ đại lý chọn được ngay; nhân viên khác phân ở Quản lý người dùng.'
      }
      onClose={onClose}
      footer={
        <>
          {branch && (
            <Button kind={branch.active ? 'danger' : 'secondary'} busy={busy} disabled={branch.current && branch.active} title={branch.current && branch.active ? 'Đang làm việc ở chi nhánh này: chọn chi nhánh khác rồi mới ngừng được' : undefined} onClick={toggle} style={{ marginRight: 'auto' }}>
              {branch.active ? 'Ngừng hoạt động' : 'Mở lại'}
            </Button>
          )}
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
          <KvRow label="Tên chi nhánh" req>
            <Input aria-label="Tên chi nhánh" autoFocus value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
          </KvRow>
          <KvRow label="Mã đại lý DMS" req hint={code && !CODE_RE.test(codeUp) ? <span className="error">4–12 chữ, số (VD N64703).</span> : 'Mã đại lý trên DMS VinFast, dùng để ghép file DMS.'}>
            <Input aria-label="Mã đại lý DMS" value={code} maxLength={12} onChange={(e) => setCode(e.target.value)} style={{ textTransform: 'uppercase' }} />
          </KvRow>
        </KvCol>
        <KvCol>
          <KvRow label="Xưởng sửa chữa">
            <Select aria-label="Xưởng sửa chữa" value={ws ? 'co' : 'khong'} onChange={(e) => setWs(e.target.value === 'co')}>
              <option value="co">Có xưởng</option>
              <option value="khong">Không xưởng</option>
            </Select>
          </KvRow>
          <KvRow label="Tiền mặt cuối ca" hint="Thu ngân nộp tiền mặt cuối ca vào đâu.">
            <Select aria-label="Tiền mặt cuối ca" value={cash} onChange={(e) => setCash(e.target.value as 'cash' | 'bank')}>
              <option value="cash">Nộp quỹ tiền mặt</option>
              <option value="bank">Nộp ngân hàng</option>
            </Select>
          </KvRow>
        </KvCol>
      </KvGrid>
      <ErrorBox error={err} />
    </Modal>
  );
}
