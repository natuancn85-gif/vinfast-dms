/**
 * W46 (anh dặn): menu riêng "Tìm xe". Chọn loại xe, màu xe là ra ngay số xe đang có trong kho;
 * lọc được theo nhóm hàng; gõ một ô là tìm (số khung, số máy, tên xe, màu, không cần dấu). Giao diện đơn giản, nhanh.
 * W46 lần 2 (anh dặn): lọc theo chi nhánh (từng chi nhánh hoặc tất cả). "Bán xe này" chỉ cho người được phân quyền
 * bán xe ở chi nhánh đang giữ xe; không có quyền thì hiện cảnh báo. Tên màu tô đúng màu (đen chữ đen, đỏ chữ đỏ…).
 * Chỉ đọc: /catalog/items (xe trong danh mục, không giá vốn) và /vehicle-sales/stock-branches (xe còn bán được ở các chi nhánh, không giá).
 */
import { hasPermission } from '@vin/shared';
import { useMemo, useState, type ReactNode } from 'react';
import { CarColor } from '../components/CarColor';
import { matchText, usePager } from '../components/ListKit';
import { Button, DataTable, Empty, ErrorBox, Input, Loading, Notice, Page } from '../components/ui';
import { navigate } from '../lib/router';
import { useSession } from '../lib/session';
import { FIND_MODES, ModeSwitch } from '../components/ModeSwitch';
import { useApi } from '../lib/use-api';
import type { CatalogItem } from './Pos';
import { carInfo, type StockCar } from './VehicleSales';

type CarItem = CatalogItem & { groupName?: string | null };
type BranchCar = StockCar & { branchId?: string; branchName?: string };

/** Một xe trong kho, đã gắn loại xe, màu, nhóm, chi nhánh để lọc. */
export interface CarRow {
  vin: string;
  productCode: string;
  line: string;
  color: string;
  trim: string;
  group: string;
  engineNo: string | null;
  warehouse: string;
  name: string;
  branchId: string;
  branchName: string;
}

export const NO_GROUP = 'Chưa xếp nhóm';
const NO_COLOR = 'Chưa rõ màu';

/** Ghép xe trong kho với danh mục: loại xe, màu (ưu tiên màu ghi trên thẻ xe), nhóm hàng. */
export function carRows(items: CarItem[], stock: BranchCar[]): CarRow[] {
  const byCode = new Map(items.map((i) => [i.productCode, i]));
  return stock.map((s) => {
    const it = byCode.get(s.productCode);
    const info = carInfo(it ?? { productCode: s.productCode });
    return {
      vin: s.vin,
      productCode: s.productCode,
      line: info.line,
      color: s.color?.trim() || info.color || NO_COLOR,
      trim: info.trim,
      group: it?.groupName?.trim() || NO_GROUP,
      engineNo: s.engineNo,
      warehouse: s.warehouse,
      name: it?.dmsName || it?.name || s.productCode,
      branchId: s.branchId ?? '',
      branchName: s.branchName ?? '',
    };
  });
}

/** Đếm theo một khóa, giữ cả giá trị trong danh mục mà đang hết xe (đếm 0); còn xe xếp trước, rồi theo vần. */
export function countBy<T>(rows: T[], key: (r: T) => string, all: string[] = []): [string, number][] {
  const m = new Map<string, number>(all.map((k) => [k, 0]));
  for (const r of rows) m.set(key(r), (m.get(key(r)) ?? 0) + 1);
  return [...m.entries()].sort((a, b) => Number(b[1] > 0) - Number(a[1] > 0) || a[0].localeCompare(b[0], 'vi'));
}

/**
 * W46: bấm "Bán xe này". Được bán khi có quyền bán xe ở chi nhánh đang giữ xe; xe ở chi nhánh khác (mà mình có quyền ở đó)
 * thì chuyển sang chi nhánh đó rồi mở màn bán. Không có quyền thì trả câu cảnh báo. Máy chủ vẫn tự chặn khi tạo đơn.
 */
export function sellCheck(
  car: Pick<CarRow, 'branchId' | 'branchName'>,
  current: string | undefined,
  mine: { branchId: string; permissions: string[] }[],
): { ok: true; switchTo?: string } | { ok: false; why: string } {
  const b = mine.find((x) => x.branchId === car.branchId);
  if (!b || !hasPermission(b.permissions, 'vehicle_sale.create'))
    return { ok: false, why: `Bạn chưa được phân quyền bán xe ở chi nhánh ${car.branchName}. Nhờ nhân viên chi nhánh ${car.branchName} bán, hoặc làm phiếu chuyển xe về chi nhánh của mình.` };
  return car.branchId === current ? { ok: true } : { ok: true, switchTo: car.branchId };
}

export function Chips({ label, all, options, value, onChange, show = (k) => k }: { label: string; all: string; options: [string, number][]; value: string; onChange: (v: string) => void; show?: (k: string) => ReactNode }) {
  const total = options.reduce((s, [, n]) => s + n, 0);
  return (
    <div className="find-row">
      <span className="find-label">{label}</span>
      <div className="chips" role="group" aria-label={label}>
        <button type="button" className={`chip${!value ? ' on' : ''}`} aria-pressed={!value} onClick={() => onChange('')}>
          {all} · {total}
        </button>
        {options.map(([k, n]) => (
          <button key={k} type="button" className={`chip${value === k ? ' on' : ''}${n ? '' : ' chip-empty'}`} aria-pressed={value === k} onClick={() => onChange(value === k ? '' : k)}>
            {show(k)} · {n ? n : 'hết'}
          </button>
        ))}
      </div>
    </div>
  );
}

export function FindCar() {
  const { branch: here, branches: mine, selectBranch } = useSession();
  const items = useApi<CarItem[]>('/catalog/items', { kind: 'vehicle', limit: '200' });
  const stock = useApi<BranchCar[]>('/vehicle-sales/stock-branches', { branch: 'all' });
  // Mặc định xem chi nhánh đang chọn; '' = tất cả chi nhánh.
  const [br, setBr] = useState(() => here?.branchId ?? '');
  const [q, setQ] = useState('');
  const [group, setGroup] = useState('');
  const [line, setLine] = useState('');
  const [color, setColor] = useState('');
  const [warn, setWarn] = useState<string | null>(null);

  const cat = items.data ?? [];
  const rows = useMemo(() => carRows(items.data ?? [], stock.data ?? []), [items.data, stock.data]);
  const names = new Map<string, string>([...mine.map((b) => [b.branchId, b.name] as const), ...rows.map((r) => [r.branchId, r.branchName] as const)]);
  const branchLabel = (id: string) => (names.get(id) ?? '') + (id === here?.branchId ? ' (đang chọn)' : '');
  const multi = names.size > 1;
  const found = rows.filter((r) => matchText(q, [r.vin, r.engineNo, r.line, r.color, r.productCode, r.name, r.group, r.branchName]));
  const hasGroups = rows.some((r) => r.group !== NO_GROUP) || cat.some((i) => i.groupName?.trim());

  // Mỗi hàng nút đếm theo các lọc còn lại, để bấm chi nhánh, màu nào cũng thấy ngay còn bao nhiêu xe.
  const inBranch = (r: CarRow) => !br || r.branchId === br;
  const inGroup = (r: CarRow) => !group || r.group === group;
  const inLine = (r: CarRow) => !line || r.line === line;
  const inColor = (r: CarRow) => !color || r.color === color;
  const catInfo = cat.map((i) => ({ ...carInfo(i), group: i.groupName?.trim() || NO_GROUP }));
  const branchOpts = countBy(found.filter((r) => inGroup(r) && inLine(r) && inColor(r)), (r) => r.branchId, [...names.keys()]);
  const groups = countBy(found.filter((r) => inBranch(r) && inLine(r) && inColor(r)), (r) => r.group, q ? [] : [...new Set(catInfo.map((c) => c.group))]);
  const lines = countBy(found.filter((r) => inBranch(r) && inGroup(r) && inColor(r)), (r) => r.line, q ? [] : [...new Set(catInfo.filter((c) => !group || c.group === group).map((c) => c.line))]);
  const colors = countBy(
    found.filter((r) => inBranch(r) && inGroup(r) && inLine(r)),
    (r) => r.color,
    q ? [] : [...new Set(catInfo.filter((c) => (!group || c.group === group) && (!line || c.line === line)).map((c) => c.color).filter(Boolean))],
  );
  const shown = found.filter((r) => inBranch(r) && inGroup(r) && inLine(r) && inColor(r));

  // Bảng gọn: mỗi loại xe + màu + phiên bản (+ chi nhánh khi xem tất cả) một dòng, kèm số xe.
  const byBranch = multi && !br;
  const summary = countBy(shown, (r) => [r.line, r.color, r.trim, byBranch ? r.branchName : ''].join('\u0000')).map(([k, n]) => {
    const [l, c, t, b] = k.split('\u0000');
    return { key: k, line: l!, color: c!, trim: t!, branch: b!, n };
  });
  type Sum = (typeof summary)[number];
  const pager = usePager(shown, 'xe', `${br}|${q}|${group}|${line}|${color}`);
  const busy = items.loading || stock.loading;
  const reset = () => (setQ(''), setGroup(''), setLine(''), setColor(''), setWarn(null));
  const where = multi ? (br ? names.get(br) : 'Tất cả chi nhánh') : '';

  const sell = (r: CarRow) => {
    const c = sellCheck(r, here?.branchId, mine);
    if (!c.ok) return setWarn(`Số khung ${r.vin}: ${c.why}`);
    setWarn(null);
    if (c.switchTo) selectBranch(c.switchTo);
    navigate(`/sales/vehicles/new?vin=${encodeURIComponent(r.vin)}`);
  };

  return (
    <Page
      title="Tìm xe"
      actions={
        <>
          {/* W49 (anh dặn): một nút ở thanh dưới điện thoại cho cả Tìm xe và Tìm phụ tùng, chuyển ở đây. */}
          <ModeSwitch label="Tìm gì" modes={FIND_MODES} current="car" />
          {(q || group || line || color) && (
          <Button kind="ghost" onClick={reset}>
            Xóa lọc
          </Button>
          )}
        </>
      }
    >
      <div className="card stack find-car">
        <Input aria-label="Tìm xe" autoFocus placeholder="Gõ loại xe, màu, số khung hoặc số máy (VD: feliz xanh, 5 số cuối số khung)" value={q} onChange={(e) => setQ(e.target.value)} />
        {multi && <Chips label="Chi nhánh" all="Tất cả chi nhánh" options={branchOpts} value={br} onChange={(v) => (setBr(v), setWarn(null))} show={branchLabel} />}
        {hasGroups && <Chips label="Nhóm" all="Tất cả" options={groups} value={group} onChange={(v) => (setGroup(v), setLine(''), setColor(''))} />}
        <Chips label="Loại xe" all="Tất cả" options={lines} value={line} onChange={(v) => (setLine(v), setColor(''))} />
        <Chips label="Màu" all="Tất cả" options={colors} value={color} onChange={setColor} show={(k) => <CarColor name={k} />} />
      </div>
      {warn && (
        <div role="alert">
          <Notice tone="warn">{warn}</Notice>
        </div>
      )}
      <ErrorBox error={items.error ?? stock.error} onRetry={() => (items.reload(), stock.reload())} />
      {busy && !rows.length ? (
        <Loading />
      ) : (
        <>
          <div className="find-total" role="status" aria-label="Số xe">
            <span>
              {where && `${where} · `}
              {line || 'Tất cả loại xe'}
              {color && (
                <>
                  {' · '}
                  <CarColor name={color} />
                </>
              )}
            </span>
            <strong>{shown.length ? `Còn ${shown.length} xe` : 'Hết xe'}</strong>
          </div>
          {summary.length > 1 && (
            <section className="card">
              <DataTable
                rows={summary}
                rowKey={(r) => r.key}
                onRow={(r) => (setLine(r.line), setColor(r.color))}
                columns={[
                  ...(byBranch ? [{ key: 'b', label: 'Chi nhánh', render: (r: Sum) => r.branch }] : []),
                  { key: 'l', label: 'Loại xe', render: (r: Sum) => <strong>{r.line}</strong> },
                  { key: 'c', label: 'Màu', render: (r: Sum) => <CarColor name={r.color} /> },
                  { key: 't', label: 'Phiên bản', render: (r: Sum) => (r.trim ? `Bản ${r.trim}` : '') },
                  { key: 'n', label: 'Số xe', render: (r: Sum) => <strong>{r.n}</strong> },
                ]}
              />
            </section>
          )}
          <section className="card stack">
            <h2>Số khung ({shown.length})</h2>
            {shown.length ? (
              <>
                <DataTable
                  rows={pager.view}
                  rowKey={(r) => r.vin}
                  columns={[
                    { key: 'v', label: 'Số khung', render: (r) => <span className="mono">{r.vin}</span> },
                    { key: 'x', label: 'Xe', render: (r) => `${r.line}${r.trim ? ' bản ' + r.trim : ''}` },
                    { key: 'c', label: 'Màu', render: (r) => <CarColor name={r.color} /> },
                    { key: 'e', label: 'Số máy', render: (r) => <span className="mono">{r.engineNo ?? ''}</span> },
                    { key: 'w', label: multi ? 'Chi nhánh · kho' : 'Kho', render: (r) => (multi ? `${r.branchName} · ${r.warehouse}` : r.warehouse) },
                    {
                      key: 's',
                      label: '',
                      render: (r) => (
                        <Button kind="secondary" onClick={() => sell(r)}>
                          Bán xe này
                        </Button>
                      ),
                    },
                  ]}
                />
                {pager.pager}
              </>
            ) : (
              <Empty>Không có xe hợp. Thử bỏ bớt lọc hoặc gõ khác.</Empty>
            )}
          </section>
        </>
      )}
    </Page>
  );
}
