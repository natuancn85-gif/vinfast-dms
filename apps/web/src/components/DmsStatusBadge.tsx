/** Trạng thái DMS nguyên chữ cạnh Trạng thái cửa hàng (05 mục 4). Không dịch, không ép chữ DMS. */
import { vi } from '@vin/shared';

export function DmsStatusBadge({ dmsStatus, storeStatus }: { dmsStatus: string | null | undefined; storeStatus?: string | null }) {
  return (
    <span className="status-pair">
      <span className="badge badge-dms" title="Trạng thái trên DMS">
        DMS: {dmsStatus?.trim() || '—'}
      </span>
      {storeStatus !== undefined && (
        <span className="badge badge-store" title={vi.common.storeStatus}>
          {storeStatus || '—'}
        </span>
      )}
    </span>
  );
}
