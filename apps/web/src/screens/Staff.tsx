/**
 * W33 — Phân quyền nhân viên (anh dặn): danh sách nhân viên, vai trò (Quản lý, Kế toán, Bán hàng, Kỹ thuật, Kho…), tick bật / tắt quyền.
 * Màn chỉ giúp làm đúng (khóa ô không được bật, tự bật quyền đi kèm); luật thật kiểm ở máy chủ.
 */
import { Lock } from 'lucide-react';
import { accessHoursText, ACTION_COLS, ALL, cardKeys, dependentsOf, effectivePermissions, isPermission, OWNER_ONLY_PERMISSIONS, PERMISSION_GROUPS, PERMISSION_TREE, PERMISSIONS, permLabel, withRequires, type PermCard, type PermGroup, type Permission } from '@vin/shared';
import { Fragment, useMemo, useState } from 'react';
import { CheckList, ChipPick, FilterGroup, ListLayout, SearchBar, matchText, usePager } from '../components/ListKit';
import { Button, ErrorBox, Input, Loading, Notice, Page } from '../components/ui';
import { api } from '../lib/api';
import { fmtDateTime } from '../lib/format';
import { Link } from '../lib/router';
import { useApi } from '../lib/use-api';
import { KvCol, KvGrid, KvRow, KvSection, Modal } from '../components/Modal';

interface Meta {
  myPerms: string[];
  owner: boolean;
  branches: { id: string; name: string; dealerCode: string }[];
}
interface Role {
  id: string;
  code: string;
  name: string;
  description?: string | null;
  permissions: string[];
  users: number;
  builtIn: boolean;
  editBlock: string | null;
  assignable: boolean;
  missing: { perm: Permission; needs: Permission[] }[];
}
interface Staff {
  id: string;
  username: string;
  fullName: string;
  active: boolean;
  mustChangePassword: boolean;
  createdAt: string;
  roles: { branchId: string; branchName: string; roleId: string; roleName: string; extra?: string[] }[];
  /** W38 */
  profile?: Partial<Record<keyof Profile, string | null>>;
  perms: string[];
  isMe: boolean;
  editBlock: string | null;
  /** W41 */
  viewOthersTrans?: boolean;
  viewOthersCustomers?: boolean;
  accessHours?: Window[];
  lastSeenAt?: string | null;
}
type Window = { day: number; from: string; to: string };
/** W43: `extra` = quyền tick riêng cho nhân viên ở chi nhánh đó, ngoài quyền vai trò. */
type Assign = { branchId: string; roleId: string; extra?: string[] };
const key = (a: Assign) => `${a.branchId}|${a.roleId}|${[...(a.extra ?? [])].sort().join(',')}`;

function Tabs({ at }: { at: 'users' | 'roles' | 'log' }) {
  return (
    <div className="chips">
      {(
        [
          ['users', 'Nhân viên', '/staff'],
          ['roles', 'Vai trò, quyền', '/staff/roles'],
          ['log', 'Lịch sử thao tác', '/settings/history'],
        ] as const
      ).map(([k, l, to]) => (
        <Link key={k} to={to} className={`chip${at === k ? ' on' : ''}`}>
          {l}
        </Link>
      ))}
    </div>
  );
}

/** Bảng tick vai trò theo chi nhánh (hàng = chi nhánh, cột = vai trò). Vai trò có quyền cao hơn người làm bị khóa. */
/** W42 (R1): mỗi chi nhánh một dòng, chọn đúng một vai trò (hoặc không làm ở chi nhánh đó). */
function RoleGrid({ meta, roles, value, onChange, disabled }: { meta: Meta; roles: Role[]; value: Assign[]; onChange: (v: Assign[]) => void; disabled?: boolean }) {
  const [extraAt, setExtraAt] = useState<string | null>(null);
  const set = (branchId: string, roleId: string) => {
    const old = value.find((x) => x.branchId === branchId);
    onChange([...value.filter((x) => x.branchId !== branchId), ...(roleId ? [{ branchId, roleId, extra: old?.extra ?? [] }] : [])]);
  };
  const setExtra = (branchId: string, extra: string[]) => onChange(value.map((x) => (x.branchId === branchId ? { ...x, extra } : x)));
  const at = extraAt ? value.find((x) => x.branchId === extraAt) : undefined;
  const atRole = at ? roles.find((r) => r.id === at.roleId) : undefined;
  return (
    <div className="inv-table">
      {at && atRole && (
        <ExtraPerms
          meta={meta}
          branchName={meta.branches.find((b) => b.id === at.branchId)?.name ?? ''}
          role={atRole}
          value={at.extra ?? []}
          onSave={(v) => {
            setExtra(at.branchId, v);
            setExtraAt(null);
          }}
          onClose={() => setExtraAt(null)}
        />
      )}
      <table className="table">
        <thead>
          <tr>
            <th>Chi nhánh</th>
            <th>Vai trò</th>
            <th>Quyền riêng (ngoài vai trò)</th>
          </tr>
        </thead>
        <tbody>
          {meta.branches.map((b) => {
            const mine = value.filter((x) => x.branchId === b.id);
            const cur = mine[0]?.roleId ?? '';
            return (
              <tr key={b.id}>
                <td>{b.name}</td>
                <td>
                  <select aria-label={`Vai trò ở ${b.name}`} value={cur} disabled={disabled} onChange={(e) => set(b.id, e.target.value)}>
                    <option value="">— Không làm ở chi nhánh này —</option>
                    {roles.map((r) => (
                      <option key={r.id} value={r.id} disabled={!r.assignable && r.id !== cur} title={r.assignable ? '' : 'Vai trò có quyền bạn không được cấp'}>
                        {r.name}
                        {!r.assignable && <Lock size={14} strokeWidth={2} aria-label="Khóa" style={{ verticalAlign: -2, marginLeft: 4 }} />}
                      </option>
                    ))}
                  </select>
                  {mine.length > 1 && <span className="small muted"> Đang có {mine.length} vai trò ở chi nhánh này: lưu lại sẽ chỉ giữ một.</span>}
                </td>
                <td>
                  {cur ? (
                    <div className="stack" style={{ gap: 4 }}>
                      {(mine[0]?.extra ?? []).length > 0 && <span className="small">{(mine[0]?.extra ?? []).filter(isPermission).map(permLabel).join(', ')}</span>}
                      <span>
                        <Button kind="ghost" disabled={disabled} onClick={() => setExtraAt(b.id)}>
                          {(mine[0]?.extra ?? []).length ? `Sửa quyền riêng (${(mine[0]?.extra ?? []).length})` : '+ Tick thêm quyền'}
                        </Button>
                      </span>
                    </div>
                  ) : (
                    <span className="small muted">Chọn vai trò trước</span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** W43 (anh dặn): ngoài vai trò, tick thêm bất kỳ ô nào trong 110 ô riêng cho nhân viên này (VD thu ngân thêm "xem hàng hóa"). */
function ExtraPerms({ meta, branchName, role, value, onSave, onClose }: { meta: Meta; branchName: string; role: Role; value: string[]; onSave: (v: string[]) => void; onClose: () => void }) {
  const base = useMemo(() => effectivePermissions(role.permissions), [role.permissions]);
  const [all, setAll] = useState<string[]>(() => [...new Set([...base, ...value])]);
  const baseSet = new Set(base);
  const extra = all.filter((p) => !baseSet.has(p) && isPermission(p));
  return (
    <Modal
      title={`Quyền riêng ở ${branchName}`}
      note={`Ô đã tick sẵn và khóa là quyền của vai trò «${role.name}». Tick thêm ô nào thì chỉ nhân viên này có thêm ô đó.`}
      size="lg"
      onClose={onClose}
      footer={
        <>
          <span className="small muted" style={{ flex: 1 }}>
            Tick thêm {extra.length} ô
          </span>
          <Button kind="secondary" onClick={onClose}>
            Bỏ qua
          </Button>
          <Button onClick={() => onSave(extra.sort())}>Xong</Button>
        </>
      }
    >
      {role.permissions.includes(ALL) ? <Notice>Vai trò chủ đại lý đã toàn quyền, không cần tick thêm.</Notice> : <PermTicks meta={meta} value={all} onChange={setAll} fixed={baseSet} />}
    </Modal>
  );
}

function StaffDetail({ s, meta, roles, onDone, onEdit }: { s: Staff; meta: Meta; roles: Role[]; onDone: () => void; onEdit: () => void }) {
  const mine = s.roles.filter((r) => meta.branches.some((b) => b.id === r.branchId)).map((r) => ({ branchId: r.branchId, roleId: r.roleId, extra: r.extra ?? [] }));
  const [val, setVal] = useState<Assign[]>(mine);
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const run = async (f: () => Promise<unknown>, msg: string) => {
    setBusy(true);
    setErr(null);
    setOk(null);
    try {
      await f();
      setOk(msg);
      onDone();
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };
  const locked = !!s.editBlock;
  const changed = JSON.stringify(val.map(key).sort()) !== JSON.stringify(mine.map(key).sort());
  return (
    <div className="stack" style={{ padding: 8 }}>
      {locked && <Notice tone="warn">{s.editBlock}</Notice>}
      <div className="idt-grid">
        {(
          [
            ['Mã nhân viên', s.profile?.code],
            ['Điện thoại', s.profile?.phone],
            ['Email', s.profile?.email],
            ['Chức danh', s.profile?.title],
            ['Ngày sinh', s.profile?.birthDate],
            ['Giới tính', s.profile?.gender === 'male' ? 'Nam' : s.profile?.gender === 'female' ? 'Nữ' : ''],
            ['Ngày vào làm', s.profile?.startDate],
            ['Địa chỉ', s.profile?.address],
          ] as const
        ).map(([l, v]) => (
          <div key={l} className="idt-f">
            <span className="idt-l">{l}</span>
            <span className="idt-v">{v || <span className="muted">Chưa có</span>}</span>
          </div>
        ))}
      </div>
      {(!locked || s.isMe) && (
        <div className="row">
          <Button kind="secondary" onClick={onEdit}>
            Sửa thông tin
          </Button>
        </div>
      )}
      <strong>Vai trò ở từng chi nhánh</strong>
      <RoleGrid meta={meta} roles={roles} value={val} onChange={setVal} disabled={locked || !s.active} />
      <div className="small muted">
        Quyền đang có: {s.perms.includes(ALL) ? 'Toàn quyền (chủ đại lý)' : s.perms.filter(isPermission).map(permLabel).join(', ') || 'chưa có'}
      </div>
      <ErrorBox error={err} />
      {ok && <Notice tone="ok">{ok}</Notice>}
      {!locked && (
        <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
          <Button busy={busy} disabled={!changed || !s.active} onClick={() => run(() => api(`/staff/users/${s.id}/roles`, { method: 'PUT', body: { roles: val } }), 'Đã lưu vai trò và quyền riêng.')}>
            Lưu vai trò, quyền riêng
          </Button>
          <Button kind={s.active ? 'danger' : 'secondary'} busy={busy} onClick={() => run(() => api(`/staff/users/${s.id}/active`, { body: { active: !s.active } }), s.active ? 'Đã khóa tài khoản: nhân viên không đăng nhập được nữa.' : 'Đã mở lại tài khoản.')}>
            {s.active ? 'Khóa tài khoản (nghỉ việc)' : 'Mở lại tài khoản'}
          </Button>
          <Input aria-label="Mật khẩu tạm mới" type="password" autoComplete="new-password" placeholder="Mật khẩu tạm mới (ít nhất 10 ký tự)" value={pw} onChange={(e) => setPw(e.target.value)} style={{ maxWidth: 280 }} />
          <Button kind="secondary" busy={busy} disabled={pw.length < 8} onClick={() => run(() => api(`/staff/users/${s.id}/password`, { body: { tempPassword: pw } }).then(() => setPw('')), 'Đã đặt mật khẩu tạm: nhân viên phải đổi khi đăng nhập.')}>
            Đặt mật khẩu tạm
          </Button>
        </div>
      )}
      <ScopeBox s={s} locked={locked} onDone={onDone} />
      {(!locked || s.isMe) && <Devices userId={s.id} locked={locked && !s.isMe} />}
    </div>
  );
}

// ---------------------------------------------------------------- W41: phạm vi dữ liệu, thời gian truy cập, thiết bị

const DAYS = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];
export const hoursText = (h?: Window[]) => accessHoursText(h);

/**
 * Cờ dữ liệu như KiotViet: xem, sửa giao dịch của nhân viên khác; xem khách nhân viên khác phụ trách.
 * Thời gian truy cập: toàn thời gian hoặc khung giờ theo ngày trong tuần (ngoài giờ không đăng nhập được, phiên đang mở bị đẩy ra).
 */
function ScopeBox({ s, locked, onDone }: { s: Staff; locked: boolean; onDone: () => void }) {
  const owner = s.perms.includes(ALL);
  const [trans, setTrans] = useState(s.viewOthersTrans ?? true);
  const [cust, setCust] = useState(s.viewOthersCustomers ?? true);
  const [limited, setLimited] = useState(!!s.accessHours?.length);
  const first = s.accessHours?.[0];
  const [days, setDays] = useState<number[]>(s.accessHours?.length ? [...new Set(s.accessHours.map((w) => w.day))] : [1, 2, 3, 4, 5, 6]);
  const [from, setFrom] = useState(first?.from ?? '07:30');
  const [to, setTo] = useState(first?.to ?? '18:00');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  // Khung giờ khác nhau từng ngày (đặt qua máy khác): giữ nguyên, chỉ báo.
  const mixed = new Set((s.accessHours ?? []).map((w) => `${w.from}-${w.to}`)).size > 1;
  const hours: Window[] | null = limited ? days.map((d) => ({ day: d, from, to })) : null;
  const save = async () => {
    setBusy(true);
    setErr(null);
    setOk(null);
    try {
      await api(`/staff/users/${s.id}/scope`, { method: 'PUT', body: { viewOthersTrans: trans, viewOthersCustomers: cust, accessHours: hours } });
      setOk('Đã lưu phạm vi và thời gian truy cập.');
      onDone();
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };
  const dis = locked || owner;
  return (
    <div className="card stack" style={{ padding: 12 }}>
      <strong>Phạm vi dữ liệu, thời gian truy cập</strong>
      {owner && <span className="small muted">Chủ đại lý luôn xem hết và làm việc toàn thời gian.</span>}
      <label className="row" style={{ gap: 6 }}>
        <input type="checkbox" checked={trans} disabled={dis} onChange={(e) => setTrans(e.target.checked)} />
        Xem hóa đơn, giao dịch của nhân viên khác <span className="small muted">(tắt: chỉ thấy hóa đơn mình tạo)</span>
      </label>
      <label className="row" style={{ gap: 6 }}>
        <input type="checkbox" checked={cust} disabled={dis} onChange={(e) => setCust(e.target.checked)} />
        Xem khách hàng nhân viên khác phụ trách <span className="small muted">(tắt: chỉ thấy khách mình phụ trách hoặc chưa ai phụ trách)</span>
      </label>
      <div className="row" style={{ gap: 12, flexWrap: 'wrap' }}>
        <span>Thời gian truy cập:</span>
        <label className="row" style={{ gap: 4 }}>
          <input type="radio" name={`h-${s.id}`} checked={!limited} disabled={dis} onChange={() => setLimited(false)} /> Toàn thời gian
        </label>
        <label className="row" style={{ gap: 4 }}>
          <input type="radio" name={`h-${s.id}`} checked={limited} disabled={dis} onChange={() => setLimited(true)} /> Theo khung giờ
        </label>
      </div>
      {limited && (
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          {DAY_ORDER.map((d) => (
            <label key={d} className="row" style={{ gap: 4 }}>
              <input type="checkbox" checked={days.includes(d)} disabled={dis} onChange={(e) => setDays(e.target.checked ? [...days, d] : days.filter((x) => x !== d))} />
              {DAYS[d]}
            </label>
          ))}
          <span>từ</span>
          <Input aria-label="Giờ bắt đầu" type="time" value={from} disabled={dis} onChange={(e) => setFrom(e.target.value)} style={{ width: 120 }} />
          <span>đến</span>
          <Input aria-label="Giờ kết thúc" type="time" value={to} disabled={dis} onChange={(e) => setTo(e.target.value)} style={{ width: 120 }} />
          {mixed && <span className="small muted">Đang đặt: {hoursText(s.accessHours)}. Lưu sẽ dùng một khung giờ cho các ngày đã tick.</span>}
        </div>
      )}
      <ErrorBox error={err} />
      {ok && <Notice tone="ok">{ok}</Notice>}
      {!dis && (
        <div className="row">
          <Button busy={busy} disabled={limited && (!days.length || from === to)} onClick={save}>
            Lưu phạm vi
          </Button>
        </div>
      )}
    </div>
  );
}

interface Session {
  id: string;
  ip: string | null;
  userAgent: string | null;
  createdAt: string;
  lastSeenAt: string;
  revokedAt: string | null;
  revokedBy: string | null;
}
const device = (ua: string | null) => {
  if (!ua) return 'Không rõ';
  const os = /iPhone|iPad/.test(ua) ? 'iPhone/iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS X|Macintosh/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : '';
  const br = /Edg\//.test(ua) ? 'Edge' : /CocCoc/.test(ua) ? 'Cốc Cốc' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : '';
  return [br, os].filter(Boolean).join(' / ') || ua.slice(0, 40);
};

/** Thiết bị đăng nhập: máy nào, IP, lần cuối dùng; đăng xuất từ xa một máy hoặc tất cả. */
function Devices({ userId, locked }: { userId: string; locked: boolean }) {
  const [show, setShow] = useState(false);
  const list = useApi<Session[]>(show ? `/staff/users/${userId}/sessions` : null);
  const [err, setErr] = useState<Error | null>(null);
  const revoke = async (sessionId?: string) => {
    setErr(null);
    try {
      await api(`/staff/users/${userId}/sessions/revoke`, { body: sessionId ? { sessionId } : {} });
      list.reload();
    } catch (e) {
      setErr(e as Error);
    }
  };
  if (!show)
    return (
      <div className="row">
        <Button kind="secondary" onClick={() => setShow(true)}>
          Thiết bị đăng nhập
        </Button>
      </div>
    );
  const open = (list.data ?? []).filter((x) => !x.revokedAt);
  return (
    <div className="card stack" style={{ padding: 12 }}>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <strong>Thiết bị đăng nhập</strong>
        {!locked && open.length > 0 && (
          <Button kind="danger" onClick={() => revoke()}>
            Đăng xuất mọi thiết bị
          </Button>
        )}
      </div>
      <ErrorBox error={err ?? list.error} onRetry={list.reload} />
      {list.loading && !list.data && <Loading />}
      {list.data && !list.data.length && <span className="muted">Chưa đăng nhập lần nào.</span>}
      {list.data && list.data.length > 0 && (
        <table className="table">
          <thead>
            <tr>
              <th>Thiết bị</th>
              <th>Địa chỉ IP</th>
              <th>Đăng nhập lúc</th>
              <th>Dùng lần cuối</th>
              <th>Trạng thái</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {list.data.map((x) => (
              <tr key={x.id}>
                <td>{device(x.userAgent)}</td>
                <td className="mono small">{x.ip ?? ''}</td>
                <td>{fmtDateTime(x.createdAt)}</td>
                <td>{fmtDateTime(x.lastSeenAt)}</td>
                <td className="small">{x.revokedAt ? <span className="muted">Đã đăng xuất ({x.revokedBy})</span> : <span className="tag tag-ok">Đang đăng nhập</span>}</td>
                <td>
                  {!x.revokedAt && !locked && (
                    <Button kind="secondary" onClick={() => revoke(x.id)}>
                      Đăng xuất
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

interface Profile {
  code?: string | null;
  phone: string;
  email: string;
  birthDate: string;
  gender: string;
  address: string;
  title: string;
  startDate: string;
  note: string;
}
const emptyProfile = (p?: Partial<Record<keyof Profile, string | null>>): Profile => ({
  code: p?.code ?? null,
  phone: p?.phone ?? '',
  email: p?.email ?? '',
  birthDate: p?.birthDate ?? '',
  gender: p?.gender ?? '',
  address: p?.address ?? '',
  title: p?.title ?? '',
  startDate: p?.startDate ?? '',
  note: p?.note ?? '',
});
const profileBody = (p: Profile) => ({ phone: p.phone.trim(), email: p.email.trim(), birthDate: p.birthDate, gender: p.gender as 'male' | 'female' | '', address: p.address.trim(), title: p.title.trim(), startDate: p.startDate, note: p.note.trim() });
const phoneOk = (x: string) => !x.trim() || /^(\+?84|0)\d{9,10}$/.test(x.replace(/\s/g, ''));
const emailOk = (x: string) => !x.trim() || /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/.test(x.trim());

/** Ô hồ sơ nhân viên (dùng cho Thêm mới và Sửa). */
function ProfileFields({ p, set }: { p: Profile; set: (p: Profile) => void }) {
  return (
    <KvGrid>
      <KvCol>
        <KvRow label="Số điện thoại" hint={phoneOk(p.phone) ? undefined : <span className="warn-text">Số điện thoại 10–11 số</span>}>
          <Input aria-label="Số điện thoại" inputMode="tel" value={p.phone} maxLength={14} onChange={(e) => set({ ...p, phone: e.target.value.replace(/[^\d+]/g, '') })} />
        </KvRow>
        <KvRow label="Email" hint={emailOk(p.email) ? undefined : <span className="warn-text">Email chưa đúng</span>}>
          <Input aria-label="Email" type="email" value={p.email} maxLength={120} onChange={(e) => set({ ...p, email: e.target.value })} />
        </KvRow>
        <KvRow label="Ngày sinh">
          <Input aria-label="Ngày sinh" type="date" value={p.birthDate} onChange={(e) => set({ ...p, birthDate: e.target.value })} />
        </KvRow>
        <KvRow label="Giới tính">
          <span className="kv-inline">
            {(
              [
                ['male', 'Nam'],
                ['female', 'Nữ'],
              ] as const
            ).map(([v, l]) => (
              <label key={v} className="row">
                <input type="radio" name="gioi-tinh" checked={p.gender === v} onChange={() => set({ ...p, gender: v })} /> {l}
              </label>
            ))}
          </span>
        </KvRow>
      </KvCol>
      <KvCol>
        <KvRow label="Chức danh">
          <Input aria-label="Chức danh" list="chuc-danh" placeholder="VD: Kế toán, Thủ kho" value={p.title} maxLength={80} onChange={(e) => set({ ...p, title: e.target.value })} />
          <datalist id="chuc-danh">
            {['Quản lý cửa hàng', 'Kế toán', 'Thu ngân', 'Tư vấn bán hàng', 'Cố vấn dịch vụ', 'Kỹ thuật viên', 'Thủ kho'].map((x) => (
              <option key={x} value={x} />
            ))}
          </datalist>
        </KvRow>
        <KvRow label="Ngày vào làm">
          <Input aria-label="Ngày vào làm" type="date" value={p.startDate} onChange={(e) => set({ ...p, startDate: e.target.value })} />
        </KvRow>
        <KvRow label="Địa chỉ">
          <Input aria-label="Địa chỉ" value={p.address} maxLength={300} onChange={(e) => set({ ...p, address: e.target.value })} />
        </KvRow>
        <KvRow label="Ghi chú">
          <Input aria-label="Ghi chú nhân viên" value={p.note} maxLength={500} onChange={(e) => set({ ...p, note: e.target.value })} />
        </KvRow>
      </KvCol>
    </KvGrid>
  );
}

/** W38 (anh dặn, như KiotViet "Thêm mới nhân viên"): khung riêng: thông tin, tài khoản đăng nhập, vai trò từng chi nhánh. */
function NewStaff({ meta, roles, onDone, onClose }: { meta: Meta; roles: Role[]; onDone: () => void; onClose: () => void }) {
  const [fullName, setFullName] = useState('');
  const [username, setUsername] = useState('');
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [p, setP] = useState<Profile>(emptyProfile());
  const [val, setVal] = useState<Assign[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      await api('/staff/users', { body: { fullName, username, tempPassword: pw, roles: val, profile: profileBody(p) } });
      onDone();
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };
  const ok = fullName.trim().length >= 2 && username.length >= 3 && pw.length >= 8 && pw === pw2 && val.length > 0 && phoneOk(p.phone) && emailOk(p.email);
  return (
    <Modal
      title="Thêm mới nhân viên"
      size="lg"
      note="Mã nhân viên tự cấp (NV…). Mật khẩu tạm do anh / chị tự gõ rồi đưa nhân viên; nhân viên phải đổi khi đăng nhập lần đầu. Chỉ giao được vai trò không cao hơn quyền của mình."
      onClose={onClose}
      footer={
        <>
          <Button kind="ghost" onClick={onClose}>
            Bỏ qua
          </Button>
          <Button busy={busy} disabled={!ok} onClick={save}>
            Lưu
          </Button>
        </>
      }
    >
      <KvSection title="Thông tin nhân viên">
        <KvGrid>
          <KvCol>
            <KvRow label="Mã nhân viên">
              <Input aria-label="Mã nhân viên" disabled placeholder="Mã tự động" />
            </KvRow>
            <KvRow req label="Tên nhân viên">
              <Input aria-label="Tên nhân viên" autoFocus value={fullName} maxLength={120} onChange={(e) => setFullName(e.target.value)} />
            </KvRow>
          </KvCol>
          <KvCol>
            <span />
          </KvCol>
        </KvGrid>
        <ProfileFields p={p} set={setP} />
      </KvSection>
      <KvSection title="Tài khoản đăng nhập">
        <KvGrid>
          <KvCol>
            <KvRow req label="Tên đăng nhập" hint="Chữ không dấu, số, dấu chấm. VD: lan.kho">
              <Input aria-label="Tên đăng nhập" value={username} maxLength={40} autoComplete="off" onChange={(e) => setUsername(e.target.value.toLowerCase().replace(/\s/g, ''))} />
            </KvRow>
          </KvCol>
          <KvCol>
            <KvRow req label="Mật khẩu tạm" hint="Ít nhất 10 ký tự, không dùng mật khẩu phổ biến">
              <Input aria-label="Mật khẩu tạm" type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} />
            </KvRow>
            <KvRow req label="Gõ lại mật khẩu" hint={pw2 && pw !== pw2 ? <span className="warn-text">Hai lần gõ chưa giống nhau</span> : undefined}>
              <Input aria-label="Gõ lại mật khẩu" type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} />
            </KvRow>
          </KvCol>
        </KvGrid>
      </KvSection>
      <KvSection title="Chi nhánh làm việc, vai trò (tick ít nhất một)">
        <RoleGrid meta={meta} roles={roles} value={val} onChange={setVal} />
      </KvSection>
      <ErrorBox error={err} />
    </Modal>
  );
}

/** W38: sửa hồ sơ nhân viên (khung riêng). */
function EditProfile({ s, onDone, onClose }: { s: Staff; onDone: () => void; onClose: () => void }) {
  const [fullName, setFullName] = useState(s.fullName);
  const [p, setP] = useState<Profile>(emptyProfile(s.profile));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      await api(`/staff/users/${s.id}/profile`, { method: 'PUT', body: { fullName: fullName.trim(), ...profileBody(p) } });
      onDone();
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title={`Sửa thông tin nhân viên ${s.profile?.code ?? ''}`}
      size="lg"
      note={`Tên đăng nhập: ${s.username}. Đổi vai trò, khóa tài khoản, đặt mật khẩu tạm ở dòng nhân viên.`}
      onClose={onClose}
      footer={
        <>
          <Button kind="ghost" onClick={onClose}>
            Bỏ qua
          </Button>
          <Button busy={busy} disabled={fullName.trim().length < 2 || !phoneOk(p.phone) || !emailOk(p.email)} onClick={save}>
            Lưu
          </Button>
        </>
      }
    >
      <KvGrid>
        <KvCol>
          <KvRow req label="Tên nhân viên">
            <Input aria-label="Tên nhân viên" value={fullName} maxLength={120} onChange={(e) => setFullName(e.target.value)} />
          </KvRow>
        </KvCol>
        <KvCol>
          <span />
        </KvCol>
      </KvGrid>
      <ProfileFields p={p} set={setP} />
      <ErrorBox error={err} />
    </Modal>
  );
}

export function Staff() {
  const meta = useApi<Meta>('/staff/meta');
  const roles = useApi<Role[]>('/staff/roles');
  const list = useApi<Staff[]>('/staff/users');
  const [text, setText] = useState('');
  const [st, setSt] = useState<'' | 'on' | 'off'>('on');
  const [rf, setRf] = useState<string[]>([]);
  const [bf, setBf] = useState<string[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Staff | null>(null);
  const rows = (list.data ?? []).filter(
    (s) =>
      (!st || (st === 'on') === s.active) &&
      (!rf.length || s.roles.some((r) => rf.includes(r.roleId))) &&
      (!bf.length || s.roles.some((r) => bf.includes(r.branchId))) &&
      matchText(text, [s.fullName, s.username, s.profile?.code, s.profile?.phone, s.profile?.email, s.profile?.title, ...s.roles.map((r) => r.roleName)]),
  );
  const { view, pager } = usePager(rows, 'nhân viên', JSON.stringify([text, st, rf, bf]));
  const reload = () => (list.reload(), roles.reload());
  return (
    <Page title="Nhân viên, phân quyền">
      <Tabs at="users" />
      <ErrorBox error={meta.error ?? list.error} onRetry={reload} />
      {adding && meta.data && roles.data && <NewStaff meta={meta.data} roles={roles.data.filter((r) => !r.permissions.includes(ALL) || meta.data!.owner)} onClose={() => setAdding(false)} onDone={() => (setAdding(false), reload())} />}
      {editing && <EditProfile s={editing} onClose={() => setEditing(null)} onDone={() => (setEditing(null), reload())} />}
      <ListLayout
        filters={
          <>
            <FilterGroup title="Trạng thái">
              <ChipPick
                options={
                  [
                    ['on', 'Đang làm'],
                    ['off', 'Đã khóa'],
                    ['', 'Tất cả'],
                  ] as const
                }
                value={st}
                onChange={setSt}
              />
            </FilterGroup>
            <FilterGroup title="Vai trò">
              <CheckList options={(roles.data ?? []).map((r) => [r.id, r.name] as const)} value={rf} onChange={setRf} />
            </FilterGroup>
            {(meta.data?.branches.length ?? 0) > 1 && (
              <FilterGroup title="Chi nhánh">
                <CheckList options={(meta.data?.branches ?? []).map((b) => [b.id, b.name] as const)} value={bf} onChange={setBf} />
              </FilterGroup>
            )}
          </>
        }
        search={<SearchBar label="Tìm nhân viên" placeholder="Theo mã, tên, tên đăng nhập, số điện thoại, email, chức danh, vai trò…" value={text} onChange={setText} />}
        actions={<Button onClick={() => setAdding(true)}>+ Nhân viên</Button>}
      >
        {list.loading && !list.data && <Loading />}
        {list.data && meta.data && roles.data && (
          <div className="inv-table card">
            <table className="table">
              <thead>
                <tr>
                  <th>Mã</th>
                  <th>Họ tên</th>
                  <th>Tên đăng nhập</th>
                  <th>Điện thoại</th>
                  <th>Chức danh</th>
                  <th>Vai trò</th>
                  <th>Trạng thái</th>
                  <th>Dùng lần cuối</th>
                  <th>Sửa được</th>
                </tr>
              </thead>
              <tbody>
                <tr className="inv-total">
                  <td colSpan={2}>{rows.length} nhân viên</td>
                  <td colSpan={7} />
                </tr>
                {view.map((s) => (
                  <Fragment key={s.id}>
                    <tr className="clickable" onClick={() => setOpen(open === s.id ? null : s.id)}>
                      <td className="mono small">{s.profile?.code ?? ''}</td>
                      <td>
                        <strong>{s.fullName}</strong>
                        {s.isMe && <span className="tag tag-muted"> bạn</span>}
                      </td>
                      <td className="mono">{s.username}</td>
                      <td>{s.profile?.phone ?? ''}</td>
                      <td className="small">{s.profile?.title ?? ''}</td>
                      <td className="small">{s.roles.map((r) => (meta.data!.branches.length > 1 ? `${r.roleName} (${r.branchName})` : r.roleName)).join(', ')}</td>
                      <td>
                        {s.active ? <span className="tag tag-ok">Đang làm</span> : <span className="tag tag-muted">Đã khóa</span>}
                        {s.active && s.mustChangePassword && <span className="tag tag-warn"> chưa đổi mật khẩu tạm</span>}
                        {!!s.accessHours?.length && <span className="tag tag-muted"> ⏰ {hoursText(s.accessHours)}</span>}
                      </td>
                      <td className="small">{s.lastSeenAt ? fmtDateTime(s.lastSeenAt) : <span className="muted">Chưa</span>}</td>
                      <td className="small muted">{s.editBlock ? 'Không' : 'Được'}</td>
                    </tr>
                    {open === s.id && (
                      <tr>
                        <td colSpan={9}>
                          <StaffDetail s={s} meta={meta.data!} roles={roles.data!} onDone={reload} onEdit={() => setEditing(s)} />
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
    </Page>
  );
}

// ---------------------------------------------------------------- vai trò, tick quyền

/** Tick quyền theo nhóm. Bật một quyền tự bật quyền đi kèm; tắt thì tự tắt quyền cần nó. Ô vượt quyền người làm bị khóa. */
/**
 * W42: cây quyền kiểu KiotViet (tài liệu mục 2): Nhóm → thẻ chức năng (ô tick 3 trạng thái ☐ / ▣ / ☑, bấm để bật / tắt cả thẻ,
 * ˅ để mở) → cột Xem / Tạo / Chỉnh sửa / Xóa (Hủy) / Khác. Tick Tạo / Sửa / Hủy thì tự tick Xem (và quyền cần kèm).
 */
function TriBox({ state, disabled, onClick, label }: { state: 'none' | 'some' | 'all'; disabled?: boolean; onClick: () => void; label: string }) {
  return (
    <input
      type="checkbox"
      aria-label={label}
      checked={state === 'all'}
      ref={(el) => {
        if (el) el.indeterminate = state === 'some';
      }}
      disabled={disabled}
      onChange={onClick}
      onClick={(e) => e.stopPropagation()}
    />
  );
}

function PermTicks({ meta, value, onChange, disabled, fixed }: { meta: Meta; value: string[]; onChange: (v: string[]) => void; disabled?: boolean; fixed?: Set<string> }) {
  const [note, setNote] = useState<string | null>(null);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [text, setText] = useState('');
  const has = new Set(value);
  const mine = useMemo(() => new Set(effectivePermissions(meta.myPerms)), [meta.myPerms]);
  const canGive = (p: Permission) => !fixed?.has(p) && (meta.owner || (mine.has(p) && !OWNER_ONLY_PERMISSIONS.includes(p)));
  const lockTitle = (p: Permission) => (fixed?.has(p) ? 'Quyền của vai trò (sửa ở màn Vai trò)' : OWNER_ONLY_PERMISSIONS.includes(p) ? 'Chỉ chủ đại lý cấp quyền này' : 'Bạn không có quyền này nên không cấp được');
  const turnOn = (ps: Permission[]) => {
    const add = withRequires(ps).filter((x) => !has.has(x));
    const blocked = add.filter((x) => !canGive(x));
    if (blocked.length) return setNote(`Chưa bật được: cần ${blocked.map(permLabel).join(', ')} mà bạn không được cấp.`);
    onChange([...value, ...add]);
    const extra = add.filter((x) => !ps.includes(x));
    setNote(extra.length ? `Bật kèm quyền cần có: ${extra.map(permLabel).join(', ')}.` : null);
  };
  const turnOff = (ps: Permission[]) => {
    const deps = [...new Set(ps.flatMap(dependentsOf))].filter((d) => has.has(d) && !ps.includes(d) && !fixed?.has(d));
    const off = new Set<string>([...ps, ...deps]);
    onChange(value.filter((x) => !off.has(x)));
    setNote(deps.length ? `Tắt luôn quyền cần nó: ${deps.map(permLabel).join(', ')}.` : null);
  };
  const stateOf = (ps: Permission[]) => {
    const n = ps.filter((p) => has.has(p)).length;
    return n === 0 ? 'none' : n === ps.length ? 'all' : 'some';
  };
  const flipMany = (ps: Permission[]) => {
    const givable = ps.filter(canGive);
    if (stateOf(ps) === 'all') turnOff(givable);
    else turnOn(givable.filter((p) => !has.has(p)));
  };
  const toggleOpen = (k: string) => setOpen((o) => (o.has(k) ? new Set([...o].filter((x) => x !== k)) : new Set([...o, k])));
  const match = (c: PermCard, g: PermGroup) => matchText(text, [g.title, c.title, ...cardKeys(c).map(permLabel), ...Object.values(c.cols).flatMap((xs) => (xs ?? []).map((x) => x.label))]);
  const total = Object.keys(PERMISSIONS).length;
  return (
    <div className="stack">
      <div className="row">
        <SearchBar label="Tìm quyền" placeholder="Tìm chức năng, ô quyền…" value={text} onChange={setText} />
        <span className="small muted">
          Đã tick {value.filter(isPermission).length} / {total} ô
        </span>
        <Button kind="ghost" disabled={disabled} onClick={() => setOpen(new Set(PERMISSION_TREE.flatMap((g) => g.cards.map((c) => c.code))))}>
          Mở hết
        </Button>
        <Button kind="ghost" onClick={() => setOpen(new Set())}>
          Thu gọn
        </Button>
      </div>
      {note && <Notice>{note}</Notice>}
      {PERMISSION_TREE.map((g) => {
        const cards = g.cards.filter((c) => match(c, g));
        if (!cards.length) return null;
        const gKeys = g.cards.flatMap(cardKeys);
        return (
          <div key={g.title} className="card perm-tree-group">
            <div className="perm-tree-head">
              <TriBox label={`Nhóm ${g.title}`} state={stateOf(gKeys)} disabled={disabled} onClick={() => flipMany(gKeys)} />
              <h3 className="fg-head">{g.title}</h3>
            </div>
            {cards.map((c) => {
              const keys = cardKeys(c);
              const isOpen = open.has(c.code) || !!text;
              const n = keys.filter((p) => has.has(p)).length;
              return (
                <div key={c.code} className="perm-card">
                  <div className="perm-card-head" onClick={() => toggleOpen(c.code)}>
                    <TriBox label={c.title} state={stateOf(keys)} disabled={disabled} onClick={() => flipMany(keys)} />
                    <span className="perm-card-title">{c.title}</span>
                    <span className="small muted">
                      {n}/{keys.length}
                    </span>
                    <button type="button" className="link-btn" aria-label={isOpen ? 'Thu gọn' : 'Mở'}>
                      {isOpen ? '˄' : '˅'}
                    </button>
                  </div>
                  {isOpen && (
                    <div className="perm-cols">
                      {ACTION_COLS.filter((a) => c.cols[a.col]?.length).map((a) => (
                        <div key={a.col} className="perm-col">
                          <div className="small muted perm-col-head">{a.label(c)}</div>
                          {c.cols[a.col]!.map((it) => {
                            const lock = !canGive(it.key);
                            return (
                              <label key={it.key} className={`perm-row${lock ? ' muted' : ''}`} title={lock ? lockTitle(it.key) : PERMISSIONS[it.key]}>
                                <input type="checkbox" checked={has.has(it.key)} disabled={disabled || (lock && !has.has(it.key))} onChange={() => (has.has(it.key) ? turnOff([it.key]) : turnOn([it.key]))} />
                                <span>
                                  {it.label}
                                  {fixed?.has(it.key) ? ' (vai trò)' : lock && <Lock size={14} strokeWidth={2} aria-label="Khóa" style={{ verticalAlign: -2, marginLeft: 4 }} />}
                                </span>
                              </label>
                            );
                          })}
                        </div>
                      ))}
                      {c.note && <p className="small muted perm-note">{c.note}</p>}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}

function RoleEditor({ role, copyOf, meta, onDone, onClose }: { role: Role | null; copyOf?: Role | null; meta: Meta; onDone: () => void; onClose: () => void }) {
  const [name, setName] = useState(role?.name ?? (copyOf ? `${copyOf.name} (bản sao)` : ''));
  const [desc, setDesc] = useState(role?.description ?? copyOf?.description ?? '');
  const [perms, setPerms] = useState<string[]>(() => effectivePermissions((role?.permissions ?? copyOf?.permissions ?? []).filter((p) => p !== ALL)).filter(isPermission));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const locked = !!role?.editBlock;
  const save = async () => {
    setBusy(true);
    setErr(null);
    setOk(null);
    try {
      await api(role ? `/staff/roles/${role.id}` : '/staff/roles', { method: role ? 'PUT' : 'POST', body: { name: name.trim(), description: desc.trim(), permissions: perms } });
      setOk(role ? `Đã lưu. ${role.users} người đang giữ vai trò này có quyền mới ngay.` : 'Đã thêm vai trò.');
      onDone();
      if (!role) onClose();
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };
  const isAll = !!role?.permissions.includes(ALL);
  return (
    <Modal
      title={role ? `Vai trò: ${role.name}` : copyOf ? `Sao chép vai trò: ${copyOf.name}` : 'Thêm vai trò'}
      size="lg"
      note="Tick theo từng chức năng: ô ở đầu thẻ bật / tắt cả thẻ, bấm ˅ để chọn từng ô Xem / Tạo / Sửa / Hủy / Khác. Tick Tạo, Sửa, Hủy thì tự tick Xem. Sửa vai trò là đổi quyền của mọi người đang giữ vai trò đó ngay."
      onClose={onClose}
      footer={
        <>
          <Button kind="secondary" onClick={onClose}>
            {ok ? 'Đóng' : 'Bỏ qua'}
          </Button>
          {!isAll && !locked && (
            <Button busy={busy} disabled={name.trim().length < 2} onClick={save}>
              {role ? 'Lưu quyền' : 'Lưu vai trò'}
            </Button>
          )}
        </>
      }
    >
      {locked && <Notice tone="warn">{role!.editBlock}</Notice>}
      {role && role.missing.length > 0 && (
        <Notice tone="warn">
          Vai trò đang thiếu quyền đi kèm: {role.missing.map((m) => `«${permLabel(m.perm)}» cần ${m.needs.map(permLabel).join(', ')}`).join('; ')}. Tick bổ sung rồi lưu.
        </Notice>
      )}
      {isAll ? (
        <p>Chủ đại lý luôn có toàn quyền.</p>
      ) : (
        <>
          <KvRow label="Tên vai trò" req hint={role ? `${role.users} người đang giữ vai trò này.` : 'Ví dụ: Thu ngân, Kỹ thuật viên, Bán xe.'}>
            <Input aria-label="Tên vai trò" autoFocus={!role} value={name} maxLength={80} disabled={locked} onChange={(e) => setName(e.target.value)} />
          </KvRow>
          <KvRow label="Mô tả">
            <Input aria-label="Mô tả vai trò" value={desc} maxLength={300} disabled={locked} placeholder="Ví dụ: Giữ két, thu tiền khách, nộp tiền cuối ca" onChange={(e) => setDesc(e.target.value)} />
          </KvRow>
          <KvSection title="Quyền">
            <PermTicks meta={meta} value={perms} onChange={setPerms} disabled={locked} />
          </KvSection>
          <ErrorBox error={err} />
          {ok && <Notice tone="ok">{ok}</Notice>}
        </>
      )}
    </Modal>
  );
}

export function StaffRoles() {
  const meta = useApi<Meta>('/staff/meta');
  const roles = useApi<Role[]>('/staff/roles');
  const [open, setOpen] = useState<string | 'new' | null>(null);
  const [copy, setCopy] = useState<Role | null>(null);
  const [text, setText] = useState('');
  const [view, setView] = useState<'list' | 'matrix'>('list');
  const rows = (roles.data ?? []).filter((r) => matchText(text, [r.name, r.description, ...effectivePermissions(r.permissions).map(permLabel)]));
  const cur = open && open !== 'new' ? (roles.data ?? []).find((r) => r.id === open) ?? null : null;
  return (
    <Page title="Nhân viên, phân quyền">
      <Tabs at="roles" />
      <ErrorBox error={meta.error ?? roles.error} onRetry={roles.reload} />
      {meta.data && open && <RoleEditor key={open} role={cur} meta={meta.data} onDone={roles.reload} onClose={() => setOpen(null)} />}
      {meta.data && copy && <RoleEditor key={`copy-${copy.id}`} role={null} copyOf={copy} meta={meta.data} onDone={roles.reload} onClose={() => setCopy(null)} />}
      <ListLayout
        filters={
          <>
            <FilterGroup title="Cách xem">
              <ChipPick
                options={
                  [
                    ['list', 'Danh sách'],
                    ['matrix', 'Bảng so quyền'],
                  ] as const
                }
                value={view}
                onChange={setView}
              />
            </FilterGroup>
            <p className="small muted">Bấm một vai trò để tick quyền theo từng chức năng (Xem / Tạo / Sửa / Hủy / Khác). Tick Tạo, Sửa, Hủy thì tự tick Xem; ô có hình ổ khóa là quyền bạn không được cấp. Mỗi nhân viên một vai trò ở mỗi chi nhánh.</p>
          </>
        }
        search={<SearchBar label="Tìm vai trò" placeholder="Theo tên vai trò, tên quyền…" value={text} onChange={setText} />}
        actions={<Button onClick={() => setOpen('new')}>+ Vai trò</Button>}
      >
        {roles.loading && !roles.data && <Loading />}
        {roles.data && view === 'list' && (
          <div className="inv-table card">
            <table className="table">
              <thead>
                <tr>
                  <th>Vai trò</th>
                  <th className="num">Số người</th>
                  <th>Quyền</th>
                  <th>Sửa được</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                <tr className="inv-total">
                  <td>{rows.length} vai trò</td>
                  <td colSpan={4} />
                </tr>
                {rows.map((r) => (
                  <tr key={r.id} className="clickable" onClick={() => setOpen(r.id)}>
                    <td>
                      <strong>{r.name}</strong>
                      {!r.builtIn && <span className="tag tag-muted"> tự thêm</span>}
                      {r.missing.length > 0 && <span className="tag tag-warn"> thiếu quyền đi kèm</span>}
                      {r.description && <div className="small muted">{r.description}</div>}
                    </td>
                    <td className="num">{r.users}</td>
                    <td className="small">{r.permissions.includes(ALL) ? 'Toàn quyền' : roleSummary(r.permissions)}</td>
                    <td className="small muted">{r.editBlock ? 'Không' : 'Được'}</td>
                    <td>
                      {!r.permissions.includes(ALL) && r.assignable && (
                        <Button
                          kind="secondary"
                          onClick={(e) => {
                            e.stopPropagation();
                            setCopy(r);
                          }}
                        >
                          Sao chép
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {roles.data && view === 'matrix' && <Matrix roles={rows} />}
      </ListLayout>
    </Page>
  );
}

/** W42: tóm tắt vai trò theo thẻ: "Hàng hóa (3/6), Kho hàng…". */
function roleSummary(perms: string[]) {
  const eff = new Set(effectivePermissions(perms));
  const parts = PERMISSION_TREE.flatMap((g) => g.cards)
    .map((c) => [c.title, cardKeys(c).filter((k) => eff.has(k)).length, cardKeys(c).length] as const)
    .filter(([, n]) => n > 0)
    .map(([t, n, all]) => (n === all ? t : `${t} (${n}/${all})`));
  return `${[...eff].filter(isPermission).length} ô: ${parts.join(', ')}`;
}

/** Bảng so quyền: hàng = quyền (theo nhóm), cột = vai trò. Chỉ xem. */
function Matrix({ roles }: { roles: Role[] }) {
  return (
    <div className="inv-table card">
      <table className="table">
        <thead>
          <tr>
            <th>Quyền</th>
            {roles.map((r) => (
              <th key={r.id} className="small" style={{ textAlign: 'center' }}>
                {r.name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {PERMISSION_GROUPS.map((g) => (
            <Fragment key={g.title}>
              <tr className="inv-total">
                <td colSpan={roles.length + 1}>{g.title}</td>
              </tr>
              {g.perms.map((p) => (
                <tr key={p}>
                  <td className="small">{PERMISSIONS[p]}</td>
                  {roles.map((r) => (
                    <td key={r.id} style={{ textAlign: 'center' }}>
                      {r.permissions.includes(ALL) || effectivePermissions(r.permissions).includes(p) ? '✓' : ''}
                    </td>
                  ))}
                </tr>
              ))}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ---------------------------------------------------------------- nhật ký

interface LogRow {
  id: string;
  at: string;
  actor: string;
  action: string;
  entity: string;
  target: string | null;
  before: unknown;
  after: unknown;
}
const ACTION: Record<string, string> = {
  staff_create: 'Thêm nhân viên',
  staff_roles: 'Đổi vai trò',
  staff_lock: 'Khóa tài khoản',
  staff_unlock: 'Mở lại tài khoản',
  staff_password_reset: 'Đặt mật khẩu tạm',
  role_create: 'Thêm vai trò',
  role_update: 'Sửa quyền vai trò',
  user_create: 'Tạo người dùng (lệnh máy chủ)',
  user_reset: 'Đặt lại người dùng (lệnh máy chủ)',
};

function diffText(l: LogRow, roleName: (id: string) => string) {
  const b = l.before as { permissions?: string[]; roles?: Assign[] } | null;
  const a = l.after as { permissions?: string[]; roles?: Assign[] } | null;
  if (a?.permissions) {
    const was = new Set(b?.permissions ?? []);
    const now = new Set(a.permissions);
    const on = [...now].filter((p) => !was.has(p)).map(permLabel);
    const off = [...was].filter((p) => !now.has(p)).map(permLabel);
    return [on.length ? `Bật: ${on.join(', ')}` : '', off.length ? `Tắt: ${off.join(', ')}` : ''].filter(Boolean).join(' · ') || 'Đổi tên';
  }
  if (a?.roles && b?.roles) {
    const was = new Set(b.roles.map((x) => x.roleId));
    const now = new Set(a.roles.map((x) => x.roleId));
    const on = [...now].filter((x) => !was.has(x)).map(roleName);
    const off = [...was].filter((x) => !now.has(x)).map(roleName);
    return [on.length ? `Thêm: ${on.join(', ')}` : '', off.length ? `Bỏ: ${off.join(', ')}` : ''].filter(Boolean).join(' · ');
  }
  return '';
}

export function StaffLog() {
  const log = useApi<LogRow[]>('/staff/log');
  const roles = useApi<Role[]>('/staff/roles');
  const [text, setText] = useState('');
  const [acts, setActs] = useState<string[]>([]);
  const roleName = useMemo(() => {
    const m = new Map((roles.data ?? []).map((r) => [r.id, r.name]));
    return (id: string) => m.get(id) ?? id;
  }, [roles.data]);
  const rows = (log.data ?? []).filter((l) => (!acts.length || acts.includes(l.action)) && matchText(text, [l.actor, l.target, ACTION[l.action]]));
  const { view, pager } = usePager(rows, 'dòng', JSON.stringify([text, acts]));
  return (
    <Page title="Nhân viên, phân quyền">
      <Tabs at="log" />
      <ErrorBox error={log.error} onRetry={log.reload} />
      <ListLayout
        filters={
          <FilterGroup title="Việc">
            <CheckList options={Object.entries(ACTION) as [string, string][]} value={acts} onChange={setActs} />
          </FilterGroup>
        }
        search={<SearchBar label="Tìm nhật ký" placeholder="Theo người làm, nhân viên, vai trò…" value={text} onChange={setText} />}
      >
        {log.loading && !log.data && <Loading />}
        {log.data && (
          <div className="inv-table card">
            <table className="table">
              <thead>
                <tr>
                  <th>Lúc</th>
                  <th>Người làm</th>
                  <th>Việc</th>
                  <th>Nhân viên / vai trò</th>
                  <th>Thay đổi</th>
                </tr>
              </thead>
              <tbody>
                <tr className="inv-total">
                  <td>{rows.length} dòng</td>
                  <td colSpan={4} />
                </tr>
                {view.map((l) => (
                  <tr key={l.id}>
                    <td>{fmtDateTime(l.at)}</td>
                    <td className="mono">{l.actor}</td>
                    <td>{ACTION[l.action] ?? l.action}</td>
                    <td>{l.target ?? ''}</td>
                    <td className="small">{diffText(l, roleName)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {pager}
          </div>
        )}
      </ListLayout>
    </Page>
  );
}
