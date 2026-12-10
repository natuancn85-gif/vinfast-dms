/**
 * W34 — Nhân viên như KiotViet: Bảng hoa hồng (hiện theo hàng hóa hoặc theo nhân viên áp dụng), Doanh số và hoa hồng theo người bán.
 * Ô mức hoa hồng gõ "2%" là phần trăm doanh thu dòng hàng, gõ "50000" là số tiền mỗi đơn vị bán; xóa trống là bỏ mức.
 * Mức theo mã hàng hơn mức theo nhóm hàng hơn mức "Mọi hàng".
 */
import { vnDay } from '@vin/shared';
import { Fragment, useEffect, useState } from 'react';
import { CheckList, ChipPick, FilterGroup, ListLayout, SearchBar, TimeFilter, matchText, timeDefault, timeRange, usePager } from '../components/ListKit';
import { Button, ErrorBox, Input, Loading, Notice, Page, Select } from '../components/ui';
import { api } from '../lib/api';
import { fmtDateTime, fmtMoney, fmtQty } from '../lib/format';
import { Link } from '../lib/router';
import { useSession } from '../lib/session';
import { useApi } from '../lib/use-api';
import type { ProductRow } from './Products';
import { KvRow, Modal } from '../components/Modal';

interface Table {
  id: string;
  name: string;
  active: boolean;
  note: string | null;
  rules: number;
  staff: number;
}
interface Rule {
  id: string;
  tableId: string;
  groupName: string | null;
  productCode: string | null;
  kind: 'pct' | 'amount';
  value: string;
}
const ruleText = (r?: Rule) => (!r ? '' : r.kind === 'pct' ? `${Number(r.value)}%` : String(Math.round(Number(r.value))));
/** "2%" → phần trăm; "50000" / "50.000" → số tiền; trống → bỏ. */
function parseCell(s: string): { kind: 'pct' | 'amount'; value: string | null } | Error {
  const t = s.trim().replace(/\s/g, '');
  if (!t) return { kind: 'pct', value: null };
  if (t.endsWith('%')) {
    const n = t.slice(0, -1).replace(',', '.');
    if (!/^\d{1,3}(\.\d{1,2})?$/.test(n) || Number(n) > 100) return new Error('Phần trăm từ 0 đến 100, tối đa 2 số lẻ.');
    return { kind: 'pct', value: n };
  }
  const n = t.replace(/[.,đ₫]/g, '');
  if (!/^\d{1,12}$/.test(n)) return new Error('Gõ "2%" (phần trăm) hoặc số tiền như "50000".');
  return { kind: 'amount', value: n };
}

function Tabs({ at }: { at: 'tables' | 'report' }) {
  return (
    <div className="chips">
      <Link to="/commissions" className={`chip${at === 'tables' ? ' on' : ''}`}>
        Bảng hoa hồng
      </Link>
      <Link to="/commissions/report" className={`chip${at === 'report' ? ' on' : ''}`}>
        Doanh số, hoa hồng theo nhân viên
      </Link>
    </div>
  );
}

/** Ô mức hoa hồng, lưu khi rời ô hoặc Enter. */
function Cell({ table, rule, target, canEdit, onSaved, hint }: { hint?: string; table: string; rule?: Rule; target: { groupName?: string; productCode?: string }; canEdit: boolean; onSaved: (msg: string | Error) => void }) {
  const [v, setV] = useState(ruleText(rule));
  useEffect(() => setV(ruleText(rule)), [rule]);
  const save = async () => {
    if (v.trim() === ruleText(rule)) return;
    const p = parseCell(v);
    if (p instanceof Error) return onSaved(p);
    try {
      await api(`/commissions/tables/${table}/rules`, { method: 'PUT', body: { rules: [{ ...target, kind: p.kind, value: p.value }] } });
      onSaved('Cập nhật dữ liệu thành công');
    } catch (e) {
      onSaved(e as Error);
    }
  };
  return (
    <input
      className="pb-cell"
      aria-label={`Hoa hồng ${target.productCode ?? target.groupName ?? 'mọi hàng'}`}
      placeholder={hint ?? (canEdit ? '—' : '')}
      title={hint ? `Đang theo mức chung: ${hint}` : undefined}
      value={v}
      disabled={!canEdit}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => void save()}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
    />
  );
}

export function Commissions() {
  const { can } = useSession();
  const canEdit = can('commission.update');
  const tables = useApi<Table[]>('/commissions/tables');
  const [mode, setMode] = useState<'items' | 'staff'>('items');
  const [pick, setPick] = useState<string[]>([]);
  const [group, setGroup] = useState('');
  const [text, setText] = useState('');
  const [deb, setDeb] = useState('');
  const [msg, setMsg] = useState<string | Error | null>(null);
  const [newName, setNewName] = useState<string | null>(null);
  useEffect(() => {
    const t = setTimeout(() => setDeb(text.trim()), 300);
    return () => clearTimeout(t);
  }, [text]);
  useEffect(() => {
    if (!pick.length && tables.data?.length) setPick(tables.data.filter((t) => t.active).slice(0, 3).map((t) => t.id));
  }, [tables.data, pick.length]);
  const cols = (tables.data ?? []).filter((t) => pick.includes(t.id));
  const rules = useApi<Rule[]>(cols.length ? '/commissions/rules' : null, { tables: cols.map((t) => t.id).join(',') });
  const filters = useApi<{ groups: { name: string; n: number }[] }>('/catalog/product-filters');
  const [page, setPage] = useState(0);
  const size = 20;
  useEffect(() => setPage(0), [deb, group]);
  const items = useApi<{ rows: ProductRow[]; total: number }>(mode === 'items' ? '/catalog/products' : null, Object.fromEntries(Object.entries({ q: deb, group, kinds: 'vehicle,battery,part,accessory,external', limit: String(size), offset: String(page * size) }).filter(([, v]) => v)) as Record<string, string>);
  const staff = useApi<{ id: string; name: string; username: string; tableId: string | null }[]>(mode === 'staff' ? '/commissions/staff' : null);
  const ruleOf = (t: string, g?: string | null, c?: string | null) => (rules.data ?? []).find((r) => r.tableId === t && (r.groupName ?? null) === (g ?? null) && (r.productCode ?? null) === (c ?? null));
  const saved = (m: string | Error) => {
    setMsg(m);
    if (!(m instanceof Error)) rules.reload();
  };
  useEffect(() => {
    if (typeof msg === 'string') {
      const t = setTimeout(() => setMsg(null), 2500);
      return () => clearTimeout(t);
    }
  }, [msg]);
  const addTable = async () => {
    try {
      const r = await api<{ id: string }>('/commissions/tables', { body: { name: newName!.trim() } });
      setNewName(null);
      setPick((p) => [...p, r.id]);
      tables.reload();
    } catch (e) {
      setMsg(e as Error);
    }
  };
  const groups = (filters.data?.groups ?? []).map((g) => g.name);
  const staffFiltered = (staff.data ?? []).filter((s) => matchText(text, [s.name, s.username]));
  return (
    <Page title="Bảng hoa hồng">
      <Tabs at="tables" />
      {msg instanceof Error ? <ErrorBox error={msg} /> : msg ? <div className="toast">{msg}</div> : null}
      <ListLayout
        filters={
          <>
            <FilterGroup title="Kiểu hiển thị">
              <ChipPick
                options={
                  [
                    ['items', 'Hàng hóa'],
                    ['staff', 'Nhân viên áp dụng'],
                  ] as const
                }
                value={mode}
                onChange={setMode}
              />
            </FilterGroup>
            <FilterGroup title="Bảng hoa hồng">
              {(tables.data ?? []).length ? <CheckList options={(tables.data ?? []).map((t) => [t.id, `${t.name}${t.active ? '' : ' (ngừng)'}`] as const)} value={pick} onChange={setPick} /> : <span className="small muted">Chưa có bảng</span>}
              {canEdit &&
                (newName === null ? (
                  <Button kind="ghost" onClick={() => setNewName('')}>
                    ⊕ Thêm bảng
                  </Button>
                ) : (
                  <Modal
                    title="Thêm bảng hoa hồng"
                    size="sm"
                    note="Tạo bảng xong, gõ mức hoa hồng theo nhóm hàng hoặc từng mã ở bảng bên phải, rồi gán nhân viên ở chế độ Nhân viên áp dụng."
                    onClose={() => setNewName(null)}
                    footer={
                      <>
                        <Button kind="secondary" onClick={() => setNewName(null)}>
                          Bỏ qua
                        </Button>
                        <Button disabled={newName.trim().length < 2} onClick={() => void addTable()}>
                          Lưu
                        </Button>
                      </>
                    }
                  >
                    <KvRow label="Tên bảng" req hint="Ít nhất 2 ký tự, không trùng bảng đã có.">
                      <Input aria-label="Tên bảng hoa hồng" autoFocus maxLength={80} placeholder="Bán lẻ, Bán xe, Xưởng…" value={newName} onChange={(e) => setNewName(e.target.value)} />
                    </KvRow>
                    {msg instanceof Error && <ErrorBox error={msg} />}
                  </Modal>
                ))}
            </FilterGroup>
            {mode === 'items' && (
              <FilterGroup title="Nhóm hàng">
                <Select aria-label="Nhóm hàng" value={group} onChange={(e) => setGroup(e.target.value)}>
                  <option value="">Tất cả</option>
                  {groups.map((g) => (
                    <option key={g} value={g}>
                      {g}
                    </option>
                  ))}
                </Select>
              </FilterGroup>
            )}
            <p className="small muted">Gõ "2%" là phần trăm doanh thu dòng hàng, gõ "50000" là tiền mỗi cái bán ra; xóa trống là bỏ. Mức theo mã hơn mức theo nhóm hơn mức "Mọi hàng".</p>
          </>
        }
        search={<SearchBar label={mode === 'items' ? 'Tìm hàng' : 'Tìm nhân viên'} placeholder={mode === 'items' ? 'Theo mã, tên hàng' : 'Theo tên nhân viên'} value={text} onChange={setText} />}
        actions={!canEdit ? <span className="small muted">Chỉ người quản lý nhân viên sửa được mức hoa hồng.</span> : undefined}
      >
        <ErrorBox error={tables.error ?? rules.error} onRetry={tables.reload} />
        {!cols.length && tables.data && <Notice>Tick một bảng hoa hồng ở bên trái (hoặc bấm "Thêm bảng") để đặt mức.</Notice>}
        {mode === 'items' && cols.length > 0 && (
          <>
            <div className="inv-table card">
              <table className="table">
                <thead>
                  <tr>
                    <th>Mức chung, theo nhóm hàng</th>
                    {cols.map((t) => (
                      <th key={t.id}>{t.name}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {['', ...(group ? [group] : groups)].map((g) => (
                    <tr key={g || '*'}>
                      <td>{g ? `Nhóm: ${g}` : <strong>Mọi hàng</strong>}</td>
                      {cols.map((t) => (
                        <td key={t.id}>
                          <Cell table={t.id} rule={ruleOf(t.id, g || null, null)} target={g ? { groupName: g } : {}} canEdit={canEdit} onSaved={saved} />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="inv-table card">
              <table className="table">
                <thead>
                  <tr>
                    <th>Mã hàng</th>
                    <th>Tên hàng</th>
                    <th>Nhóm</th>
                    <th className="num">Giá bán chung</th>
                    <th className="num">Giá vốn</th>
                    {cols.map((t) => (
                      <th key={t.id}>{t.name}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {items.loading && !items.data && (
                    <tr>
                      <td colSpan={5 + cols.length}>
                        <Loading />
                      </td>
                    </tr>
                  )}
                  {(items.data?.rows ?? []).map((it) => (
                    <tr key={it.id}>
                      <td className="mono">{it.productCode}</td>
                      <td>{it.name}</td>
                      <td className="small">{it.groupName ?? ''}</td>
                      <td className="num">{it.retailPrice ? fmtMoney(it.retailPrice) : ''}</td>
                      <td className="num">{it.cost ? fmtMoney(it.cost) : ''}</td>
                      {cols.map((t) => {
                        const own = ruleOf(t.id, null, it.productCode);
                        const inherit = ruleOf(t.id, it.groupName ?? null, null) ?? ruleOf(t.id, null, null);
                        return (
                          <td key={t.id}>
                            {/* Chưa đặt riêng: ô mờ hiện mức đang theo (nhóm hoặc mọi hàng). */}
                            <Cell table={t.id} rule={own} hint={inherit ? ruleText(inherit) : undefined} target={{ productCode: it.productCode }} canEdit={canEdit} onSaved={saved} />
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="inv-pager">
                <button type="button" className="btn btn-ghost" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
                  ‹
                </button>
                <span>
                  Trang {page + 1} / {Math.max(1, Math.ceil((items.data?.total ?? 0) / size))} · {items.data?.total ?? 0} hàng
                </span>
                <button type="button" className="btn btn-ghost" disabled={(page + 1) * size >= (items.data?.total ?? 0)} onClick={() => setPage((p) => p + 1)}>
                  ›
                </button>
              </div>
            </div>
          </>
        )}
        {mode === 'staff' && (
          <div className="inv-table card">
            <table className="table">
              <thead>
                <tr>
                  <th>Nhân viên</th>
                  <th>Tên đăng nhập</th>
                  <th>Bảng hoa hồng áp dụng</th>
                </tr>
              </thead>
              <tbody>
                <tr className="inv-total">
                  <td>{staffFiltered.length} nhân viên</td>
                  <td colSpan={2} />
                </tr>
                {staffFiltered.map((s) => (
                  <tr key={s.id}>
                    <td>{s.name}</td>
                    <td className="mono">{s.username}</td>
                    <td>
                      <Select
                        aria-label={`Bảng hoa hồng của ${s.name}`}
                        value={s.tableId ?? ''}
                        disabled={!canEdit}
                        onChange={(e) =>
                          void api(`/commissions/staff/${s.id}`, { method: 'PUT', body: { tableId: e.target.value || null } }).then(
                            () => (setMsg('Cập nhật dữ liệu thành công'), staff.reload(), tables.reload()),
                            (er: Error) => setMsg(er),
                          )
                        }
                      >
                        <option value="">Không tính hoa hồng</option>
                        {(tables.data ?? [])
                          .filter((t) => t.active || t.id === s.tableId)
                          .map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.name}
                            </option>
                          ))}
                      </Select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </ListLayout>
    </Page>
  );
}

interface ReportRow {
  sellerId: string | null;
  name: string;
  tableName: string | null;
  docs: number;
  revenue: string;
  commission: string;
  lines: { doc: string; kind: string; at: string; productCode: string; name: string; qty: string; revenue: string; rule: string; commission: string }[];
}

export function CommissionReport() {
  const [time, setTime] = useState(timeDefault('month'));
  const [text, setText] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const range = timeRange(time);
  const today = vnDay(new Date()); // W44 vòng 2 (Gemini): ngày giờ Việt Nam, không lấy ngày UTC (trước 7 giờ sáng bị lùi 1 ngày)
  const r = useApi<ReportRow[]>('/commissions/report', { from: range.from ?? '2020-01-01', to: range.to ?? today });
  const rows = (r.data ?? []).filter((x) => matchText(text, [x.name, x.tableName, ...x.lines.flatMap((l) => [l.doc, l.productCode, l.name])]));
  const { view, pager } = usePager(rows, 'nhân viên', JSON.stringify([text, time]));
  const sum = (k: 'revenue' | 'commission') => rows.reduce((a, x) => a + BigInt(x[k]), 0n).toString();
  return (
    <Page title="Doanh số, hoa hồng theo nhân viên">
      <Tabs at="report" />
      <ListLayout
        filters={
          <>
            <FilterGroup title="Thời gian">
              <TimeFilter value={time} onChange={setTime} />
            </FilterGroup>
            <p className="small muted">Tính theo người bán trên hóa đơn: hóa đơn bán đồ (trừ hàng khách trả lại) và đơn bán xe chưa hủy (xe và hàng bán kèm), theo ngày lập.</p>
          </>
        }
        search={<SearchBar label="Tìm nhân viên" placeholder="Theo tên nhân viên, mã hóa đơn, hàng…" value={text} onChange={setText} />}
      >
        <ErrorBox error={r.error} onRetry={r.reload} />
        {r.loading && !r.data && <Loading />}
        {r.data && (
          <div className="inv-table card">
            <table className="table">
              <thead>
                <tr>
                  <th>Nhân viên bán</th>
                  <th>Bảng hoa hồng</th>
                  <th className="num">Số hóa đơn</th>
                  <th className="num">Doanh thu</th>
                  <th className="num">Hoa hồng</th>
                </tr>
              </thead>
              <tbody>
                <tr className="inv-total">
                  <td>{rows.length} nhân viên</td>
                  <td />
                  <td className="num">{rows.reduce((a, x) => a + x.docs, 0)}</td>
                  <td className="num">{fmtMoney(sum('revenue'))}</td>
                  <td className="num">{fmtMoney(sum('commission'))}</td>
                </tr>
                {view.map((x) => (
                  <Fragment key={x.sellerId ?? '-'}>
                    <tr className="clickable" onClick={() => setOpen(open === x.sellerId ? null : x.sellerId)}>
                      <td>
                        <strong>{x.name}</strong>
                      </td>
                      <td>{x.tableName ?? <span className="muted">chưa áp bảng</span>}</td>
                      <td className="num">{x.docs}</td>
                      <td className="num">{fmtMoney(x.revenue)}</td>
                      <td className="num">{fmtMoney(x.commission)}</td>
                    </tr>
                    {open === x.sellerId && (
                      <tr>
                        <td colSpan={5}>
                          <table className="table">
                            <thead>
                              <tr>
                                <th>Hóa đơn</th>
                                <th>Lúc</th>
                                <th>Mã hàng</th>
                                <th>Tên hàng</th>
                                <th className="num">SL</th>
                                <th className="num">Doanh thu</th>
                                <th>Mức áp</th>
                                <th className="num">Hoa hồng</th>
                              </tr>
                            </thead>
                            <tbody>
                              {x.lines.map((l, i) => (
                                <tr key={i}>
                                  <td className="mono">{l.doc}</td>
                                  <td>{fmtDateTime(l.at)}</td>
                                  <td className="mono">{l.productCode}</td>
                                  <td>{l.name}</td>
                                  <td className="num">{fmtQty(l.qty)}</td>
                                  <td className="num">{fmtMoney(l.revenue)}</td>
                                  <td className="small">{l.rule}</td>
                                  <td className="num">{fmtMoney(l.commission)}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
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
