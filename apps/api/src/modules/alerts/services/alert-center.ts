/**
 * Trung tâm cảnh báo (Bảng lệch, T14 làm giao diện). Module đăng ký luật cảnh báo, gọi `sync` với kết quả mới nhất:
 * mở cảnh báo mới, KHÔNG mở trùng cái đang mở, tự đóng cái không còn đúng.
 */
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { alerts, type Tx } from '@vin/db';
import type { AlertDto as Alert } from '@vin/shared';

const keyOf = (a: { code: string; refId?: string | null; dmsRef?: string | null }) => [a.code, a.refId ?? '', a.dmsRef ?? ''].join('|');

export async function syncAlerts(tx: Tx, p: { branchId: string; codes: readonly string[]; current: Alert[]; now: Date; resolvedBy: string }) {
  const open = await tx
    .select()
    .from(alerts)
    .where(and(eq(alerts.branchId, p.branchId), inArray(alerts.code, [...p.codes]), isNull(alerts.resolvedAt)));
  const want = new Set(p.current.map(keyOf));
  const have = new Set(open.map(keyOf));
  let opened = 0;
  let closed = 0;
  for (const a of open) {
    if (want.has(keyOf(a))) continue;
    await tx.update(alerts).set({ resolvedAt: p.now, resolvedBy: p.resolvedBy }).where(eq(alerts.id, a.id));
    closed++;
  }
  for (const a of p.current) {
    if (have.has(keyOf(a))) continue;
    // Hai lần đồng bộ cùng lúc: chỉ mục alerts_open_key_uq chặn trùng, lần sau bỏ qua (W10b).
    await tx.insert(alerts).values({ code: a.code, branchId: p.branchId, refId: a.refId ?? null, dmsRef: a.dmsRef ?? null, message: a.message }).onConflictDoNothing();
    have.add(keyOf(a));
    opened++;
  }
  return { opened, closed };
}
