/**
 * W28 — Thiết lập giá (anh dặn: đổi giá hàng hóa và giá xe ở đây; chương trình giảm giá thiết lập ở đây). Theo màn Thiết lập giá KiotViet:
 * bảng mã hàng có giá vốn, giá bán hiện tại, ô giá mới gõ thẳng trên dòng; "Lưu giá đã sửa" lưu một lần cho mọi dòng đã gõ.
 * Giá mới thêm dòng lịch sử (không sửa giá cũ). Tab 2: chương trình giảm giá / hỗ trợ bán xe VinFast.
 */
import { useEffect, useState } from 'react';
import { ITEM_KIND_LABEL, type ItemKind } from '@vin/shared';
import { Button, ErrorBox, Input, Loading, Notice, Page, Select } from '../components/ui';
import { api } from '../lib/api';
import { fmtMoney } from '../lib/format';
import { useApi } from '../lib/use-api';
import { BulkPrices } from './Catalog';
import { Policies } from './Claims';
import type { ProductRow } from './Products';

const KINDS: ItemKind[] = ['vehicle', 'battery', 'part', 'accessory', 'external'];
const dots = (s: string) => s.replace(/\B(?=(\d{3})+(?!\d))/g, '.');

export function Pricing() {
  const [tab, setTab] = useState<'price' | 'promo'>('price');
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  const [kind, setKind] = useState<ItemKind | ''>('');
  const [group, setGroup] = useState('');
  const [limit, setLimit] = useState(100);
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [branchOnly, setBranchOnly] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [bulk, setBulk] = useState(false);
  const [key, setKey] = useState(() => crypto.randomUUID());
  useEffect(() => {
    const t = setTimeout(() => setQ(text.trim()), 350);
    return () => clearTimeout(t);
  }, [text]);
  const groups = useApi<{ id: string; name: string }[]>('/catalog/groups');
  const r = useApi<{ rows: ProductRow[]; total: number }>('/catalog/products', Object.fromEntries(Object.entries({ q, kinds: kind, groupName: group, limit: String(limit) }).filter(([, v]) => v)) as Record<string, string>);
  const changed = Object.entries(edits).filter(([, v]) => v && v !== '0');
  const save = async () => {
    const rows = r.data?.rows ?? [];
    setBusy(true);
    setErr(null);
    try {
      const lines = changed.map(([id, price]) => ({ productCode: rows.find((x) => x.id === id)!.productCode, price }));
      const res = await api<{ saved: number }>('/catalog/items/prices/bulk', { body: { kind: 'retail', branchOnly, note: note.trim() || undefined, lines }, idempotencyKey: key });
      setMsg(`Đã đặt giá mới cho ${res.saved} mã. Giá cũ vẫn giữ trong lịch sử.`);
      setEdits({});
      setKey(crypto.randomUUID());
      r.reload();
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Page title="Thiết lập giá">
      <div className="wh-tabs" role="tablist">
        <button type="button" className={`wh-tab${tab === 'price' ? ' on' : ''}`} onClick={() => setTab('price')}>
          <strong>Bảng giá hàng hóa, giá xe</strong>
          <span className="small">Đổi giá bán lẻ phụ tùng, phụ kiện, quà, xe, pin</span>
        </button>
        <button type="button" className={`wh-tab${tab === 'promo' ? ' on' : ''}`} onClick={() => setTab('promo')}>
          <strong>Chương trình giảm giá</strong>
          <span className="small">Chương trình VinFast áp khi bán xe</span>
        </button>
      </div>
      {tab === 'promo' && (
        <>
          <Notice>Chương trình ở đây hiện ra khi bán xe (Bán hàng → Chương trình giảm giá VinFast), tự lọc theo đầu mã xe và ngày hiệu lực. Bấm một dòng để sửa hoặc đặt ngày kết thúc.</Notice>
          <Policies open />
        </>
      )}
      {tab === 'price' && (
        <>
          {msg && <Notice tone="ok">{msg}</Notice>}
          {bulk && <BulkPrices onCancel={() => setBulk(false)} onSaved={(m) => (setMsg(m), setBulk(false), r.reload())} />}
          <div className="card row">
            <Input aria-label="Tìm hàng để đặt giá" placeholder="Tìm mã, tên, nhóm, loại xe, màu…" value={text} onChange={(e) => setText(e.target.value)} style={{ flex: 1 }} />
            <Select aria-label="Loại hàng" value={kind} onChange={(e) => setKind(e.target.value as ItemKind | '')}>
              <option value="">Mọi loại</option>
              {KINDS.map((k) => (
                <option key={k} value={k}>
                  {ITEM_KIND_LABEL[k]}
                </option>
              ))}
            </Select>
            <Select aria-label="Nhóm hàng" value={group} onChange={(e) => setGroup(e.target.value)}>
              <option value="">Mọi nhóm</option>
              {(groups.data ?? []).map((g) => (
                <option key={g.id}>{g.name}</option>
              ))}
            </Select>
            <Button kind="secondary" onClick={() => setBulk(true)}>
              Dán bảng giá từ Excel
            </Button>
          </div>
          <ErrorBox error={r.error} onRetry={r.reload} />
          {r.loading && !r.data && <Loading />}
          {r.data && (
            <div className="inv-table card">
              <table className="table">
                <thead>
                  <tr>
                    <th>Mã hàng</th>
                    <th>Tên hàng</th>
                    <th>Loại</th>
                    <th style={{ textAlign: 'right' }}>Giá vốn</th>
                    <th style={{ textAlign: 'right' }}>Giá bán hiện tại</th>
                    <th style={{ width: 170 }}>Giá mới</th>
                  </tr>
                </thead>
                <tbody>
                  {r.data.rows.map((it) => (
                    <tr key={it.id} className={edits[it.id] ? 'is-open' : ''}>
                      <td className="mono">{it.productCode}</td>
                      <td>{it.name}</td>
                      <td>{ITEM_KIND_LABEL[it.kind]}</td>
                      <td style={{ textAlign: 'right' }}>{it.cost ? fmtMoney(it.cost) : ''}</td>
                      <td style={{ textAlign: 'right' }}>{it.retailPrice ? fmtMoney(it.retailPrice) : <span className="muted">chưa có</span>}</td>
                      <td>
                        <Input
                          aria-label={`Giá mới ${it.productCode}`}
                          inputMode="numeric"
                          placeholder={it.retailPrice ? dots(it.retailPrice) : 'Gõ giá'}
                          value={edits[it.id] ? dots(edits[it.id]!) : ''}
                          onChange={(e) => setEdits((x) => ({ ...x, [it.id]: e.target.value.replace(/\D/g, '').slice(0, 12) }))}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {r.data && r.data.rows.length < r.data.total && (
            <Button kind="ghost" onClick={() => setLimit((l) => l + 100)}>
              Xem thêm ({r.data.total - r.data.rows.length} mã nữa)
            </Button>
          )}
          <div className="card stack sale-pay" style={{ position: 'sticky', bottom: 8 }}>
            <div className="row">
              <strong>{changed.length ? `Đã gõ giá mới cho ${changed.length} mã` : 'Gõ giá mới vào cột "Giá mới" rồi bấm Lưu'}</strong>
              <Input aria-label="Ghi chú đổi giá" placeholder="Ghi chú (VD: VinFast tăng giá từ 01/12)" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} style={{ flex: 1 }} />
              <label className="row">
                <input type="checkbox" checked={branchOnly} onChange={(e) => setBranchOnly(e.target.checked)} /> Chỉ chi nhánh đang chọn
              </label>
              <Button busy={busy} disabled={!changed.length} onClick={save}>
                Lưu giá đã sửa
              </Button>
            </div>
            <ErrorBox error={err} />
          </div>
        </>
      )}
    </Page>
  );
}
