/**
 * Sự kiện `dms.<mã màn hình>.upserted`: Cổng DMS vừa cập nhật bản sao DMS của một màn hình.
 * Module nghiệp vụ đăng ký bộ ghép ở thư mục `dms/` của mình (quy ước 05 mục 3), chạy trong CÙNG giao dịch nhận file.
 */
import type { Tx } from '@vin/db';
import type { Alert } from '@vin/dms';

export interface DmsUpsertedEvent {
  /** Mã màn hình (QT-00), ví dụ `work_orders`. */
  screen: string;
  branchId: string | null;
  batchId: string;
  tx: Tx;
  now: Date;
}

export interface DmsMatchResult {
  /** Số chứng từ PM vừa được gắn mã DMS. */
  linked: number;
  alerts: Alert[];
  /** Kiểm tra 13/12 (vòng 12, lỗi 2): câu báo cho người thả file (VD giá hạ quá 10% chưa áp dụng). */
  notices?: string[];
}

export type DmsMatcher = (e: DmsUpsertedEvent) => Promise<DmsMatchResult>;

export const dmsEventName = (screen: string) => `dms.${screen}.upserted`;

export class DmsEventBus {
  private readonly handlers = new Map<string, DmsMatcher[]>();

  on(event: string, handler: DmsMatcher): void {
    const list = this.handlers.get(event) ?? [];
    list.push(handler);
    this.handlers.set(event, list);
  }

  async emit(e: DmsUpsertedEvent): Promise<DmsMatchResult> {
    const out: DmsMatchResult & { notices: string[] } = { linked: 0, alerts: [], notices: [] };
    for (const h of this.handlers.get(dmsEventName(e.screen)) ?? []) {
      const r = await h(e);
      out.linked += r.linked;
      out.alerts.push(...r.alerts);
      out.notices.push(...(r.notices ?? []));
    }
    return out;
  }
}
