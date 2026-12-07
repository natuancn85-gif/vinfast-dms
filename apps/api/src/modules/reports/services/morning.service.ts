/**
 * T14 — Báo sáng cho chủ / quản lý: hôm qua bán được bao nhiêu, cảnh báo đỏ mới, việc chờ duyệt, VinFast còn nợ / mình còn nợ VinFast.
 * Q9 (nhận qua kênh nào) chưa trả lời → mặc định xem trên web; kèm `text` ngắn để chép gửi Zalo khi cần.
 */
import type { Db } from '@vin/db';
import { Decimal, formatDate, vnDay } from '@vin/shared';
import { alertStats, approvalsInbox } from '../../alerts/index.js';
import { loadReceivables } from '../../claims/index.js';
import { openItems, syncReconAlerts } from '../../vf-ledger/index.js';
import { dailyReport } from './daily.service.js';

const fmt = (v: Decimal | string) => new Decimal(v).toFixed(0).replace(/\B(?=(\d{3})+(?!\d))/g, '.');

export async function morningBrief(db: Db, branchId: string, now: Date) {
  const yesterday = vnDay(new Date(now.getTime() - 86_400_000));
  // W16: cảnh báo theo ngày (đối soát VinFast quá hạn trả lời) tính lại mỗi sáng, không chờ ai mở màn đối soát.
  await db.transaction((tx) => syncReconAlerts(tx, branchId, now));
  const [day, alerts, approvals, vfDms, open] = await Promise.all([
    dailyReport(db, branchId, yesterday),
    alertStats(db, branchId, now),
    approvalsInbox(db, branchId, now),
    loadReceivables(db, branchId, now),
    openItems(db, branchId, now),
  ]);
  const vfOwesBook = open.filter((o) => o.account !== 'ap_vf').reduce((s, o) => s.plus(o.open), new Decimal(0));
  const weOweVf = open.filter((o) => o.account === 'ap_vf').reduce((s, o) => s.plus(o.open), new Decimal(0));
  const revenue = Object.entries(day.revenue).filter(([k]) => k !== 'vat').reduce((s, [, v]) => s.plus(v), new Decimal(0));
  const [y, m, d] = yesterday.split('-');
  const text = [
    `Báo sáng ${formatDate(now)}`,
    `Hôm qua ${d}/${m}/${y}: doanh thu ${fmt(revenue)}đ (xe ${fmt(day.revenue.vehicle)}, quầy ${fmt(day.revenue.retail)}, xưởng ${fmt(day.revenue.service)}); tiền mặt thu ${fmt(day.cashIn)}đ.`,
    `Cảnh báo đang mở: ${alerts.open.red} đỏ, ${alerts.open.yellow} vàng (mới 24 giờ: ${alerts.opened24h}, đã xử lý: ${alerts.resolved24h}).`,
    ...alerts.newRed.slice(0, 5).map((a) => `- ${a.title}: ${a.message}`),
    ...(alerts.handClosedRed.length ? [`Cảnh báo đỏ bị đóng tay (chưa chắc đã hết lệch): ${alerts.handClosedRed.length}.`] : []),
    ...alerts.handClosedRed.slice(0, 5).map((a) => `- ${a.title} (${a.by}: ${a.note ?? ''}): ${a.message}`),
    ...(alerts.snoozedRed.length ? [`Cảnh báo đỏ đang tạm ẩn: ${alerts.snoozedRed.length}.`] : []),
    ...alerts.snoozedRed.slice(0, 5).map((a) => `- ${a.title}: ${a.message}`),
    ...(alerts.snoozedYellowCount ? [`Cảnh báo vàng đang tạm ẩn: ${alerts.snoozedYellowCount}.`] : []),
    ...alerts.snoozedYellow.slice(0, 3).map((a) => `- ${a.title}: ${a.message}`),
    approvals.length ? `Chờ duyệt: ${approvals.length} việc.` : 'Không có việc chờ duyệt.',
    `VinFast còn nợ (theo file DMS): ${fmt(vfDms.grand)}đ; theo sổ: ${fmt(vfOwesBook)}đ. Mình còn nợ VinFast: ${fmt(weOweVf)}đ.`,
  ].join('\n');
  return {
    day: yesterday,
    sales: day,
    alerts,
    approvals: { count: approvals.length, oldestDays: approvals[0]?.ageDays ?? 0 },
    vinfast: { owesByDms: vfDms.grand.toFixed(0), owesByBook: vfOwesBook.toFixed(0), weOwe: weOweVf.toFixed(0) },
    text,
  };
}
