import { describe, expect, it } from 'vitest';
import { Decimal } from '@vin/shared';
import { claimMissing, isExcluded, pickPolicy, warrantyAlerts, warrantyState } from '../services/warranty-rules.js';

describe('bảo hành: luật', () => {
  it('chọn chính sách theo đầu mã dài nhất; hạn theo tháng và km', () => {
    const p = [
      { modelPrefix: 'EH', months: 24 },
      { modelPrefix: 'EH9M', months: 36 },
    ];
    expect(pickPolicy(p, 'eh9m_2026')!.months).toBe(36);
    expect(pickPolicy(p, 'XX')).toBeNull();
    const at = new Date('2026-12-06T00:00:00Z');
    expect(warrantyState({ start: new Date('2024-01-01T00:00:00Z'), months: 36, maxKm: 30000, odometer: 1000, at }).status).toBe('valid');
    expect(warrantyState({ start: new Date('2024-01-01T00:00:00Z'), months: 24, maxKm: null, odometer: null, at }).status).toBe('expired');
    expect(warrantyState({ start: new Date('2026-01-01T00:00:00Z'), months: 36, maxKm: 30000, odometer: 31000, at }).reason).toContain('km');
    expect(warrantyState({ start: null, months: 36, maxKm: null, odometer: null, at }).status).toBe('unknown');
  });
  it('hạng mục không bảo hành: cờ danh mục hoặc tên', () => {
    expect(isExcluded({ wtyExcluded: false, name: 'Má phanh trước' })).toBe(true);
    expect(isExcluded({ wtyExcluded: true, name: 'Gương' })).toBe(true);
    expect(isExcluded({ wtyExcluded: false, name: 'Bộ điều khiển' })).toBe(false);
  });
  it('hồ sơ thiếu gì; cảnh báo', () => {
    expect(claimMissing({ lines: [{ id: 'a', lineType: 'part', productCode: 'P', qty: new Decimal(2), scrapped: 1 }], odometer: null, photos: 0, faultCodes: 1 })).toEqual(['số km', 'P: còn 1 phụ tùng cũ chưa quét vào kho xác', 'ảnh']);
    const now = new Date('2026-12-20T00:00:00Z');
    const a = warrantyAlerts({
      ros: [
        { id: 'r1', roNo: 'R1', status: 'closed', closedAt: new Date('2026-12-10T00:00:00Z'), dmsRoNo: null, wtyLines: 1, missingScrap: 0 },
        { id: 'r2', roNo: 'R2', status: 'closed', closedAt: new Date('2026-12-10T00:00:00Z'), dmsRoNo: 'L2', wtyLines: 1, missingScrap: 0 },
        { id: 'r3', roNo: 'R3', status: 'done', closedAt: null, dmsRoNo: null, wtyLines: 1, missingScrap: 1 },
      ],
      wcs: [{ dmsWcNo: 'W2', dmsRoNo: 'L2', totalRequested: new Decimal(100), approvedAmount: new Decimal(80), rejected: false }],
      decided: new Set(),
      scrap: [{ id: 's1', productCode: 'P', oldSerial: 'S', at: new Date('2026-08-01T00:00:00Z') }],
      now,
    });
    expect(a.map((x) => `${x.code}:${x.refId}`)).toEqual(['WTY_NO_CLAIM:r1', 'APV_WTY_DIFF:r2', 'SCRAP_MISSING:r3', 'SCRAP_AGING:s1']);
  });
});
