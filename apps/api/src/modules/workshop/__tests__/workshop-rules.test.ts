import { describe, expect, it } from 'vitest';
import { Decimal } from '@vin/shared';
import { allocateIssue, allocateReturn, partsMismatch, workshopAlerts } from '../services/workshop-rules.js';

const D = (n: number) => new Decimal(n);
const L = (id: string, qty: number, issued: number, returned = 0) => ({ id, productCode: 'P', qty: D(qty), qtyIssued: D(issued), qtyReturned: D(returned) });

describe('xưởng: luật', () => {
  it('chia xuất theo dòng; phần vượt cần duyệt', () => {
    const a = allocateIssue([L('a', 2, 1), L('b', 3, 0)], D(5));
    expect(a.parts.map((p) => [p.lineId, p.qty.toNumber()])).toEqual([
      ['a', 1],
      ['b', 3],
    ]);
    expect(a.over.toNumber()).toBe(1);
    expect(allocateIssue([], D(1)).over.toNumber()).toBe(1);
  });
  it('trả từ dòng cuối; trả quá số đã xuất → null', () => {
    expect(allocateReturn([L('a', 2, 2), L('b', 3, 1)], D(2))!.map((p) => [p.lineId, p.qty.toNumber()])).toEqual([
      ['b', 1],
      ['a', 1],
    ]);
    expect(allocateReturn([L('a', 2, 2, 1)], D(2))).toBeNull();
  });
  it('đóng lệnh: xuất − trả phải bằng số dùng', () => {
    expect(partsMismatch([L('a', 2, 3, 1), L('b', 2, 3)]).map((m) => m.net.toNumber())).toEqual([3]);
  });
  it('cảnh báo quá hẹn, khách nợ lâu', () => {
    const now = new Date('2026-12-20T00:00:00Z');
    const a = workshopAlerts(
      [
        { id: '1', roNo: 'R1', vin: 'V', status: 'in_progress', promisedAt: new Date('2026-12-19T00:00:00Z'), closedAt: null, debt: D(0), customerDebt: D(0) },
        { id: '2', roNo: 'R2', vin: 'V', status: 'closed', promisedAt: null, closedAt: new Date('2026-12-01T00:00:00Z'), debt: D(100), customerDebt: D(100) },
        { id: '3', roNo: 'R3', vin: 'V', status: 'closed', promisedAt: null, closedAt: new Date('2026-12-01T00:00:00Z'), debt: D(100), customerDebt: D(0) },
      ],
      now,
    );
    expect(a.map((x) => `${x.code}:${x.refId}`)).toEqual(['RO_LATE:1', 'WS_DEBT_OPEN:2']);
  });
});
