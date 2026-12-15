/**
 * Cổng giá trị lệch kiểm kê (W51 vòng 7, tiêu chí 4.12 — không vòng import).
 * Hộp "Chờ duyệt" của module alerts cần giá trị lệch của phiên kiểm kê (module inventory), còn inventory lại cần
 * `syncAlerts` của alerts. Để alerts không import inventory, inventory tự đăng ký hàm tính khi nạp (count.service.ts).
 */
import type { Db, Tx, stockCounts } from '@vin/db';
import type { Decimal } from '@vin/shared';

export type CountValuer = (q: Db | Tx, count: typeof stockCounts.$inferSelect) => Promise<Decimal>;

let valuer: CountValuer | null = null;

export function provideCountValuer(fn: CountValuer) {
  valuer = fn;
}

export function countDiffValueOf(q: Db | Tx, count: typeof stockCounts.$inferSelect): Promise<Decimal> {
  if (!valuer) throw new Error('Module kho chưa nạp: chưa có hàm tính giá trị lệch kiểm kê.');
  return valuer(q, count);
}
