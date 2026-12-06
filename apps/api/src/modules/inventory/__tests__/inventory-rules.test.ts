import { describe, expect, it } from 'vitest';
import { Decimal } from '@vin/shared';
import { allocate, compareParts, compareVehicles, costOf, countDiffs, fastMoversDue, shelvesDue, splitValue, stuckTransfers } from '../services/inventory-rules.js';

const D = (x: string | number) => new Decimal(x);
const NOW = new Date('2026-12-07T03:00:00Z');
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000);

describe('giá vốn khi xuất', () => {
  it('bình quân, làm tròn đồng; xuất hết lấy hết giá trị', () => {
    expect(costOf(D(1), D(3), D(1000)).toString()).toBe('333');
    expect(costOf(D(2), D(3), D(1000)).toString()).toBe('667');
    expect(costOf(D(3), D(3), D(1000)).toString()).toBe('1000');
    expect(costOf(D(1), D(0), D(0)).toString()).toBe('0');
  });
  it('chia theo kệ: kệ nhiều trước; thiếu → null', () => {
    const s = [
      { locationId: 'A', qty: D(2) },
      { locationId: 'B', qty: D(5) },
      { locationId: null, qty: D(-1) },
    ];
    expect(allocate(D(6), s)!.map((x) => [x.locationId, x.qty.toString()])).toEqual([
      ['B', '5'],
      ['A', '1'],
    ]);
    expect(allocate(D(8), s)).toBeNull();
  });
  it('chia giá trị: tổng đúng bằng giá trị', () => {
    const v = splitValue(D(1000), [D(1), D(1), D(1)]);
    expect(v.map(String)).toEqual(['333', '333', '334']);
  });
});

describe('so xe với Kho Xe máy điện DMS', () => {
  const base = { branchId: 'HB', branchName: (id: string) => (id === 'HB' ? 'Hòa Bình' : 'Kỳ Bá') };
  const dms = [
    { vin: 'V1', branchId: 'HB', dealerCode: 'N64703' },
    { vin: 'V2', branchId: 'HB', dealerCode: 'N64703' },
    { vin: 'V3', branchId: 'HB', dealerCode: 'N64703' },
    { vin: 'V5', branchId: 'KB', dealerCode: 'N64702' },
  ];
  const pm = [
    { vin: 'V1', branchId: 'HB' },
    { vin: 'V2', branchId: 'KB' },
    { vin: 'V4', branchId: 'HB' },
    { vin: 'V5', branchId: 'HB' },
  ];
  it('báo đủ 3 loại lệch', () => {
    const a = compareVehicles({ ...base, pm, dms, dmsOnlyAlerts: true });
    expect(a.map((x) => `${x.code}:${x.dmsRef}`)).toEqual(['VEH_DEALER_MISMATCH:V2', 'VEH_DMS_NOT_IN_STOCK:V3', 'VEH_STOCK_NOT_IN_DMS:V4', 'VEH_DEALER_MISMATCH:V5']);
  });
  it('chưa bật cảnh báo "chỉ có trên DMS" → không báo xe chỉ có trên DMS', () => {
    const a = compareVehicles({ ...base, pm, dms, dmsOnlyAlerts: false });
    expect(a.map((x) => x.code)).not.toContain('VEH_DMS_NOT_IN_STOCK');
  });
});

describe('so phụ tùng', () => {
  it('chỉ báo mã lệch, có cả mã chỉ một bên có', () => {
    const a = compareParts(new Map([['A', D(5)], ['B', D(2)]]), new Map([['A', 5], ['C', 1]]));
    expect(a.map((x) => x.message)).toEqual(['Mã B: kho PM 2, DMS 0 (lệch 2).', 'Mã C: kho PM 0, DMS 1 (lệch -1).']);
  });
});

describe('kiểm kê', () => {
  const L = (p: string, exp: number, cnt: number | null, serial: string | null = null) => ({ itemKind: 'part', productCode: p, locationId: null, serial, expectedQty: D(exp), countedQty: cnt === null ? null : D(cnt) });
  it('phụ tùng chưa đếm không tính lệch; xe không quét thấy = thiếu', () => {
    expect(countDiffs([L('A', 5, 4), L('B', 3, null), L('C', 0, 2)], false).map((d) => [d.productCode, d.diff.toString()])).toEqual([
      ['A', '-1'],
      ['C', '2'],
    ]);
    expect(countDiffs([L('X', 1, null, 'V1'), L('X', 1, 1, 'V2')], true).map((d) => d.serial)).toEqual(['V1']);
  });
  it('lịch đếm: kệ quá 30 ngày hoặc chưa đếm, lâu nhất trước, tối đa 3', () => {
    const due = shelvesDue(
      [
        { id: '1', code: 'A1', lastCounted: daysAgo(5) },
        { id: '2', code: 'A2', lastCounted: daysAgo(40) },
        { id: '3', code: 'A3', lastCounted: null },
        { id: '4', code: 'A4', lastCounted: daysAgo(31) },
        { id: '5', code: 'A5', lastCounted: daysAgo(60) },
      ],
      NOW,
    );
    expect(due.map((s) => s.code)).toEqual(['A3', 'A5', 'A2']);
  });
  it('mã bán chạy chưa đếm trong 7 ngày', () => {
    const r = fastMoversDue(
      [
        { productCode: 'A', qty: D(30) },
        { productCode: 'B', qty: D(20) },
        { productCode: 'C', qty: D(1) },
      ],
      new Map([['A', daysAgo(2)]]),
      NOW,
    );
    expect(r.map((x) => x.productCode)).toEqual(['B', 'C']);
  });
  it('phiếu chuyển quá 3 ngày chưa nhận', () => {
    const a = stuckTransfers(
      [
        { id: 't1', docNo: 'TRF-1', createdAt: daysAgo(4), toBranchId: 'KB' },
        { id: 't2', docNo: 'TRF-2', createdAt: daysAgo(1), toBranchId: 'KB' },
      ],
      'KB',
      NOW,
    );
    expect(a.map((x) => x.refId)).toEqual(['t1']);
  });
});
