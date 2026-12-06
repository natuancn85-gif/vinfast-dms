import { Decimal } from '@vin/shared';
import { describe, expect, it } from 'vitest';
import { dateTime } from '../src/normalize.js';
import { indexDeliveryVins, lookupVin, reconcileSales, reconcileWorkOrders, type DmsLsc, type PmRepairOrder } from '../src/reconcile.js';

const d = (s: string) => dateTime(s)!;
const V1 = 'RPXV6AAA000000001';
const V2 = 'RPXV6AAA000000002';
const V3 = 'RPXV6AAA000000003';

describe('tự gắn Số LSC vào lệnh phần mềm', () => {
  const now = d('07/12/2026 08:00');
  const alertsFrom = d('01/12/2026');

  it('ghép theo Số khung + ngày; hai lệnh cùng xe ghép theo giờ', () => {
    const pm: PmRepairOrder[] = [
      { id: 'RO-1', vin: V1, openedAt: d('06/12/2026 08:00'), closedAt: null, dmsRoNo: null, total: null },
      { id: 'RO-2', vin: V1, openedAt: d('06/12/2026 15:00'), closedAt: null, dmsRoNo: null, total: null },
    ];
    const dms: DmsLsc[] = [
      { roNo: 'WO-B', vin: V1, openedAt: d('06/12/2026 15:20'), dmsStatus: 'Phát hành', total: null },
      { roNo: 'WO-A', vin: V1, openedAt: d('06/12/2026 08:15'), dmsStatus: 'Phát hành', total: null },
    ];
    const r = reconcileWorkOrders(pm, dms, { now, alertsFrom });
    expect(r.links).toEqual([
      { roId: 'RO-1', roNo: 'WO-A' },
      { roId: 'RO-2', roNo: 'WO-B' },
    ]);
    expect(r.alerts).toEqual([]);
  });

  it('báo đủ 4 loại lệch', () => {
    const pm: PmRepairOrder[] = [
      { id: 'RO-1', vin: V1, openedAt: d('05/12/2026 09:00'), closedAt: null, dmsRoNo: null, total: null }, // chưa lên DMS
      { id: 'RO-2', vin: V2, openedAt: d('04/12/2026 09:00'), closedAt: d('05/12/2026 16:00'), dmsRoNo: 'WO-2', total: new Decimal(500000) }, // DMS chưa đóng, lệch tiền
    ];
    const dms: DmsLsc[] = [
      { roNo: 'WO-2', vin: V2, openedAt: d('04/12/2026 09:10'), dmsStatus: 'Quyết toán', total: new Decimal(450000) },
      { roNo: 'WO-3', vin: V3, openedAt: d('06/12/2026 10:00'), dmsStatus: 'Phát hành', total: null }, // xưởng làm thẳng trên DMS
      { roNo: 'WO-OLD', vin: V3, openedAt: d('10/11/2026 10:00'), dmsStatus: 'Phát hành', total: null }, // lệnh treo cũ, chưa bật cảnh báo
    ];
    const codes = reconcileWorkOrders(pm, dms, { now, alertsFrom }).alerts.map((a) => `${a.code}:${a.refId ?? a.dmsRef}`);
    expect(codes.sort()).toEqual(['DMS_RO_NOT_IN_APP:WO-3', 'RO_DMS_MISMATCH:RO-2', 'RO_DMS_NOT_CLOSED:RO-2', 'RO_NOT_IN_DMS:RO-1']);
  });

  it('lệnh mở hôm nay chưa lên DMS thì chưa báo', () => {
    const pm: PmRepairOrder[] = [{ id: 'RO-1', vin: V1, openedAt: d('07/12/2026 07:30'), closedAt: null, dmsRoNo: null, total: null }];
    expect(reconcileWorkOrders(pm, [], { now, alertsFrom }).alerts).toEqual([]);
  });
});

describe('tự gắn Mã đơn hàng DMS vào đơn bán xe', () => {
  it('trước ghép xe: theo SĐT + Mẫu xe + ngày', () => {
    const r = reconcileSales(
      [{ id: 'S-1', customerPhone: '0912345678', model: 'EH9M_2026', createdAt: d('05/12/2026 10:00'), vin: null, dmsSoCode: null, confirmedAt: d('05/12/2026 10:00') }],
      [{ soCode: 'N64702VSO26120011', customerPhone: '0912345678', model: 'EH9M_2026', createdAt: d('05/12/2026 10:20'), vin: null, dmsStatus: 'Mới' }],
      { now: d('06/12/2026 08:00'), alertsFrom: d('01/12/2026') },
    );
    expect(r.links).toEqual([{ saleId: 'S-1', soCode: 'N64702VSO26120011' }]);
    expect(r.alerts).toEqual([]);
  });
});

describe('nhận xe: quét số khung biết thuộc DO nào', () => {
  const idx = indexDeliveryVins([{ doNo: '6013069398', vin: V1, productCode: 'EH9M', dmsStatus: 'PGI', receivedAt: null }]);
  it('xe có trong DO', () => expect(lookupVin(idx, V1, new Set())).toEqual({ ok: true, doNo: '6013069398', productCode: 'EH9M' }));
  it('xe lạ thì chặn', () => expect(lookupVin(idx, V2, new Set())).toMatchObject({ ok: false, code: 'VEH_NOT_IN_ANY_DO' }));
  it('xe đã nhận', () => expect(lookupVin(idx, V1, new Set([V1]))).toMatchObject({ ok: false, code: 'VEH_ALREADY_RECEIVED' }));
});
