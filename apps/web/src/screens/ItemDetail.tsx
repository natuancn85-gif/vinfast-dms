/**
 * W36 (anh dặn, mẫu KiotViet): bấm một hàng trong Hàng hóa thì mở chi tiết ngay dưới dòng, có các tab:
 * Thông tin (xem nhanh, nút Chỉnh sửa), Thẻ kho (mọi giao dịch nhập, xuất, bán, trả, chuyển, hủy, kiểm kho của mã này ở chi nhánh),
 * Tồn kho (tồn ở từng chi nhánh, từng kho).
 */
import { useState } from 'react';
import { Decimal, DOC_TYPES, ITEM_KIND_LABEL } from '@vin/shared';
import { Button, ErrorBox, Loading, Select } from '../components/ui';
import { fmtDateTime, fmtMoney, fmtQty } from '../lib/format';
import { useApi } from '../lib/use-api';
import { useSession } from '../lib/session';
import { EditItem } from './Catalog';
import type { ProductRow } from './Products';

interface CardRow {
  docNo: string;
  docType: string;
  txnTime: string;
  warehouse: string;
  serial: string | null;
  qty: string;
  unitCost: string | null;
  balance: string;
  whBalance: string;
  note: string | null;
}
interface BranchStock {
  branchId: string;
  branch: string;
  total: string;
  warehouses: { name: string; kind: string; qty: string }[];
}

const docLabel = (t: string) => (DOC_TYPES as Record<string, string>)[t] ?? t;

function Info({ it, onEdit }: { it: ProductRow; onEdit: () => void }) {
  const f = (label: string, v: string | number | null | undefined) => (
    <div className="idt-f">
      <span className="idt-l">{label}</span>
      <span className="idt-v">{v === null || v === undefined || v === '' ? <span className="muted">Chưa có</span> : v}</span>
    </div>
  );
  return (
    <div className="stack">
      <div className="idt-head">
        <h3>{it.name}</h3>
        <span className="small muted">
          Nhóm hàng: {it.groupName ?? 'Chưa có'} · {ITEM_KIND_LABEL[it.kind]}
          {it.isGift ? ' · Quà tặng' : ''}
          {!it.active ? ' · Ngừng kinh doanh' : ''}
        </span>
      </div>
      <div className="idt-grid">
        {f('Mã hàng', it.productCode)}
        {f('Mã vạch', (it.barcodes ?? []).join(', '))}
        {f('Tồn kho (chi nhánh này)', fmtQty(it.onHand))}
        {f('Định mức tồn', it.minStock || it.maxStock ? `${it.minStock ?? 0} - ${it.maxStock ?? 0}` : '')}
        {f('Giá vốn', it.cost ? fmtMoney(it.cost) : '')}
        {f('Giá bán', it.retailPrice ? fmtMoney(it.retailPrice) : '')}
        {f('Thương hiệu', it.brand)}
        {f('Kho', it.homeWarehouse ?? (it.isGift ? 'Kho quà tặng' : it.kind === 'vehicle' ? 'Kho xe' : 'Kho phụ tùng'))}
        {f('Vị trí (kệ)', it.location)}
        {f('Nhà cung cấp', it.supplier)}
        {f('Đơn vị', it.uom)}
        {f('Thuế VAT', it.vatRate == null ? '' : `${it.vatRate}%`)}
        {f('Ghi chú', it.note)}
        {f('Tên trên DMS', it.dmsName)}
      </div>
      <div className="row idt-actions">
        <span className="spacer" />
        <Button onClick={onEdit}>Chỉnh sửa</Button>
      </div>
    </div>
  );
}

function Card({ it }: { it: ProductRow }) {
  const [wh, setWh] = useState('');
  const r = useApi<{ total: number; rows: CardRow[] }>('/inventory/item-card', { productCode: it.productCode, ...(wh ? { warehouse: wh } : {}) });
  const whs = Object.keys(it.byWarehouse ?? {});
  return (
    <div className="stack">
      <div className="row">
        <Select aria-label="Thẻ kho của kho" value={wh} onChange={(e) => setWh(e.target.value)} style={{ maxWidth: 260 }}>
          <option value="">Mọi kho của chi nhánh</option>
          {[...new Set([...whs, ...(r.data?.rows ?? []).map((x) => x.warehouse)])].map((w) => (
            <option key={w} value={w}>
              {w}
            </option>
          ))}
        </Select>
        <span className="small muted">Mới nhất ở trên. Tồn cuối tính dồn từ chứng từ đầu tiên.</span>
      </div>
      <ErrorBox error={r.error} />
      {r.loading && !r.data && <Loading />}
      {r.data && (r.data.rows.length === 0 ? (
        <p className="muted">Chưa có giao dịch nào của mã này ở chi nhánh.</p>
      ) : (
        <div className="inv-table">
          <table className="table">
            <thead>
              <tr>
                <th>Chứng từ</th>
                <th>Thời gian</th>
                <th>Loại giao dịch</th>
                <th>Kho</th>
                <th className="num">Giá vốn</th>
                <th className="num">Số lượng</th>
                <th className="num">Tồn cuối kho</th>
                <th className="num">Tồn cuối</th>
              </tr>
            </thead>
            <tbody>
              {r.data.rows.map((x, i) => (
                <tr key={`${x.docNo}-${i}`}>
                  <td className="mono">{x.docNo}</td>
                  <td>{fmtDateTime(x.txnTime)}</td>
                  <td>
                    {docLabel(x.docType)}
                    {x.serial && <div className="small muted mono">{x.serial}</div>}
                  </td>
                  <td>{x.warehouse}</td>
                  <td className="num">{x.unitCost ? fmtMoney(x.unitCost) : ''}</td>
                  <td className={`num ${Number(x.qty) < 0 ? 'neg' : 'pos'}`}>{Number(x.qty) > 0 ? `+${fmtQty(x.qty)}` : fmtQty(x.qty)}</td>
                  <td className="num">{fmtQty(x.whBalance)}</td>
                  <td className="num">
                    <b>{fmtQty(x.balance)}</b>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {r.data.total > r.data.rows.length && <p className="small muted">Đang hiện {r.data.rows.length} / {r.data.total} dòng mới nhất.</p>}
        </div>
      ))}
    </div>
  );
}

function StockAll({ it }: { it: ProductRow }) {
  const { branch } = useSession();
  const r = useApi<BranchStock[]>('/inventory/item-stock', { productCode: it.productCode });
  const whNames = [...new Set((r.data ?? []).flatMap((b) => b.warehouses.map((w) => w.name)))];
  const total = (r.data ?? []).reduce((s, b) => s.plus(b.total), new Decimal(0)).toString();
  return (
    <div className="stack">
      <ErrorBox error={r.error} />
      {r.loading && !r.data && <Loading />}
      {r.data && (
        <div className="inv-table">
          <table className="table">
            <thead>
              <tr>
                <th>Chi nhánh</th>
                {whNames.map((w) => (
                  <th key={w} className="num">
                    {w}
                  </th>
                ))}
                <th className="num">Tổng tồn</th>
              </tr>
            </thead>
            <tbody>
              {r.data.map((b) => (
                <tr key={b.branchId} className={b.branchId === branch?.branchId ? 'is-open' : ''}>
                  <td>
                    <b>{b.branch}</b>
                    {b.branchId === branch?.branchId && <span className="small muted"> (đang chọn)</span>}
                  </td>
                  {whNames.map((w) => {
                    const q = b.warehouses.find((x) => x.name === w)?.qty ?? '0';
                    return (
                      <td key={w} className={`num${Number(q) === 0 ? ' muted' : ''}`}>
                        {fmtQty(q)}
                      </td>
                    );
                  })}
                  <td className="num">
                    <b>{fmtQty(b.total)}</b>
                  </td>
                </tr>
              ))}
              <tr className="inv-total-row">
                <td>
                  <b>Tổng mọi chi nhánh</b>
                </td>
                {whNames.map((w) => (
                  <td key={w} className="num">
                    {fmtQty((r.data ?? []).reduce((s, b) => s + Number(b.warehouses.find((x) => x.name === w)?.qty ?? 0), 0))}
                  </td>
                ))}
                <td className="num">
                  <b>{fmtQty(total)}</b>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function ItemDetail({ it, onSaved, onClose }: { it: ProductRow; onSaved: (msg: string) => void; onClose: () => void }) {
  const [tab, setTab] = useState<'info' | 'card' | 'stock' | 'edit'>('info');
  const tabs: [typeof tab, string][] = [
    ['info', 'Thông tin'],
    ['card', 'Thẻ kho'],
    ['stock', 'Tồn kho'],
  ];
  return (
    <div className="idt">
      <div className="idt-tabs" role="tablist">
        {tabs.map(([k, l]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} className={`idt-tab${tab === k ? ' on' : ''}`} onClick={() => setTab(k)}>
            {l}
          </button>
        ))}
        <span className="spacer" />
        <button type="button" className="link-btn" onClick={onClose}>
          Đóng
        </button>
      </div>
      <div className="idt-body">
        {tab === 'info' && <Info it={it} onEdit={() => setTab('edit')} />}
        {tab === 'card' && <Card it={it} />}
        {tab === 'stock' && <StockAll it={it} />}
        {tab === 'edit' && <EditItem item={it} onClose={() => setTab('info')} onSaved={onSaved} />}
      </div>
    </div>
  );
}
