/**
 * W46 (anh dặn): "Tìm phụ tùng" theo như Tìm xe: gõ một ô (mã, tên, vị trí kệ, không cần dấu), bấm Chi nhánh / Loại / Nhóm
 * là ra ngay còn bao nhiêu. Xem chi nhánh đang chọn hoặc tất cả chi nhánh. Chỉ đọc, không giá vốn.
 * Dữ liệu: /inventory/parts-stock (mọi mã phụ tùng / phụ kiện / hàng ngoài + tồn ở từng chi nhánh).
 */
import { Decimal, ITEM_KIND_LABEL, type ItemKind } from '@vin/shared';
import { useMemo, useState } from 'react';
import { matchText, usePager } from '../components/ListKit';
import { Button, DataTable, Empty, ErrorBox, Input, Loading, Page } from '../components/ui';
import { useSession } from '../lib/session';
import { FIND_MODES, ModeSwitch } from '../components/ModeSwitch';
import { useApi } from '../lib/use-api';
import { Chips, countBy } from './FindCar';

export interface PartStock {
  productCode: string;
  name: string;
  kind: string;
  groupName: string | null;
  brand: string | null;
  location: string | null;
  /** Tồn theo id chi nhánh (chuỗi số). */
  stock: Record<string, string>;
}
const NO_GROUP = 'Chưa xếp nhóm';

/** Tồn của một mã ở các chi nhánh đang xem ('' = tất cả). */
export function qtyIn(p: PartStock, branch: string): Decimal {
  if (branch) return new Decimal(p.stock[branch] ?? '0');
  return Object.values(p.stock).reduce((s, v) => s.plus(v), new Decimal(0));
}

const fmtQty = (d: Decimal) => d.toNumber().toLocaleString('vi-VN');

export function FindPart() {
  const { branch: here } = useSession();
  const r = useApi<{ branches: { branchId: string; name: string }[]; items: PartStock[] }>('/inventory/parts-stock');
  const [br, setBr] = useState(() => here?.branchId ?? '');
  const [q, setQ] = useState('');
  const [kind, setKind] = useState('');
  const [group, setGroup] = useState('');
  const [onlyHave, setOnlyHave] = useState(true);

  const branches = r.data?.branches ?? [];
  const all = useMemo(() => r.data?.items ?? [], [r.data]);
  const multi = branches.length > 1;
  const nameOf = (id: string) => (branches.find((b) => b.branchId === id)?.name ?? '') + (id === here?.branchId ? ' (đang chọn)' : '');
  const found = all.filter((p) => matchText(q, [p.productCode, p.name, p.groupName, p.brand, p.location]));
  const grp = (p: PartStock) => p.groupName?.trim() || NO_GROUP;
  const has = (p: PartStock, b: string) => qtyIn(p, b).gt(0);
  const inKind = (p: PartStock) => !kind || p.kind === kind;
  const inGroup = (p: PartStock) => !group || grp(p) === group;

  // Nút đếm số MÃ còn hàng theo các lọc còn lại.
  const branchOpts: [string, number][] = branches.map((b) => [b.branchId, found.filter((p) => inKind(p) && inGroup(p) && has(p, b.branchId)).length]);
  const kinds = countBy(found.filter((p) => inGroup(p) && has(p, br)), (p) => p.kind, [...new Set(all.map((p) => p.kind))]);
  const groups = countBy(found.filter((p) => inKind(p) && has(p, br)), grp, [...new Set(all.filter(inKind).map(grp))]);
  const shown = found.filter((p) => inKind(p) && inGroup(p) && (!onlyHave || has(p, br)));
  const units = shown.reduce((s, p) => s.plus(qtyIn(p, br)), new Decimal(0));
  const pager = usePager(shown, 'mã', `${br}|${q}|${kind}|${group}|${onlyHave}`);
  const perBranch = multi && !br;
  const reset = () => (setQ(''), setKind(''), setGroup(''));

  return (
    <Page
      title="Tìm phụ tùng"
      actions={
        <>
          {/* W49 (anh dặn): một nút ở thanh dưới điện thoại cho cả Tìm xe và Tìm phụ tùng, chuyển ở đây. */}
          <ModeSwitch label="Tìm gì" modes={FIND_MODES} current="part" />
          {(q || kind || group) && (
          <Button kind="ghost" onClick={reset}>
            Xóa lọc
          </Button>
          )}
        </>
      }
    >
      <div className="card stack find-car">
        <Input aria-label="Tìm phụ tùng" autoFocus placeholder="Gõ mã, tên phụ tùng hoặc vị trí kệ (VD: má phanh, lốp, kệ A1)" value={q} onChange={(e) => setQ(e.target.value)} />
        {multi && <Chips label="Chi nhánh" all="Tất cả chi nhánh" options={branchOpts} value={br} onChange={setBr} show={nameOf} />}
        <Chips label="Loại" all="Tất cả" options={kinds} value={kind} onChange={(v) => (setKind(v), setGroup(''))} show={(k) => ITEM_KIND_LABEL[k as ItemKind] ?? k} />
        <Chips label="Nhóm" all="Tất cả" options={groups} value={group} onChange={setGroup} />
        <label className="row small">
          <input type="checkbox" checked={onlyHave} onChange={(e) => setOnlyHave(e.target.checked)} /> Chỉ hiện mã còn hàng
        </label>
      </div>
      <ErrorBox error={r.error} onRetry={r.reload} />
      {r.loading && !all.length ? (
        <Loading />
      ) : (
        <>
          <div className="find-total" role="status" aria-label="Số phụ tùng">
            <span>
              {[multi ? (br ? nameOf(br) : 'Tất cả chi nhánh') : '', kind ? ITEM_KIND_LABEL[kind as ItemKind] : 'Tất cả loại', group].filter(Boolean).join(' · ')}
            </span>
            <strong>{shown.length ? `${shown.length} mã · còn ${fmtQty(units)} cái` : 'Không có'}</strong>
          </div>
          <section className="card stack">
            {shown.length ? (
              <>
                <DataTable
                  rows={pager.view}
                  rowKey={(p) => p.productCode}
                  columns={[
                    { key: 'c', label: 'Mã', render: (p) => <span className="mono">{p.productCode}</span> },
                    { key: 'n', label: 'Tên', render: (p) => <strong>{p.name}</strong> },
                    { key: 'g', label: 'Nhóm', render: (p) => p.groupName ?? '' },
                    { key: 'l', label: 'Vị trí', render: (p) => p.location ?? '' },
                    ...(perBranch
                      ? branches.map((b) => ({ key: `b-${b.branchId}`, label: b.name, align: 'right' as const, render: (p: PartStock) => fmtQty(qtyIn(p, b.branchId)) }))
                      : []),
                    {
                      key: 'q',
                      label: perBranch ? 'Tổng' : 'Còn',
                      align: 'right' as const,
                      render: (p) => <strong className={qtyIn(p, br).gt(0) ? '' : 'error'}>{qtyIn(p, br).gt(0) ? fmtQty(qtyIn(p, br)) : 'hết'}</strong>,
                    },
                  ]}
                />
                {pager.pager}
              </>
            ) : (
              <Empty>Không có phụ tùng hợp. Thử bỏ bớt lọc, bỏ tick "Chỉ hiện mã còn hàng" hoặc gõ khác.</Empty>
            )}
          </section>
        </>
      )}
    </Page>
  );
}
