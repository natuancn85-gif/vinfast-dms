/**
 * W46 (anh dặn): menu riêng "Tìm xe". Chọn loại xe, màu xe là ra ngay số xe đang có trong kho chi nhánh;
 * lọc được theo nhóm hàng; gõ một ô là tìm (số khung, số máy, tên xe, màu, không cần dấu). Giao diện đơn giản, nhanh.
 * Chỉ đọc: dùng lại /catalog/items (xe trong danh mục, không có giá vốn) và /vehicle-sales/stock (xe còn bán được ở chi nhánh đang chọn).
 */
import { useMemo, useState } from 'react';
import { matchText, usePager } from '../components/ListKit';
import { Button, DataTable, Empty, ErrorBox, Input, Loading, Page } from '../components/ui';
import { navigate } from '../lib/router';
import { useSession } from '../lib/session';
import { useApi } from '../lib/use-api';
import type { CatalogItem } from './Pos';
import { carInfo, type StockCar } from './VehicleSales';

type CarItem = CatalogItem & { groupName?: string | null };

/** Một xe trong kho, đã gắn loại xe, màu, nhóm để lọc. */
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
}

export const NO_GROUP = 'Chưa xếp nhóm';
const NO_COLOR = 'Chưa rõ màu';

/** Ghép xe trong kho với danh mục: loại xe, màu (ưu tiên màu ghi trên thẻ xe), nhóm hàng. */
export function carRows(items: CarItem[], stock: StockCar[]): CarRow[] {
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
    };
  });
}

/** Đếm theo một khóa, giữ cả giá trị trong danh mục mà đang hết xe (đếm 0). */
export function countBy(rows: CarRow[], key: (r: CarRow) => string, all: string[] = []): [string, number][] {
  const m = new Map<string, number>(all.map((k) => [k, 0]));
  for (const r of rows) m.set(key(r), (m.get(key(r)) ?? 0) + 1);
  return [...m.entries()].sort((a, b) => Number(b[1] > 0) - Number(a[1] > 0) || a[0].localeCompare(b[0], 'vi'));
}

function Chips({ label, options, value, onChange }: { label: string; options: [string, number][]; value: string; onChange: (v: string) => void }) {
  const total = options.reduce((s, [, n]) => s + n, 0);
  return (
    <div className="find-row">
      <span className="find-label">{label}</span>
      <div className="chips" role="group" aria-label={label}>
        <button type="button" className={`chip${!value ? ' on' : ''}`} onClick={() => onChange('')}>
          Tất cả · {total}
        </button>
        {options.map(([k, n]) => (
          <button key={k} type="button" className={`chip${value === k ? ' on' : ''}${n ? '' : ' chip-empty'}`} aria-pressed={value === k} onClick={() => onChange(value === k ? '' : k)}>
            {k} · {n ? n : 'hết'}
          </button>
        ))}
      </div>
    </div>
  );
}

export function FindCar() {
  const { can } = useSession();
  const items = useApi<CarItem[]>('/catalog/items', {
    kind: 'vehicle',
    limit: '200',
  });
  const stock = useApi<StockCar[]>('/vehicle-sales/stock');
  const [q, setQ] = useState('');
  const [group, setGroup] = useState('');
  const [line, setLine] = useState('');
  const [color, setColor] = useState('');

  const cat = items.data ?? [];
  const rows = useMemo(() => carRows(items.data ?? [], stock.data ?? []), [items.data, stock.data]);
  const found = rows.filter((r) => matchText(q, [r.vin, r.engineNo, r.line, r.color, r.productCode, r.name, r.group]));
  const hasGroups = rows.some((r) => r.group !== NO_GROUP) || cat.some((i) => i.groupName?.trim());

  // Mỗi hàng nút đếm theo các lọc còn lại, để bấm màu nào cũng thấy ngay còn bao nhiêu xe.
  const inGroup = (r: CarRow) => !group || r.group === group;
  const inLine = (r: CarRow) => !line || r.line === line;
  const inColor = (r: CarRow) => !color || r.color === color;
  const catInfo = cat.map((i) => ({
    ...carInfo(i),
    group: i.groupName?.trim() || NO_GROUP,
  }));
  const groups = countBy(
    found.filter((r) => inLine(r) && inColor(r)),
    (r) => r.group,
    q ? [] : [...new Set(catInfo.map((c) => c.group))],
  );
  const lines = countBy(
    found.filter((r) => inGroup(r) && inColor(r)),
    (r) => r.line,
    q ? [] : [...new Set(catInfo.filter((c) => !group || c.group === group).map((c) => c.line))],
  );
  const colors = countBy(
    found.filter((r) => inGroup(r) && inLine(r)),
    (r) => r.color,
    q
      ? []
      : [
          ...new Set(
            catInfo
              .filter((c) => (!group || c.group === group) && (!line || c.line === line))
              .map((c) => c.color)
              .filter(Boolean),
          ),
        ],
  );
  const shown = found.filter((r) => inGroup(r) && inLine(r) && inColor(r));

  // Bảng gọn: mỗi loại xe + màu + phiên bản một dòng, kèm số xe.
  const summary = countBy(shown, (r) => `${r.line}\u0000${r.color}\u0000${r.trim}`).map(([k, n]) => {
    const [l, c, t] = k.split('\u0000');
    return { key: k, line: l!, color: c!, trim: t!, n };
  });
  const pager = usePager(shown, 'xe', `${q}|${group}|${line}|${color}`);
  const canSell = can('vehicle_sale.create');
  const busy = items.loading || stock.loading;
  const reset = () => (setQ(''), setGroup(''), setLine(''), setColor(''));
  const title = [line || 'Tất cả loại xe', color].filter(Boolean).join(' · ');

  return (
    <Page
      title="Tìm xe"
      actions={
        (q || group || line || color) && (
          <Button kind="ghost" onClick={reset}>
            Xóa lọc
          </Button>
        )
      }
    >
      <div className="card stack find-car">
        <Input aria-label="Tìm xe" autoFocus placeholder="Gõ loại xe, màu, số khung hoặc số máy (VD: feliz xanh, 5 số cuối số khung)" value={q} onChange={(e) => setQ(e.target.value)} />
        {hasGroups && <Chips label="Nhóm" options={groups} value={group} onChange={(v) => (setGroup(v), setLine(''), setColor(''))} />}
        <Chips label="Loại xe" options={lines} value={line} onChange={(v) => (setLine(v), setColor(''))} />
        <Chips label="Màu" options={colors} value={color} onChange={setColor} />
      </div>
      <ErrorBox error={items.error ?? stock.error} onRetry={() => (items.reload(), stock.reload())} />
      {busy && !rows.length ? (
        <Loading />
      ) : (
        <>
          <div className="find-total" role="status" aria-label="Số xe">
            <span>{title}</span>
            <strong>{shown.length ? `Còn ${shown.length} xe` : 'Hết xe'}</strong>
          </div>
          {summary.length > 1 && (
            <section className="card">
              <DataTable
                rows={summary}
                rowKey={(r) => r.key}
                onRow={(r) => (setLine(r.line), setColor(r.color))}
                columns={[
                  {
                    key: 'l',
                    label: 'Loại xe',
                    render: (r) => <strong>{r.line}</strong>,
                  },
                  { key: 'c', label: 'Màu', render: (r) => r.color },
                  {
                    key: 't',
                    label: 'Phiên bản',
                    render: (r) => (r.trim ? `Bản ${r.trim}` : ''),
                  },
                  {
                    key: 'n',
                    label: 'Số xe',
                    render: (r) => <strong>{r.n}</strong>,
                  },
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
                    {
                      key: 'v',
                      label: 'Số khung',
                      render: (r) => <span className="mono">{r.vin}</span>,
                    },
                    {
                      key: 'x',
                      label: 'Xe',
                      render: (r) => `${r.line}${r.trim ? ' bản ' + r.trim : ''}`,
                    },
                    { key: 'c', label: 'Màu', render: (r) => r.color },
                    {
                      key: 'e',
                      label: 'Số máy',
                      render: (r) => <span className="mono">{r.engineNo ?? ''}</span>,
                    },
                    { key: 'w', label: 'Kho', render: (r) => r.warehouse },
                    ...(canSell
                      ? [
                          {
                            key: 's',
                            label: '',
                            render: (r: CarRow) => (
                              <Button kind="secondary" onClick={() => navigate(`/sales/vehicles/new?vin=${encodeURIComponent(r.vin)}`)}>
                                Bán xe này
                              </Button>
                            ),
                          },
                        ]
                      : []),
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
