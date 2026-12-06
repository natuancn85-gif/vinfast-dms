import { describe, expect, it } from 'vitest';
import { Decimal } from '@vin/shared';
import { compareSaleDms, matchDmsOrders, priceVehicle, vehicleSaleAlerts } from '../services/vehicle-sale-rules.js';

const D = (n: number) => new Decimal(n);
const t = (s: string) => new Date(s);

describe('bán xe: luật', () => {
  it('giá: xe + pin − ưu đãi, tách thuế; ưu đãi quá 5% giá xe cần duyệt', () => {
    const p = priceVehicle({ listPrice: D(30_000_000), batteryPrice: D(5_000_000), discount: D(1_000_000), vatRate: 10 });
    expect([p.total.toFixed(0), p.net.toFixed(0), p.vat.toFixed(0), p.needsApproval]).toEqual(['34000000', '30909091', '3090909', false]);
    expect(priceVehicle({ listPrice: D(30_000_000), batteryPrice: D(0), discount: D(1_600_000), vatRate: 10 }).needsApproval).toBe(true);
    expect(() => priceVehicle({ listPrice: D(1), batteryPrice: D(0), discount: D(2), vatRate: 10 })).toThrow(RangeError);
  });

  it('ghép đơn DMS: giữ đã ghép, theo số khung, rồi SĐT + mẫu + ngày gần nhất; cách đều thì bỏ', () => {
    const sales = [
      { id: 'a', status: 'ordered', phone: '0900000001', model: 'M1', vin: null, createdAt: t('2026-12-05T03:00:00Z'), dmsSoCode: null },
      { id: 'b', status: 'vin_matched', phone: '0900000002', model: 'M1', vin: 'VIN2', createdAt: t('2026-12-05T03:00:00Z'), dmsSoCode: null },
      { id: 'c', status: 'ordered', phone: '0900000003', model: 'M1', vin: null, createdAt: t('2026-12-05T03:00:00Z'), dmsSoCode: null },
      { id: 'd', status: 'cancelled', phone: '0900000001', model: 'M1', vin: null, createdAt: t('2026-12-05T03:00:00Z'), dmsSoCode: null },
      { id: 'e', status: 'ordered', phone: '0900000009', model: 'M1', vin: null, createdAt: t('2026-12-01T03:00:00Z'), dmsSoCode: 'SO9' },
    ];
    const orders = [
      { dmsSoCode: 'SO1', customerPhone: '0900000001', model: 'M1', vin: null, dmsCreatedAt: t('2026-12-05T04:00:00Z') },
      { dmsSoCode: 'SO1B', customerPhone: '0900000001', model: 'M1', vin: null, dmsCreatedAt: t('2026-12-09T04:00:00Z') },
      { dmsSoCode: 'SO2', customerPhone: '0999999999', model: 'M1', vin: 'VIN2', dmsCreatedAt: t('2026-12-04T04:00:00Z') },
      { dmsSoCode: 'SO3A', customerPhone: '0900000003', model: 'M1', vin: null, dmsCreatedAt: t('2026-12-05T02:00:00Z') },
      { dmsSoCode: 'SO3B', customerPhone: '0900000003', model: 'M1', vin: null, dmsCreatedAt: t('2026-12-05T04:00:00Z') },
    ];
    expect(Object.fromEntries(matchDmsOrders(sales, orders))).toEqual({ a: 'SO1', b: 'SO2', e: 'SO9' });
  });

  it('so lệch và cảnh báo', () => {
    expect(compareSaleDms({ vin: 'V1', total: D(100), discount: D(0), batteryService: 'Thuê 1 Pin' }, { vin: 'V2', totalAmount: D(90), dealerDiscount: null, batteryService: 'thuê 1  pin' })).toHaveLength(2);
    const now = t('2026-12-10T03:00:00Z');
    const base = { model: 'M1', total: D(100), discount: D(0), batteryService: 'Thuê 1 Pin', paid: D(0), dueDate: null, vinMatchedAt: null, batteryPrice: D(0), dmsSoCode: null, dmsInvoicedAt: null, dms: null, vin: null };
    const a = vehicleSaleAlerts({
      sales: [
        { ...base, id: 's1', status: 'ordered', createdAt: t('2026-12-08T03:00:00Z'), dueDate: '2026-12-09', paid: D(10) },
        { ...base, id: 's2', status: 'vin_matched', createdAt: t('2026-12-09T20:00:00Z'), vin: 'V2', paid: D(100), vinMatchedAt: t('2026-12-06T03:00:00Z'), batteryPrice: D(5), dmsSoCode: 'SO2', dms: { vin: 'V2', totalAmount: D(100), dealerDiscount: D(0), batteryService: 'Thuê 1 Pin' } },
      ],
      dmsOrders: [
        { dmsSoCode: 'SO2', dmsCreatedAt: t('2026-12-09T03:00:00Z'), dmsStatus: 'Đã ghép xe' },
        { dmsSoCode: 'SO7', dmsCreatedAt: t('2026-12-09T03:00:00Z'), dmsStatus: 'Mới' },
        { dmsSoCode: 'SO8', dmsCreatedAt: t('2026-11-01T03:00:00Z'), dmsStatus: 'Mới' },
      ],
      alertsFrom: t('2026-12-01T00:00:00Z'),
      now,
    });
    expect(a.map((x) => `${x.code}:${x.refId ?? x.dmsRef}`).sort()).toEqual(['DEPOSIT_DUE:s1', 'DMS_SALE_NOT_IN_APP:SO7', 'MAX_ADJ_NOT_APPROVED:s2', 'PAID_NOT_DELIVERED:s2', 'SALE_NOT_IN_DMS:s1']);
  });
});
