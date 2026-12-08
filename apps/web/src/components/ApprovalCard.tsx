/** Một việc chờ duyệt (ca lệch tiền, ưu đãi xe, kiểm kê lệch): nút to, dùng được trên điện thoại. */
import { useState } from 'react';
import { api } from '../lib/api';
import { fmtDateTime, fmtMoney } from '../lib/format';
import type { ApprovalItem } from '../lib/types';
import { Button, ErrorBox, Input } from './ui';

const KIND: Record<ApprovalItem['kind'], string> = { shift_cash_diff: 'Kết ca', vehicle_discount: 'Ưu đãi bán xe', count_diff: 'Kiểm kê', request: 'Xin duyệt' };
const PATH: Record<ApprovalItem['kind'], (id: string) => string> = {
  shift_cash_diff: (id) => `/cash/shifts/${id}/approve`,
  vehicle_discount: (id) => `/vehicle-sales/${id}/approve`,
  count_diff: (id) => `/inventory/counts/${id}/decision`,
  request: (id) => `/approvals/requests/${id}/decision`,
};
/** Loại có nút "Không duyệt". */
const CAN_REJECT = new Set<ApprovalItem['kind']>(['count_diff', 'request', 'shift_cash_diff']);

export function ApprovalCard({ item, canDecide, onDone }: { item: ApprovalItem; canDecide: boolean; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const [note, setNote] = useState('');
  const ownerOnly = item.level === 'owner';
  const go = async (approve: boolean) => {
    setBusy(true);
    setErr(null);
    try {
      // W14: ca kết lệch: "Cho đếm lại" mở lại ca để thu ngân đếm lại (thay vì ghi lệch vào chi phí).
      // W19: cho đếm lại ca lệch phải ghi lý do cụ thể (không tự điền chữ chung chung).
      if (!approve && item.kind === 'shift_cash_diff') await api(`/cash/shifts/${item.id}/recount`, { body: { reason: note.trim() } });
      else await api(PATH[item.kind](item.id), { body: CAN_REJECT.has(item.kind) ? { approve, note: note.trim() || undefined } : {} });
      onDone();
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="card approval">
      <div className="row">
        <span className="badge badge-store">{KIND[item.kind]}</span>
        {ownerOnly && <span className="badge sev-red">Chủ đại lý duyệt</span>}
        <span className="muted small">
          {fmtDateTime(item.since)}
          {item.ageDays > 0 && ` · chờ ${item.ageDays} ngày`}
        </span>
      </div>
      <strong>{item.title}</strong>
      {item.amount && <span>{fmtMoney(item.amount)}</span>}
      {CAN_REJECT.has(item.kind) && canDecide && <Input placeholder={item.kind === 'shift_cash_diff' ? 'Lý do (bắt buộc khi cho đếm lại: lệch ở khoản nào)' : 'Ghi chú (không bắt buộc)'} value={note} onChange={(e) => setNote(e.target.value)} />}
      <ErrorBox error={err} />
      {canDecide && (
        <div className="row">
          <Button busy={busy} onClick={() => go(true)}>
            Duyệt
          </Button>
          {CAN_REJECT.has(item.kind) && (
            <Button kind="secondary" busy={busy} disabled={item.kind === 'shift_cash_diff' && note.trim().length < 5} onClick={() => go(false)}>
              {item.kind === 'count_diff' || item.kind === 'shift_cash_diff' ? 'Không duyệt (đếm lại)' : 'Không duyệt'}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
