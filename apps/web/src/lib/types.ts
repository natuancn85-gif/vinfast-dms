/** Kiểu dữ liệu API dùng ở nhiều màn hình (chỉ phần màn hình đọc). */
import type { AlertRow } from '../components/AlertList';

export interface AreaCount {
  area: string;
  name: string;
  red: number;
  yellow: number;
}
export interface AlertSummary {
  red: number;
  yellow: number;
  areas: AreaCount[];
}
export interface Board {
  items: AlertRow[];
  summary: AlertSummary;
}
export interface ApprovalItem {
  kind: 'shift_cash_diff' | 'vehicle_discount' | 'count_diff' | 'request';
  id: string;
  title: string;
  amount: string | null;
  level: 'manager' | 'owner';
  since: string;
  ageDays: number;
  action: string;
}
export interface AgentCommand {
  id: string;
  kind: string;
  params: Record<string, unknown>;
  source: 'user' | 'ai';
  prompt: string | null;
  status: 'pending' | 'executed' | 'rejected' | 'failed';
  requestedBy: string | null;
  decidedBy: string | null;
  reason: string | null;
  result: unknown;
  error: string | null;
  createdAt: string;
}
export interface AgentKind {
  kind: string;
  title: string;
  permission: string;
  needsApproval: boolean;
}
