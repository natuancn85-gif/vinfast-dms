/** Báo sáng (T14): bản chữ để đọc / chép gửi nhóm Zalo, kèm số chính. Q9 chưa chốt kênh: tạm xem trên web. */
import { Button, ErrorBox, Loading, Page } from '../components/ui';
import { copyText } from '../components/CopySheet';
import { fmtDate, fmtMoney } from '../lib/format';
import { Link } from '../lib/router';
import { useApi } from '../lib/use-api';
import { useState } from 'react';

interface Morning {
  day: string;
  alerts: { open: { red: number; yellow: number }; opened24h: number; resolved24h: number };
  approvals: { count: number; oldestDays: number };
  vinfast: { owesByDms: string; owesByBook: string; weOwe: string };
  text: string;
}

export function MorningReport() {
  const m = useApi<Morning>('/reports/morning');
  const [copied, setCopied] = useState(false);
  return (
    <Page
      title="Báo sáng"
      actions={
        m.data && (
          <Button kind="secondary" onClick={async () => setCopied(await copyText(m.data!.text))}>
            {copied ? 'Đã chép' : 'Chép để gửi'}
          </Button>
        )
      }
    >
      <ErrorBox error={m.error} onRetry={m.reload} />
      {m.loading && !m.data && <Loading />}
      {m.data && (
        <>
          <p className="muted">Số liệu ngày {fmtDate(m.data.day)}</p>
          <div className="stats">
            <Link to="/alerts" className="stat">
              <span className="stat-num sev-red-text">{m.data.alerts.open.red}</span>
              <span>cảnh báo đỏ</span>
            </Link>
            <Link to="/alerts" className="stat">
              <span className="stat-num sev-yellow-text">{m.data.alerts.open.yellow}</span>
              <span>cảnh báo vàng</span>
            </Link>
            <Link to="/approvals" className="stat">
              <span className="stat-num">{m.data.approvals.count}</span>
              <span>chờ duyệt{m.data.approvals.oldestDays > 0 ? ` (lâu nhất ${m.data.approvals.oldestDays} ngày)` : ''}</span>
            </Link>
            <div className="stat">
              <span className="stat-num">{fmtMoney(m.data.vinfast.owesByBook)}</span>
              <span>VinFast còn nợ (sổ)</span>
            </div>
          </div>
          <pre className="card report-text">{m.data.text}</pre>
        </>
      )}
    </Page>
  );
}
