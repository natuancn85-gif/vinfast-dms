/**
 * W33 — Phân quyền nhân viên (anh dặn): danh sách nhân viên, vai trò (Quản lý, Kế toán, Bán hàng, Kỹ thuật, Kho…), tick bật / tắt quyền.
 * Màn chỉ giúp làm đúng (khóa ô không được bật, tự bật quyền đi kèm); luật thật kiểm ở máy chủ.
 */
import { ALL, dependentsOf, isPermission, OWNER_ONLY_PERMISSIONS, PERMISSION_GROUPS, PERMISSION_REQUIRES, PERMISSIONS, permLabel, withRequires, type Permission } from '@vin/shared';
import { Fragment, useMemo, useState } from 'react';
import { CheckList, ChipPick, FilterGroup, ListLayout, SearchBar, matchText, usePager } from '../components/ListKit';
import { Button, ErrorBox, Field, Input, Loading, Notice, Page } from '../components/ui';
import { api } from '../lib/api';
import { fmtDateTime } from '../lib/format';
import { Link } from '../lib/router';
import { useApi } from '../lib/use-api';

interface Meta {
  myPerms: string[];
  owner: boolean;
  branches: { id: string; name: string; dealerCode: string }[];
}
interface Role {
  id: string;
  code: string;
  name: string;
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
  roles: { branchId: string; branchName: string; roleId: string; roleName: string }[];
  perms: string[];
  isMe: boolean;
  editBlock: string | null;
}
type Assign = { branchId: string; roleId: string };
const key = (a: Assign) => `${a.branchId}|${a.roleId}`;

function Tabs({ at }: { at: 'users' | 'roles' | 'log' }) {
  return (
    <div className="chips">
      {(
        [
          ['users', 'Nhân viên', '/staff'],
          ['roles', 'Vai trò, quyền', '/staff/roles'],
          ['log', 'Nhật ký đổi quyền', '/staff/log'],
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
function RoleGrid({ meta, roles, value, onChange, disabled }: { meta: Meta; roles: Role[]; value: Assign[]; onChange: (v: Assign[]) => void; disabled?: boolean }) {
  const has = new Set(value.map(key));
  const flip = (a: Assign) => onChange(has.has(key(a)) ? value.filter((x) => key(x) !== key(a)) : [...value, a]);
  return (
    <div className="inv-table">
      <table className="table">
        <thead>
          <tr>
            <th>Chi nhánh</th>
            {roles.map((r) => (
              <th key={r.id} className="small" title={r.assignable ? '' : 'Vai trò có quyền bạn không được cấp'}>
                {r.name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {meta.branches.map((b) => (
            <tr key={b.id}>
              <td>{b.name}</td>
              {roles.map((r) => {
                const a = { branchId: b.id, roleId: r.id };
                const on = has.has(key(a));
                return (
                  <td key={r.id} style={{ textAlign: 'center' }}>
                    <input type="checkbox" aria-label={`${r.name} ở ${b.name}`} checked={on} disabled={disabled || (!r.assignable && !on)} title={r.assignable ? '' : 'Vai trò có quyền bạn không được cấp: chỉ người có quyền cao hơn gán được'} onChange={() => flip(a)} />
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function StaffDetail({ s, meta, roles, onDone }: { s: Staff; meta: Meta; roles: Role[]; onDone: () => void }) {
  const mine = s.roles.filter((r) => meta.branches.some((b) => b.id === r.branchId)).map((r) => ({ branchId: r.branchId, roleId: r.roleId }));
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
      <strong>Vai trò ở từng chi nhánh</strong>
      <RoleGrid meta={meta} roles={roles} value={val} onChange={setVal} disabled={locked || !s.active} />
      <div className="small muted">
        Quyền đang có: {s.perms.includes(ALL) ? 'Toàn quyền (chủ đại lý)' : s.perms.filter(isPermission).map(permLabel).join(', ') || 'chưa có'}
      </div>
      <ErrorBox error={err} />
      {ok && <Notice tone="ok">{ok}</Notice>}
      {!locked && (
        <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
          <Button busy={busy} disabled={!changed || !s.active} onClick={() => run(() => api(`/staff/users/${s.id}/roles`, { method: 'PUT', body: { roles: val } }), 'Đã lưu vai trò.')}>
            Lưu vai trò
          </Button>
          <Button kind={s.active ? 'danger' : 'secondary'} busy={busy} onClick={() => run(() => api(`/staff/users/${s.id}/active`, { body: { active: !s.active } }), s.active ? 'Đã khóa tài khoản: nhân viên không đăng nhập được nữa.' : 'Đã mở lại tài khoản.')}>
            {s.active ? 'Khóa tài khoản (nghỉ việc)' : 'Mở lại tài khoản'}
          </Button>
          <Input aria-label="Mật khẩu tạm mới" type="password" autoComplete="new-password" placeholder="Mật khẩu tạm mới (ít nhất 8 ký tự)" value={pw} onChange={(e) => setPw(e.target.value)} style={{ maxWidth: 280 }} />
          <Button kind="secondary" busy={busy} disabled={pw.length < 8} onClick={() => run(() => api(`/staff/users/${s.id}/password`, { body: { tempPassword: pw } }).then(() => setPw('')), 'Đã đặt mật khẩu tạm: nhân viên phải đổi khi đăng nhập.')}>
            Đặt mật khẩu tạm
          </Button>
        </div>
      )}
    </div>
  );
}

function NewStaff({ meta, roles, onDone }: { meta: Meta; roles: Role[]; onDone: () => void }) {
  const [fullName, setFullName] = useState('');
  const [username, setUsername] = useState('');
  const [pw, setPw] = useState('');
  const [val, setVal] = useState<Assign[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      await api('/staff/users', { body: { fullName, username, tempPassword: pw, roles: val } });
      onDone();
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="card stack">
      <h2>Thêm nhân viên</h2>
      <div className="form-grid">
        <Field label="Họ tên">
          <Input value={fullName} maxLength={120} onChange={(e) => setFullName(e.target.value)} />
        </Field>
        <Field label="Tên đăng nhập" hint="Chữ không dấu, số, dấu chấm. VD: lan.kho">
          <Input value={username} maxLength={40} autoComplete="off" onChange={(e) => setUsername(e.target.value.toLowerCase().replace(/\s/g, ''))} />
        </Field>
        <Field label="Mật khẩu tạm" hint="Anh / chị tự gõ, đưa nhân viên; nhân viên phải đổi khi đăng nhập lần đầu.">
          <Input type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} />
        </Field>
      </div>
      <strong>Vai trò ở từng chi nhánh (tick ít nhất một)</strong>
      <RoleGrid meta={meta} roles={roles} value={val} onChange={setVal} />
      <ErrorBox error={err} />
      <Button busy={busy} disabled={fullName.trim().length < 2 || username.length < 3 || pw.length < 8 || !val.length} onClick={save}>
        Lưu nhân viên
      </Button>
    </div>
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
  const rows = (list.data ?? []).filter(
    (s) =>
      (!st || (st === 'on') === s.active) &&
      (!rf.length || s.roles.some((r) => rf.includes(r.roleId))) &&
      (!bf.length || s.roles.some((r) => bf.includes(r.branchId))) &&
      matchText(text, [s.fullName, s.username, ...s.roles.map((r) => r.roleName)]),
  );
  const { view, pager } = usePager(rows, 'nhân viên', JSON.stringify([text, st, rf, bf]));
  const reload = () => (list.reload(), roles.reload());
  return (
    <Page title="Nhân viên, phân quyền">
      <Tabs at="users" />
      <ErrorBox error={meta.error ?? list.error} onRetry={reload} />
      {adding && meta.data && roles.data && <NewStaff meta={meta.data} roles={roles.data.filter((r) => !r.permissions.includes(ALL) || meta.data!.owner)} onDone={() => (setAdding(false), reload())} />}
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
        search={<SearchBar label="Tìm nhân viên" placeholder="Theo tên, tên đăng nhập, vai trò…" value={text} onChange={setText} />}
        actions={<Button onClick={() => setAdding((a) => !a)}>{adding ? 'Đóng' : '+ Nhân viên'}</Button>}
      >
        {list.loading && !list.data && <Loading />}
        {list.data && meta.data && roles.data && (
          <div className="inv-table card">
            <table className="table">
              <thead>
                <tr>
                  <th>Họ tên</th>
                  <th>Tên đăng nhập</th>
                  <th>Vai trò</th>
                  <th>Trạng thái</th>
                  <th>Sửa được</th>
                </tr>
              </thead>
              <tbody>
                <tr className="inv-total">
                  <td>{rows.length} nhân viên</td>
                  <td colSpan={4} />
                </tr>
                {view.map((s) => (
                  <Fragment key={s.id}>
                    <tr className="clickable" onClick={() => setOpen(open === s.id ? null : s.id)}>
                      <td>
                        <strong>{s.fullName}</strong>
                        {s.isMe && <span className="tag tag-muted"> bạn</span>}
                      </td>
                      <td className="mono">{s.username}</td>
                      <td className="small">{s.roles.map((r) => (meta.data!.branches.length > 1 ? `${r.roleName} (${r.branchName})` : r.roleName)).join(', ')}</td>
                      <td>
                        {s.active ? <span className="tag tag-ok">Đang làm</span> : <span className="tag tag-muted">Đã khóa</span>}
                        {s.active && s.mustChangePassword && <span className="tag tag-warn"> chưa đổi mật khẩu tạm</span>}
                      </td>
                      <td className="small muted">{s.editBlock ? '🔒 Không' : 'Được'}</td>
                    </tr>
                    {open === s.id && (
                      <tr>
                        <td colSpan={5}>
                          <StaffDetail s={s} meta={meta.data!} roles={roles.data!} onDone={reload} />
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
function PermTicks({ meta, value, onChange, disabled }: { meta: Meta; value: string[]; onChange: (v: string[]) => void; disabled?: boolean }) {
  const [note, setNote] = useState<string | null>(null);
  const has = new Set(value);
  const canGive = (p: Permission) => meta.owner || (meta.myPerms.includes(p) && !OWNER_ONLY_PERMISSIONS.includes(p));
  const flip = (p: Permission) => {
    if (has.has(p)) {
      const deps = dependentsOf(p).filter((d) => has.has(d));
      onChange(value.filter((x) => x !== p && !deps.includes(x as Permission)));
      setNote(deps.length ? `Tắt «${permLabel(p)}» nên tắt luôn: ${deps.map(permLabel).join(', ')}.` : null);
    } else {
      const add = withRequires([p]).filter((x) => !has.has(x));
      const blocked = add.filter((x) => !canGive(x));
      if (blocked.length) return setNote(`Chưa bật được «${permLabel(p)}»: cần ${blocked.map(permLabel).join(', ')} mà bạn không được cấp.`);
      onChange([...value, ...add]);
      setNote(add.length > 1 ? `Bật kèm quyền cần có: ${add.filter((x) => x !== p).map(permLabel).join(', ')}.` : null);
    }
  };
  return (
    <div className="stack">
      {note && <Notice>{note}</Notice>}
      <div className="perm-groups">
        {PERMISSION_GROUPS.map((g) => (
          <div key={g.title} className="card perm-group">
            <h3 className="fg-head">{g.title}</h3>
            {g.perms.map((p) => {
              const need = PERMISSION_REQUIRES[p] ?? [];
              const lock = !canGive(p);
              return (
                <label key={p} className={`perm-row${lock ? ' muted' : ''}`} title={lock ? (OWNER_ONLY_PERMISSIONS.includes(p) ? 'Chỉ chủ đại lý cấp quyền này' : 'Bạn không có quyền này nên không cấp được') : ''}>
                  <input type="checkbox" checked={has.has(p)} disabled={disabled || (lock && !has.has(p))} onChange={() => flip(p)} />
                  <span>
                    {PERMISSIONS[p]}
                    {lock && ' 🔒'}
                    {need.length > 0 && <span className="small muted"> · cần: {need.map(permLabel).join(', ')}</span>}
                  </span>
                </label>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

function RoleEditor({ role, meta, onDone, onClose }: { role: Role | null; meta: Meta; onDone: () => void; onClose: () => void }) {
  const [name, setName] = useState(role?.name ?? '');
  const [perms, setPerms] = useState<string[]>(role?.permissions ?? []);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const locked = !!role?.editBlock;
  const save = async () => {
    setBusy(true);
    setErr(null);
    setOk(null);
    try {
      await api(role ? `/staff/roles/${role.id}` : '/staff/roles', { method: role ? 'PUT' : 'POST', body: { name: name.trim(), permissions: perms } });
      setOk(role ? `Đã lưu. ${role.users} người đang giữ vai trò này có quyền mới ngay.` : 'Đã thêm vai trò.');
      onDone();
      if (!role) onClose();
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="card stack">
      <div className="row">
        <h2 style={{ flex: 1 }}>{role ? `Vai trò: ${role.name}` : 'Thêm vai trò'}</h2>
        <Button kind="ghost" onClick={onClose}>
          Đóng
        </Button>
      </div>
      {locked && <Notice tone="warn">{role!.editBlock}</Notice>}
      {role && role.missing.length > 0 && (
        <Notice tone="warn">
          Vai trò đang thiếu quyền đi kèm: {role.missing.map((m) => `«${permLabel(m.perm)}» cần ${m.needs.map(permLabel).join(', ')}`).join('; ')}. Tick bổ sung rồi lưu.
        </Notice>
      )}
      {role?.permissions.includes(ALL) ? (
        <p>Chủ đại lý luôn có toàn quyền.</p>
      ) : (
        <>
          <Field label="Tên vai trò">
            <Input value={name} maxLength={80} disabled={locked} onChange={(e) => setName(e.target.value)} />
          </Field>
          <PermTicks meta={meta} value={perms} onChange={setPerms} disabled={locked} />
          <ErrorBox error={err} />
          {ok && <Notice tone="ok">{ok}</Notice>}
          {!locked && (
            <Button busy={busy} disabled={name.trim().length < 2} onClick={save}>
              {role ? 'Lưu quyền' : 'Lưu vai trò'}
            </Button>
          )}
        </>
      )}
    </div>
  );
}

export function StaffRoles() {
  const meta = useApi<Meta>('/staff/meta');
  const roles = useApi<Role[]>('/staff/roles');
  const [open, setOpen] = useState<string | 'new' | null>(null);
  const [text, setText] = useState('');
  const [view, setView] = useState<'list' | 'matrix'>('list');
  const rows = (roles.data ?? []).filter((r) => matchText(text, [r.name, ...r.permissions.map(permLabel)]));
  const cur = open && open !== 'new' ? (roles.data ?? []).find((r) => r.id === open) ?? null : null;
  return (
    <Page title="Nhân viên, phân quyền">
      <Tabs at="roles" />
      <ErrorBox error={meta.error ?? roles.error} onRetry={roles.reload} />
      {meta.data && open && <RoleEditor key={open} role={cur} meta={meta.data} onDone={roles.reload} onClose={() => setOpen(null)} />}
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
            <p className="small muted">Bấm một vai trò để tick bật / tắt quyền. Bật quyền nào thì tự bật kèm quyền cần có; quyền khóa 🔒 là quyền bạn không được cấp.</p>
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
                </tr>
              </thead>
              <tbody>
                <tr className="inv-total">
                  <td>{rows.length} vai trò</td>
                  <td colSpan={3} />
                </tr>
                {rows.map((r) => (
                  <tr key={r.id} className="clickable" onClick={() => setOpen(r.id)}>
                    <td>
                      <strong>{r.name}</strong>
                      {!r.builtIn && <span className="tag tag-muted"> tự thêm</span>}
                      {r.missing.length > 0 && <span className="tag tag-warn"> thiếu quyền đi kèm</span>}
                    </td>
                    <td className="num">{r.users}</td>
                    <td className="small">{r.permissions.includes(ALL) ? 'Toàn quyền' : `${r.permissions.length} quyền: ${r.permissions.map(permLabel).join(', ')}`}</td>
                    <td className="small muted">{r.editBlock ? '🔒 Không' : 'Được'}</td>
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
                      {r.permissions.includes(ALL) || r.permissions.includes(p) ? '✓' : ''}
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
