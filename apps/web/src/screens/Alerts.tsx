/** Bảng lệch (T14): mọi cảnh báo của chi nhánh theo nhóm, đỏ trước, lâu trước. Bấm nhóm để lọc. */
import { useState } from 'react';
import { AlertList } from '../components/AlertList';
import { Button, ErrorBox, Loading, Page, Select } from '../components/ui';
import type { Board } from '../lib/types';
import { useApi } from '../lib/use-api';

export function Alerts() {
  const [area, setArea] = useState('');
  const [severity, setSeverity] = useState('');
  const [status, setStatus] = useState<'open' | 'resolved'>('open');
  const [snoozed, setSnoozed] = useState(false);
  // Tổng theo nhóm luôn lấy không lọc nhóm, để chip vẫn đủ.
  const all = useApi<Board>('/alerts', { status, snoozed: snoozed ? '1' : '' });
  const list = useApi<Board>('/alerts', { area, severity, status, snoozed: snoozed ? '1' : '' });
  const sum = all.data?.summary;

  return (
    <Page
      title="Bảng lệch"
      actions={
        <Button kind="ghost" onClick={() => (all.reload(), list.reload())}>
          Tải lại
        </Button>
      }
    >
      {sum && status === 'open' && (
        <p>
          <span className="badge sev-red">{sum.red} đỏ</span> <span className="badge sev-yellow">{sum.yellow} vàng</span>
        </p>
      )}
      <div className="chips">
        <button type="button" className={`chip${area === '' ? ' on' : ''}`} onClick={() => setArea('')}>
          Tất cả
        </button>
        {sum?.areas.map((a) => (
          <button key={a.area} type="button" className={`chip${area === a.area ? ' on' : ''}`} onClick={() => setArea(a.area)}>
            {a.name} {a.red > 0 && <span className="sev-red-text">{a.red}</span>}
            {a.yellow > 0 && <span className="sev-yellow-text"> {a.yellow}</span>}
          </button>
        ))}
      </div>
      <div className="row filters">
        <Select value={severity} onChange={(e) => setSeverity(e.target.value)} aria-label="Mức">
          <option value="">Mọi mức</option>
          <option value="red">Đỏ</option>
          <option value="yellow">Vàng</option>
        </Select>
        <Select value={status} onChange={(e) => setStatus(e.target.value as 'open' | 'resolved')} aria-label="Trạng thái">
          <option value="open">Đang mở</option>
          <option value="resolved">Đã xử lý</option>
        </Select>
        <label className="row small">
          <input type="checkbox" checked={snoozed} onChange={(e) => setSnoozed(e.target.checked)} /> Gồm cả đang tạm ẩn
        </label>
      </div>
      <ErrorBox error={list.error} onRetry={list.reload} />
      {list.loading && !list.data ? <Loading /> : list.data && <AlertList alerts={list.data.items} />}
    </Page>
  );
}
