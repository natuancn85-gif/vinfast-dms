/** Danh sách cảnh báo theo đối tượng (05 mục 4). Dữ liệu từ GET /alerts (T14): API đã gắn tên, việc cần làm, số ngày. */
import { fmtDateTime } from '../lib/format';
import { Link } from '../lib/router';
import { Empty } from './ui';

export interface AlertRow {
  id: string;
  code: string;
  title: string;
  severity: 'red' | 'yellow' | string;
  areaName?: string;
  message: string;
  todo?: string;
  refId?: string | null;
  dmsRef?: string | null;
  openedAt: string;
  ageDays: number;
  assignee?: string | null;
  snoozed?: boolean;
}

export function AlertList({ alerts, compact }: { alerts: AlertRow[]; compact?: boolean }) {
  if (!alerts.length) return <Empty>Không có cảnh báo.</Empty>;
  return (
    <ul className="alert-list">
      {alerts.map((a) => (
        <li key={a.id} className={`alert alert-${a.severity}`}>
          <Link to={`/alerts/${a.id}`}>
            <strong>{a.title}</strong>
            {!compact && <span className="alert-msg">{a.message}</span>}
            <span className="muted small">
              {a.ageDays > 0 ? `${a.ageDays} ngày · ` : ''}
              {fmtDateTime(a.openedAt)}
              {a.assignee ? ` · giao ${a.assignee}` : ''}
              {!compact && a.todo ? ` · ${a.todo}` : ''}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
