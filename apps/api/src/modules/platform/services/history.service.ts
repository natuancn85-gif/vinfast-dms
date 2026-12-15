/**
 * W41 — Lịch sử thao tác (theo KiotViet "Thiết lập › Lịch sử thao tác"):
 *  - Lọc theo thời gian, nhân viên, tính năng, thao tác, chi nhánh; tìm chữ trong chi tiết.
 *  - Chỉ thấy dòng của chi nhánh mình có quyền xem nhật ký (chủ đại lý thấy hết). Dòng không có chi nhánh
 *    (đăng nhập, đăng xuất) thấy được nếu người làm có vai trò ở chi nhánh của mình.
 *  - Chỉ đọc: bảng audit_log có trigger chặn sửa / xóa. Xuất file cũng ghi một dòng lịch sử.
 */
import { sql } from 'drizzle-orm';
import type { Db } from '@vin/db';
import { accessHoursText, ALL, AUDIT_ACTION_LABELS, AUDIT_FEATURES, AUDIT_OPS, auditFeature, auditOp, DOC_TYPES, hasPermission, permLabel, type AuditFeature, type AuditOp } from '@vin/shared';
import { DomainError } from '../../../common/domain-error.js';
import type { AuthService, CurrentUser } from './auth.service.js';
import { audit } from './audit.service.js';
import { maskPhone } from './field-perms.js';

export interface HistoryQuery {
  from: string;
  to: string;
  userIds?: string[];
  features?: AuditFeature[];
  ops?: AuditOp[];
  branchIds?: string[];
  q?: string;
  limit?: number;
}

export interface HistoryRow {
  id: string;
  at: string;
  username: string;
  fullName: string | null;
  feature: AuditFeature;
  featureLabel: string;
  op: AuditOp;
  opLabel: string;
  branchName: string | null;
  ip: string | null;
  device: string | null;
  detail: string;
  /** W43: bảng đầy đủ từng trường: trước khi sửa / xóa / hủy → sau. */
  changes: { field: string; before: string; after: string }[];
}

const YMD = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_SCAN = 20000;

/** Đọc bộ lọc từ query (GET) hoặc body (xuất file). */
export function parseHistoryQuery(p: Record<string, unknown>, today: string): HistoryQuery {
  const str = (k: string) => (typeof p[k] === 'string' ? (p[k] as string) : Array.isArray(p[k]) ? (p[k] as string[]).join(',') : '');
  const list = (k: string) => str(k).split(',').map((x) => x.trim()).filter(Boolean);
  const from = YMD.test(str('from')) ? str('from') : today;
  const to = YMD.test(str('to')) ? str('to') : today;
  if (from > to) throw new DomainError('VALIDATION_FAILED', 'Từ ngày phải trước đến ngày.');
  const days = (Date.parse(to) - Date.parse(from)) / 86400_000;
  if (days > 366) throw new DomainError('VALIDATION_FAILED', 'Xem tối đa một năm mỗi lần.');
  return {
    from,
    to,
    userIds: list('users').filter((x) => UUID.test(x)),
    features: list('features').filter((x): x is AuditFeature => Object.hasOwn(AUDIT_FEATURES, x)),
    ops: list('ops').filter((x): x is AuditOp => Object.hasOwn(AUDIT_OPS, x)),
    branchIds: list('branches').filter((x) => UUID.test(x)),
    q: str('q').trim().slice(0, 100) || undefined,
    limit: Math.min(Math.max(Number(str('limit')) || 500, 1), 5000),
  };
}

/** Chi nhánh người xem được xem lịch sử; chủ đại lý xem mọi chi nhánh. */
async function scopeOf(db: Db, auth: AuthService, user: CurrentUser) {
  const mine = (await auth.branchesOf(user.id)).filter((b) => hasPermission(b.permissions, 'audit.view'));
  const owner = mine.some((b) => b.permissions.includes(ALL));
  if (!mine.length) throw new DomainError('FORBIDDEN', 'Bạn không có quyền xem lịch sử thao tác.', 403);
  // Kiểm tra 13/12 (vòng 3, lỗi 10): chủ đại lý xem mọi chi nhánh của CÔNG TY mình, không phải mọi công ty trên máy chủ.
  const ownerAt = mine.filter((b) => b.permissions.includes(ALL)).map((b) => b.branchId);
  const all = owner
    ? (
        await db.execute<{ id: string; name: string }>(
          sql`select id, name from branches where company_id in (select company_id from branches where id in (${sql.join(ownerAt.map((i) => sql`${i}::uuid`), sql`, `)})) order by name`,
        )
      ).rows
    : mine.map((b) => ({ id: b.branchId, name: b.name }));
  // W43 (Gemini G5): SĐT khách trong nội dung thay đổi: chỉ hiện khi có quyền xem SĐT ở mọi chi nhánh xem được lịch sử.
  const phoneOk = owner || mine.every((b) => hasPermission(b.permissions, 'customer.phone'));
  return { owner, branches: all, phoneOk };
}

export async function historyMeta(db: Db, auth: AuthService, user: CurrentUser) {
  const s = await scopeOf(db, auth, user);
  const ids = s.branches.map((b) => b.id);
  const users = await db.execute<{ id: string; username: string; full_name: string; active: boolean }>(
    s.owner
      ? sql`select u.id, u.username, u.full_name, u.active from users u
            where u.id in (select user_id from user_branch_roles where branch_id in (${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)}))
               or not exists (select 1 from user_branch_roles r where r.user_id = u.id)
            order by u.active desc, u.full_name`
      : sql`select distinct u.id, u.username, u.full_name, u.active from users u join user_branch_roles r on r.user_id = u.id
            where r.branch_id in (${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)}) order by u.active desc, u.full_name`,
  );
  return {
    branches: s.branches,
    users: users.rows.map((u) => ({ id: u.id, username: u.username, fullName: u.full_name, active: u.active })),
    features: Object.entries(AUDIT_FEATURES).map(([key, label]) => ({ key, label })),
    ops: Object.entries(AUDIT_OPS).map(([key, label]) => ({ key, label })),
  };
}

type Raw = {
  id: string;
  at: string;
  actor: string;
  action: string;
  entity: string;
  entity_id: string | null;
  before: unknown;
  after: unknown;
  ip: string | null;
  user_agent: string | null;
  uid: string | null;
  username: string | null;
  full_name: string | null;
  branch_name: string | null;
  doc_type: string | null;
  doc_no: string | null;
  doc_value: string | null;
  doc_reason: string | null;
  target: string | null;
};

export async function listHistory(db: Db, auth: AuthService, user: CurrentUser, q: HistoryQuery): Promise<{ rows: HistoryRow[]; total: number; truncated: boolean }> {
  const s = await scopeOf(db, auth, user);
  const allowed = s.branches.map((b) => b.id);
  const pick = q.branchIds?.length ? q.branchIds.filter((b) => allowed.includes(b)) : null;
  if (q.branchIds?.length && !pick?.length) throw new DomainError('FORBIDDEN', 'Không có quyền xem lịch sử của chi nhánh này.', 403);
  const inList = (xs: string[]) => sql.join(xs.map((x) => sql`${x}::uuid`), sql`, `);
  const conds = [
    sql`l.at >= (${q.from}::date)::timestamp at time zone 'Asia/Ho_Chi_Minh'`,
    sql`l.at < (${q.to}::date + 1)::timestamp at time zone 'Asia/Ho_Chi_Minh'`,
  ];
  // Chi nhánh của dòng: chi nhánh đang làm việc lúc thao tác, không có thì chi nhánh của chứng từ.
  if (pick) conds.push(sql`coalesce(l.branch_id, d.branch_id) in (${inList(pick)})`);
  else if (s.owner)
    conds.push(sql`(coalesce(l.branch_id, d.branch_id) in (${inList(allowed)})
      or (coalesce(l.branch_id, d.branch_id) is null and (u.id is null or u.id in (select user_id from user_branch_roles where branch_id in (${inList(allowed)}))
        or not exists (select 1 from user_branch_roles r where r.user_id = u.id))))`);
  else
    conds.push(sql`(coalesce(l.branch_id, d.branch_id) in (${inList(allowed)})
      or (coalesce(l.branch_id, d.branch_id) is null and u.id in (select user_id from user_branch_roles where branch_id in (${inList(allowed)}))))`);
  if (q.userIds?.length) conds.push(sql`u.id in (${inList(q.userIds)})`);

  const r = await db.execute<Raw>(sql`
    select l.id, l.at, l.actor, l.action, l.entity, l.entity_id, l.before, l.after, l.ip, l.user_agent,
      u.id uid, u.username, u.full_name, b.name branch_name, d.doc_type, d.doc_no, d.reason doc_reason,
      (select sum(m.amount) from money_ledger m where m.doc_id = d.id and m.amount > 0)::text doc_value,
      case l.entity
        when 'users' then (select x.full_name || ' (' || x.username || ')' from users x where x.id::text = l.entity_id)
        when 'roles' then (select x.name from roles x where x.id::text = l.entity_id)
        when 'customers' then (select x.name from customers x where x.id::text = l.entity_id)
        when 'suppliers' then (select x.code || ' ' || x.name from suppliers x where x.id::text = l.entity_id)
        when 'items' then (select x.product_code || ' ' || x.name from items x where x.id::text = l.entity_id)
        when 'branches' then (select x.name from branches x where x.id::text = l.entity_id)
        when 'companies' then (select x.name from companies x where x.id::text = l.entity_id)
      end target
    from audit_log l
    left join documents d on l.entity = 'documents' and d.id::text = l.entity_id
    left join users u on u.id = coalesce(l.user_id,
      case when l.actor ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then l.actor::uuid end,
      (select x.id from users x where x.username = l.actor))
    left join branches b on b.id = coalesce(l.branch_id, d.branch_id)
    where ${sql.join(conds, sql` and `)}
    order by l.at desc, l.id
    limit ${MAX_SCAN + 1}`);

  const roleNames = new Map((await db.execute<{ id: string; name: string }>(sql`select id, name from roles`)).rows.map((x) => [x.id, x.name]));
  const branchNames = new Map(s.branches.map((x) => [x.id, x.name]));
  const scanned = r.rows.slice(0, MAX_SCAN);
  const text = q.q ? fold(q.q) : null;
  const out: HistoryRow[] = [];
  for (const x0 of scanned) {
    // SĐT nhà cung cấp / nhân viên không phải SĐT khách: giữ nguyên.
    const x = s.phoneOk || x0.entity === 'suppliers' || x0.entity === 'users' ? x0 : { ...x0, before: maskPhoneKeys(x0.before), after: maskPhoneKeys(x0.after) };
    const feature = auditFeature(x.action, x.entity, x.doc_type);
    const op = auditOp(x.action, x.entity);
    if (q.features?.length && !q.features.includes(feature)) continue;
    if (q.ops?.length && !q.ops.includes(op)) continue;
    const row: HistoryRow = {
      id: x.id,
      at: new Date(x.at).toISOString(),
      username: x.username ?? x.actor,
      fullName: x.full_name,
      feature,
      featureLabel: AUDIT_FEATURES[feature],
      op,
      opLabel: AUDIT_OPS[op],
      branchName: x.branch_name,
      ip: x.ip,
      device: deviceName(x.user_agent),
      detail: detailText(x, roleNames, branchNames),
      changes: changeRows(x, roleNames, branchNames),
    };
    if (text && !fold(`${row.username} ${row.fullName ?? ''} ${row.detail} ${row.ip ?? ''}`).includes(text)) continue;
    out.push(row);
  }
  return { rows: out.slice(0, q.limit ?? 500), total: out.length, truncated: r.rows.length > MAX_SCAN };
}

/** Xuất file: trả mọi dòng theo bộ lọc (tối đa 5.000) và ghi một dòng lịch sử. */
export async function exportHistory(db: Db, auth: AuthService, user: CurrentUser, q: HistoryQuery) {
  const res = await listHistory(db, auth, user, { ...q, limit: 5000 });
  await db.transaction((tx) => audit(tx, { actor: user.username, action: 'history_export', entity: 'audit_log', after: { from: q.from, to: q.to, rows: res.rows.length } }));
  return res;
}

// ---------------------------------------------------------------- câu chi tiết

const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();

const money = (v: string | null) => (v ? Number(v).toLocaleString('en-US') : null);

function deviceName(ua: string | null): string | null {
  if (!ua) return null;
  const os = /iPhone|iPad/.test(ua) ? 'iPhone/iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS X|Macintosh/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : '';
  const br = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /CocCoc/.test(ua) ? 'Cốc Cốc' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : /node|undici/i.test(ua) ? 'Máy chủ' : '';
  return [br, os].filter(Boolean).join(' / ') || ua.slice(0, 40);
}

const KEY_LABELS: Record<string, string> = {
  // W43: các trường chụp lại trước khi hủy / sửa.
  docNo: 'Số phiếu',
  code: 'Mã',
  kind: 'Loại',
  total: 'Tổng tiền',
  totalAmount: 'Tổng tiền',
  subtotal: 'Tiền hàng',
  discount: 'Giảm giá',
  paid: 'Đã trả',
  deposit: 'Tiền cọc',
  refund: 'Hoàn tiền',
  reversal: 'Phiếu đảo',
  invoiceNo: 'Số hóa đơn',
  vin: 'Số khung',
  plateNo: 'Biển số',
  odometer: 'Số km',
  productCode: 'Mã hàng',
  model: 'Loại xe',
  color: 'Màu',
  customerName: 'Khách',
  sellerName: 'Người bán',
  serviceType: 'Loại dịch vụ',
  birthDate: 'Ngày sinh',
  gender: 'Giới tính',
  address: 'Địa chỉ',
  startDate: 'Ngày vào làm',
  qty: 'Số lượng',
  lines: 'Số dòng',
  saved: 'Số giá đã lưu',
  removed: 'Số giá đã xóa',
  extra: 'Quyền riêng',
  uom: 'Đơn vị',
  bankRef: 'Mã giao dịch ngân hàng',
  cancelledAt: 'Lúc hủy',
  postedAt: 'Lúc ghi sổ',
  closedAt: 'Lúc đóng',
  name: 'Tên',
  fullName: 'Họ tên',
  description: 'Mô tả',
  active: 'Đang hoạt động',
  status: 'Trạng thái',
  price: 'Giá',
  prices: 'Giá',
  phone: 'Điện thoại',
  email: 'Email',
  title: 'Chức danh',
  note: 'Ghi chú',
  reason: 'Lý do',
  amount: 'Số tiền',
  lockedUntil: 'Khóa sổ đến hết ngày',
  viewOthersTrans: 'Xem, sửa giao dịch và báo cáo của nhân viên khác',
  viewOthersCustomers: 'Xem khách hàng nhân viên khác phụ trách',
  accessHours: 'Thời gian truy cập',
  method: 'Hình thức',
  username: 'Tên đăng nhập',
  rows: 'Số dòng',
  from: 'Từ ngày',
  to: 'Đến ngày',
};

function val(k: string, v: unknown, roleNames: Map<string, string>, branchNames: Map<string, string>): string {
  if (k === 'accessHours') return accessHoursText(Array.isArray(v) ? (v as { day: number; from: string; to: string }[]) : null);
  if (v === null || v === undefined || v === '') return 'trống';
  if (typeof v === 'boolean') return v ? 'Có' : 'Không';
  if (k === 'roles' && Array.isArray(v))
    return (v as { branchId: string; roleId?: string; role?: string }[]).map((x) => `${roleNames.get(x.roleId ?? '') ?? x.role ?? '?'} (${branchNames.get(x.branchId) ?? 'chi nhánh khác'})`).join(', ') || 'không vai trò';
  if (typeof v === 'object') {
    const s = JSON.stringify(v);
    return s.length > 80 ? s.slice(0, 77) + '…' : s;
  }
  return String(v);
}

const STATUS_VI: Record<string, string> = { cancelled: 'Đã hủy', draft: 'Phiếu tạm', posted: 'Đã ghi sổ', open: 'Đang mở', closed: 'Đã đóng', ordered: 'Đã đặt', delivered: 'Đã giao', in_transit: 'Đang chuyển', received: 'Đã nhận', done: 'Xong', new: 'Mới' };

/** W43: bảng trước / sau đầy đủ (không cắt) cho màn Lịch sử thao tác. */
function fullVal(k: string, v: unknown, roleNames: Map<string, string>, branchNames: Map<string, string>): string {
  if (k === 'prices' && v && typeof v === 'object') return Object.entries(v as Record<string, string | null>).map(([c, p]) => `${c}: ${p === null ? 'không có giá' : Number(p).toLocaleString('vi-VN')}`).join('; ') || 'trống';
  if ((k === 'extra' || k === 'permissions') && Array.isArray(v)) return (v as string[]).map(permLabel).join(', ') || 'không có';
  if (k === 'roles' && Array.isArray(v))
    return (v as { branchId: string; roleId?: string; role?: string; extra?: string[] }[])
      .map((x) => `${roleNames.get(x.roleId ?? '') ?? x.role ?? '?'} (${branchNames.get(x.branchId) ?? 'chi nhánh khác'})${x.extra?.length ? ` + quyền riêng: ${x.extra.map(permLabel).join(', ')}` : ''}`)
      .join('; ') || 'không vai trò';
  if (k === 'status' && typeof v === 'string' && STATUS_VI[v]) return STATUS_VI[v];
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(v)) return new Date(v).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
  if (typeof v === 'object' && v !== null && !Array.isArray(v)) return JSON.stringify(v);
  return val(k, v, roleNames, branchNames);
}

/** W43 (Gemini G5): che SĐT khách trong bản ghi trước / sau (lịch sử thao tác không qua bộ che chung). */
const AUDIT_PHONE_KEYS = new Set(['phone', 'subPhone', 'sub_phone', 'customerPhone', 'driverPhone']);
function maskPhoneKeys(v: unknown): unknown {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return v;
  const o = { ...(v as Record<string, unknown>) };
  for (const k of Object.keys(o)) if (AUDIT_PHONE_KEYS.has(k) && typeof o[k] === 'string') o[k] = maskPhone(o[k] as string);
  return o;
}

function changeRows(x: Raw, roleNames: Map<string, string>, branchNames: Map<string, string>): { field: string; before: string; after: string }[] {
  const b = (x.before && typeof x.before === 'object' ? x.before : {}) as Record<string, unknown>;
  const a = (x.after && typeof x.after === 'object' ? x.after : {}) as Record<string, unknown>;
  if (!Object.keys(b).length && !Object.keys(a).length) return [];
  const out: { field: string; before: string; after: string }[] = [];
  const keys = [...new Set([...Object.keys(b), ...Object.keys(a)])].filter((k) => k !== 'reversalId');
  const gone = x.action.includes('cancel') || x.action.includes('delete');
  for (const k of keys) {
    const inB = Object.hasOwn(b, k);
    const inA = Object.hasOwn(a, k);
    if (inB && inA && JSON.stringify(b[k]) === JSON.stringify(a[k])) continue;
    out.push({
      field: KEY_LABELS[k] ?? k,
      before: inB ? fullVal(k, b[k], roleNames, branchNames) : '—',
      after: inA ? fullVal(k, a[k], roleNames, branchNames) : gone ? '(đã hủy)' : '—',
    });
  }
  return out;
}

function diffText(before: unknown, after: unknown, roleNames: Map<string, string>, branchNames: Map<string, string>): string {
  const b = (before && typeof before === 'object' ? before : {}) as Record<string, unknown>;
  const a = (after && typeof after === 'object' ? after : {}) as Record<string, unknown>;
  const parts: string[] = [];
  // Quyền: ghi rõ bật / tắt từng quyền (KiotViet chỉ ghi "đã thay đổi").
  if (Array.isArray(a.permissions)) {
    const was = new Set((Array.isArray(b.permissions) ? b.permissions : []) as string[]);
    const now = new Set(a.permissions as string[]);
    const on = [...now].filter((p) => !was.has(p)).map(permLabel);
    const off = [...was].filter((p) => !now.has(p)).map(permLabel);
    if (on.length) parts.push(`Bật quyền: ${on.join(', ')}`);
    if (off.length) parts.push(`Tắt quyền: ${off.join(', ')}`);
  }
  const keys = [...new Set([...Object.keys(b), ...Object.keys(a)])].filter((k) => k !== 'permissions' && k !== 'docType' && k !== 'docNo' && k !== 'reversalId');
  const isCreate = !Object.keys(b).length;
  for (const k of keys) {
    if (JSON.stringify(b[k]) === JSON.stringify(a[k])) continue;
    const label = KEY_LABELS[k] ?? k;
    parts.push(isCreate ? `${label}: ${val(k, a[k], roleNames, branchNames)}` : `${label}: ${val(k, b[k], roleNames, branchNames)} -> ${val(k, a[k], roleNames, branchNames)}`);
    if (parts.length >= 8) {
      parts.push('…');
      break;
    }
  }
  return parts.join(' | ');
}

function detailText(x: Raw, roleNames: Map<string, string>, branchNames: Map<string, string>): string {
  if (x.entity === 'documents') {
    const kind = (x.doc_type && (DOC_TYPES as Record<string, string>)[x.doc_type]) || 'chứng từ';
    if (x.action === 'cancel') return `Hủy ${kind}: ${x.doc_no ?? ''}${x.doc_reason ? `, lý do: ${x.doc_reason}` : ''}`;
    const v = money(x.doc_value);
    return `Tạo ${kind}: ${x.doc_no ?? ''}${v ? `, giá trị: ${v}` : ''}`;
  }
  const head = AUDIT_ACTION_LABELS[x.action] ?? x.action.replace(/_/g, ' ');
  const target = x.target ? `: ${x.target}` : '';
  if (x.action === 'login' || x.action === 'logout') return head;
  const diff = diffText(x.before, x.after, roleNames, branchNames);
  return `${head}${target}${diff ? `. ${diff}` : ''}`;
}
