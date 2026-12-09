/**
 * W41 — Cài đặt (anh dặn, theo tài liệu phân quyền & lịch sử thao tác KiotViet):
 *  - Lịch sử thao tác: lọc thời gian, nhân viên, tính năng, thao tác, chi nhánh; bấm dòng xem chi tiết; xuất file. Chỉ đọc.
 *  - Khóa sổ: chứng từ đến hết ngày khóa sổ không ghi, không hủy được (kể cả chủ đại lý); mở lại phải ghi lý do.
 */
import { vnDay } from '@vin/shared';
import { Fragment, useState } from 'react';
import { CheckList, FilterGroup, ListLayout, SearchBar, TimeFilter, timeDefault, timeRange, usePager, type TimeValue } from '../components/ListKit';
import { Button, ErrorBox, Input, Loading, Notice, Page } from '../components/ui';
import { KvRow } from '../components/Modal';
import { api } from '../lib/api';
import { fmtDate, fmtDateTime } from '../lib/format';
import { useSession } from '../lib/session';
import { useApi } from '../lib/use-api';

interface Meta {
  branches: { id: string; name: string }[];
  users: { id: string; username: string; fullName: string; active: boolean }[];
  features: { key: string; label: string }[];
  ops: { key: string; label: string }[];
}
interface Row {
  id: string;
  at: string;
  username: string;
  fullName: string | null;
  feature: string;
  featureLabel: string;
  op: string;
  opLabel: string;
  branchName: string | null;
  ip: string | null;
  device: string | null;
  detail: string;
  /** W43: từng trường trước / sau. */
  changes?: { field: string; before: string; after: string }[];
}
interface Result {
  rows: Row[];
  total: number;
  truncated: boolean;
}

/** W43: thao tác cần chú ý → màu dòng: xóa / hủy đỏ, sửa (có thông tin trước khi sửa) vàng. */
const hot = (r: Row): 'del' | 'edit' | null => (r.op === 'delete' || r.op === 'cancel' ? 'del' : r.op === 'update' && r.changes?.some((c) => c.before !== '—') ? 'edit' : null);

const today = () => vnDay(new Date());
const daysAgo = (n: number) => vnDay(new Date(Date.now() - n * 86400_000));

/** Khoảng ngày gửi máy chủ (tối đa một năm; "Toàn thời gian" = 365 ngày gần nhất). */
function rangeOf(t: TimeValue) {
  const r = timeRange(t);
  return { from: r.from ?? daysAgo(365), to: r.to ?? today() };
}

function exportCsv(rows: Row[], from: string, to: string) {
  const esc = (v: string) => (/[",\n;]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const head = ['Thời gian', 'Nhân viên', 'Họ tên', 'Tính năng', 'Thao tác', 'Chi nhánh', 'Địa chỉ IP', 'Thiết bị', 'Chi tiết'];
  const body = rows.map((r) => [fmtDateTime(r.at), r.username, r.fullName ?? '', r.featureLabel, r.opLabel, r.branchName ?? '', r.ip ?? '', r.device ?? '', r.detail]);
  const csv = '﻿' + [head, ...body].map((x) => x.map((v) => esc(String(v))).join(',')).join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = `lich-su-thao-tac-${from}-den-${to}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export function History() {
  const meta = useApi<Meta>('/settings/history/meta');
  const [time, setTime] = useState<TimeValue>(timeDefault('today'));
  const [users, setUsers] = useState<string[]>([]);
  const [features, setFeatures] = useState<string[]>([]);
  const [ops, setOps] = useState<string[]>([]);
  const [branches, setBranches] = useState<string[]>([]);
  const [text, setText] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const range = rangeOf(time);
  const query = { ...range, users: users.join(','), features: features.join(','), ops: ops.join(','), branches: branches.join(','), q: text.trim(), limit: '1000' };
  const list = useApi<Result>('/settings/history', query);
  const rows = list.data?.rows ?? [];
  const { view, pager } = usePager(rows, 'dòng', JSON.stringify(query));
  const doExport = async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = await api<Result>('/settings/history/export', { body: query });
      exportCsv(r.rows, range.from, range.to);
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Page title="Lịch sử thao tác">
      <ErrorBox error={meta.error ?? list.error ?? err} onRetry={list.reload} />
      <ListLayout
        filters={
          <>
            <FilterGroup title="Thời gian">
              <TimeFilter value={time} onChange={setTime} />
            </FilterGroup>
            <FilterGroup title="Nhân viên">
              <CheckList options={(meta.data?.users ?? []).map((u) => [u.id, `${u.fullName} (${u.username})${u.active ? '' : ' · ngừng'}`] as const)} value={users} onChange={setUsers} />
            </FilterGroup>
            <FilterGroup title="Tính năng">
              <CheckList options={(meta.data?.features ?? []).map((f) => [f.key, f.label] as const)} value={features} onChange={setFeatures} />
            </FilterGroup>
            <FilterGroup title="Thao tác">
              <CheckList options={(meta.data?.ops ?? []).map((f) => [f.key, f.label] as const)} value={ops} onChange={setOps} />
            </FilterGroup>
            {(meta.data?.branches.length ?? 0) > 1 && (
              <FilterGroup title="Chi nhánh">
                <CheckList options={(meta.data?.branches ?? []).map((b) => [b.id, b.name] as const)} value={branches} onChange={setBranches} />
              </FilterGroup>
            )}
            <p className="small muted">Lịch sử chỉ ghi thêm: không ai sửa hay xóa được dòng nào, kể cả chủ đại lý.</p>
          </>
        }
        search={<SearchBar label="Tìm trong lịch sử" placeholder="Theo nhân viên, số chứng từ, tên khách, tên hàng, IP…" value={text} onChange={setText} />}
        actions={
          <Button kind="secondary" busy={busy} disabled={!rows.length} onClick={doExport}>
            Xuất file
          </Button>
        }
      >
        {list.loading && !list.data && <Loading />}
        {list.data?.truncated && <Notice tone="warn">Khoảng thời gian quá nhiều thao tác: chỉ xét 20.000 dòng mới nhất. Chọn khoảng ngắn hơn để xem đủ.</Notice>}
        {list.data && (
          <div className="inv-table card">
            <table className="table">
              <thead>
                <tr>
                  <th>Nhân viên</th>
                  <th>Tính năng</th>
                  <th>Thao tác</th>
                  <th>Thời gian</th>
                  <th>Chi nhánh</th>
                  <th>Địa chỉ IP</th>
                  <th>Chi tiết</th>
                </tr>
              </thead>
              <tbody>
                <tr className="inv-total">
                  <td colSpan={7}>
                    {list.data.total} dòng{list.data.total > rows.length ? ` (đang hiện ${rows.length} dòng mới nhất, xuất file để lấy đủ)` : ''}
                  </td>
                </tr>
                {view.map((r) => (
                  <Fragment key={r.id}>
                    {/* W43 (anh dặn): dòng xóa / hủy / sửa tô màu nổi bật. */}
                    <tr className={`clickable${hot(r) ? ` hist-${hot(r)}` : ''}`} onClick={() => setOpen(open === r.id ? null : r.id)}>
                      <td className="mono" title={r.fullName ?? ''}>
                        {r.username}
                      </td>
                      <td>{r.featureLabel}</td>
                      <td>{hot(r) ? <span className={`hist-badge hist-badge-${hot(r)}`}>{r.opLabel}</span> : r.opLabel}</td>
                      <td>{fmtDateTime(r.at)}</td>
                      <td>{r.branchName ?? ''}</td>
                      <td className="mono small">{r.ip ?? ''}</td>
                      <td className="small" style={{ maxWidth: 420, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {r.detail}
                      </td>
                    </tr>
                    {open === r.id && (
                      <tr>
                        <td colSpan={7}>
                          <div className="stack" style={{ padding: 8 }}>
                            <div className="small muted">
                              {r.fullName ? `${r.fullName} (${r.username})` : r.username} · {fmtDateTime(r.at)} · {r.branchName ?? 'không theo chi nhánh'}
                              {r.ip ? ` · IP ${r.ip}` : ''}
                              {r.device ? ` · ${r.device}` : ''}
                            </div>
                            <div style={{ whiteSpace: 'pre-wrap' }}>{r.detail.split(' | ')[0]}</div>
                            {r.changes && r.changes.length > 0 ? (
                              <table className="table hist-diff">
                                <thead>
                                  <tr>
                                    <th>Thông tin</th>
                                    <th>{r.op === 'delete' ? 'Trước khi xóa' : r.op === 'cancel' ? 'Trước khi hủy' : 'Trước khi sửa'}</th>
                                    <th>{r.op === 'delete' ? 'Sau khi xóa' : r.op === 'cancel' ? 'Sau khi hủy' : 'Sau khi sửa'}</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {r.changes.map((c, i) => (
                                    <tr key={i}>
                                      <td>{c.field}</td>
                                      <td className="hist-old">{c.before}</td>
                                      <td className="hist-new">{c.after}</td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            ) : (
                              <div style={{ whiteSpace: 'pre-wrap' }}>{r.detail.split(' | ').slice(1).join('\n')}</div>
                            )}
                          </div>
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

// ---------------------------------------------------------------- khóa sổ

export function BookLock() {
  const lock = useApi<{ companyName: string; lockedUntil: string | null; today: string }>('/settings/book-lock');
  const { can } = useSession();
  const [day, setDay] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const cur = lock.data?.lockedUntil ?? null;
  const reopening = !!cur && (!day || day < cur);
  const save = async (value: string | null) => {
    setBusy(true);
    setErr(null);
    setOk(null);
    try {
      await api('/settings/book-lock', { method: 'PUT', body: { lockedUntil: value, ...(reason.trim() ? { reason: reason.trim() } : {}) } });
      setOk(value ? `Đã khóa sổ đến hết ngày ${fmtDate(value)}.` : 'Đã bỏ khóa sổ.');
      setReason('');
      lock.reload();
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };
  const manage = can('book_lock.update');
  return (
    <Page title="Khóa sổ">
      <ErrorBox error={lock.error} onRetry={lock.reload} />
      {lock.loading && !lock.data && <Loading />}
      {lock.data && (
        <div className="card stack" style={{ padding: 16, maxWidth: 720 }}>
          <p>
            Khóa sổ để số liệu đã chốt (đã báo cáo, đã nộp thuế) không bị đổi: chứng từ có ngày <strong>đến hết ngày khóa sổ</strong> không ghi mới, không hủy được, kể cả chủ đại lý.
            Mọi lần đặt / bỏ khóa sổ ghi vào Lịch sử thao tác.
          </p>
          <Notice tone={cur ? 'ok' : 'info'}>
            {lock.data.companyName}: {cur ? `đang khóa sổ đến hết ngày ${fmtDate(cur)}.` : 'chưa khóa sổ.'}
          </Notice>
          {manage ? (
            <>
              <KvRow label="Khóa sổ đến hết ngày" hint="Chỉ chọn ngày đã qua (trước hôm nay).">
                <Input aria-label="Ngày khóa sổ" type="date" value={day} max={vnDay(new Date(Date.now() - 86400_000))} onChange={(e) => setDay(e.target.value)} style={{ maxWidth: 200 }} />
              </KvRow>
              {(reopening || cur) && (
                <KvRow label="Lý do mở lại" hint={reopening ? 'Bắt buộc khi lùi ngày hoặc bỏ khóa sổ.' : undefined}>
                  <Input aria-label="Lý do mở lại kỳ đã khóa" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
                </KvRow>
              )}
              <ErrorBox error={err} />
              {ok && <Notice tone="ok">{ok}</Notice>}
              <div className="row" style={{ gap: 8 }}>
                <Button busy={busy} disabled={!day || day >= lock.data.today || (reopening && !reason.trim())} onClick={() => save(day)}>
                  Lưu khóa sổ
                </Button>
                {cur && (
                  <Button kind="secondary" busy={busy} disabled={!reason.trim()} onClick={() => save(null)}>
                    Bỏ khóa sổ
                  </Button>
                )}
              </div>
            </>
          ) : (
            <p className="small muted">Chỉ người quản lý công ty, chi nhánh mới đặt hoặc bỏ khóa sổ.</p>
          )}
        </div>
      )}
    </Page>
  );
}
