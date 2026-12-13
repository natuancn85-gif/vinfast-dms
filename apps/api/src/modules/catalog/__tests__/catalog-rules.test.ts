import { describe, expect, it } from 'vitest';
import { money } from '@vin/shared';
import { kindFromDms, pickPrice, planDmsCatalog, type ExistingItem, type PriceRow, priceDropRefWide } from '../services/catalog-rules.js';

const d = (s: string) => new Date(s);
const row = (p: Partial<PriceRow> & { price: string; at: string }): PriceRow => ({
  branchId: p.branchId ?? null,
  price: money(p.price),
  effectiveFrom: d(p.at),
  createdAt: p.createdAt ?? d(p.at),
  source: p.source ?? 'manual',
});

describe('pickPrice: giá có hiệu lực', () => {
  const rows = [
    row({ price: '100000', at: '2026-01-01T00:00:00Z', source: 'dms' }),
    row({ price: '120000', at: '2026-06-01T00:00:00Z', source: 'dms' }),
    row({ price: '110000', at: '2026-06-01T00:00:00Z', branchId: 'B1' }),
    row({ price: '130000', at: '2027-01-01T00:00:00Z' }),
  ];
  it('lấy giá mới nhất đã hiệu lực, không lấy giá tương lai', () => {
    expect(pickPrice(rows, d('2026-03-01T00:00:00Z'), null)!.price.toString()).toBe('100000');
    expect(pickPrice(rows, d('2026-12-06T00:00:00Z'), null)!.price.toString()).toBe('120000');
    expect(pickPrice(rows, d('2027-02-01T00:00:00Z'), null)!.price.toString()).toBe('130000');
  });
  it('cùng ngày hiệu lực: giá riêng chi nhánh thắng; chi nhánh khác không thấy', () => {
    expect(pickPrice(rows, d('2026-12-06T00:00:00Z'), 'B1')!.price.toString()).toBe('110000');
    expect(pickPrice(rows, d('2026-12-06T00:00:00Z'), 'B2')!.price.toString()).toBe('120000');
  });
  it('chưa có giá trước ngày đầu tiên', () => {
    expect(pickPrice(rows, d('2025-12-31T00:00:00Z'), null)).toBeNull();
  });
  it('cùng thời điểm, cùng phạm vi: dòng ghi sau thắng', () => {
    const r = [
      row({ price: '1', at: '2026-01-01T00:00:00Z', createdAt: d('2026-01-01T01:00:00Z') }),
      row({ price: '2', at: '2026-01-01T00:00:00Z', createdAt: d('2026-01-01T02:00:00Z') }),
    ];
    expect(pickPrice(r, d('2026-02-01T00:00:00Z'), null)!.price.toString()).toBe('2');
  });
});

describe('kindFromDms: loại hàng từ Ngành hàng', () => {
  it.each([
    ['Xe máy điện', 'vehicle'],
    ['Pin', 'battery'],
    ['Phụ tùng xe máy điện', 'part'],
    ['Phụ kiện xe máy điện', 'accessory'],
    [null, 'part'],
  ] as const)('%s → %s', (c, k) => expect(kindFromDms(c)).toBe(k));
});

describe('planDmsCatalog', () => {
  const existing = new Map<string, ExistingItem>([
    ['PT1', { id: 'i1', name: 'Má phanh', dmsName: 'Má phanh', uom: 'PC', lastDmsPrice: money('45000') }],
    ['PT2', { id: 'i2', name: 'Lốp sau (tên riêng)', dmsName: 'Lốp sau', uom: 'PC', lastDmsPrice: money('300000') }],
  ]);
  it('mã mới → thêm mã + giá; DMS đổi giá → thêm giá; giá như cũ → không thêm', () => {
    const p = planDmsCatalog(
      [
        { productCode: 'PT1', productName: 'Má phanh', category: null, uom: 'PC', price: money('45000') },
        { productCode: 'PT2', productName: 'Lốp sau', category: null, uom: 'PC', price: money('320000') },
        { productCode: 'PT3', productName: 'Ắc quy phụ', category: 'Pin', uom: 'PC', price: money('900000') },
        { productCode: 'PT4', productName: 'Ốc', category: null, uom: null, price: null },
      ],
      existing,
    );
    expect(p.create.map((c) => [c.productCode, c.kind])).toEqual([
      ['PT3', 'battery'],
      ['PT4', 'part'],
    ]);
    expect(p.prices.map((x) => [x.productCode, x.id, x.price.toString()])).toEqual([
      ['PT2', 'i2', '320000'],
      ['PT3', null, '900000'],
    ]);
    expect(p.update).toEqual([]);
  });
  it('W12: dòng giá 0 (khuyến mãi, bảo hành) không đè giá; mã lặp lấy giá lớn nhất, không phụ thuộc thứ tự', () => {
    const rows = [
      { productCode: 'PT9', productName: 'Xe', category: null, uom: null, price: money('28500000') },
      { productCode: 'PT9', productName: 'Xe', category: null, uom: null, price: money('0') },
      { productCode: 'PT9', productName: 'Xe', category: null, uom: null, price: money('28000000') },
    ];
    for (const order of [rows, [...rows].reverse()]) expect(planDmsCatalog(order, new Map()).prices.map((x) => x.price.toString())).toEqual(['28500000']);
    expect(planDmsCatalog([{ productCode: 'PT8', productName: 'KM', category: null, uom: null, price: money('0') }], new Map()).prices).toEqual([]);
  });
  it('DMS đổi tên: đổi cả tên PM nếu PM chưa đặt tên riêng', () => {
    const p = planDmsCatalog(
      [
        { productCode: 'PT1', productName: 'Má phanh trước', category: null, uom: null, price: null },
        { productCode: 'PT2', productName: 'Lốp sau 90/90', category: null, uom: null, price: null },
      ],
      existing,
    );
    expect(p.update).toEqual([
      { id: 'i1', dmsName: 'Má phanh trước', name: 'Má phanh trước' },
      { id: 'i2', dmsName: 'Lốp sau 90/90' },
    ]);
  });
  it('W13: mã tạo tay / từ KiotViet (chưa có tên DMS): giữ tên PM, chỉ ghi tên DMS', () => {
    const p = planDmsCatalog([{ productCode: 'KV1', productName: 'BRAKE PAD FR', category: null, uom: null, price: null }], new Map([['KV1', { id: 'k1', name: 'Má phanh trước (KiotViet)', dmsName: null, uom: 'Cái', lastDmsPrice: null }]]));
    expect(p.update).toEqual([{ id: 'k1', dmsName: 'BRAKE PAD FR' }]);
  });
  it('mã lặp trong file (nhiều DO): dòng sau không có giá giữ giá dòng trước', () => {
    const p = planDmsCatalog(
      [
        { productCode: 'X', productName: 'Xe', category: 'Xe máy điện', uom: 'PC', price: money('28500000') },
        { productCode: 'X', productName: 'Xe', category: 'Xe máy điện', uom: 'PC', price: null },
      ],
      new Map(),
    );
    expect(p.create).toHaveLength(1);
    expect(p.prices[0]!.price.toString()).toBe('28500000');
  });
});

describe('Kiểm tra 13/12 vòng 9: mốc hạ giá của giá chung', () => {
  it('giá chung mới đè giá riêng chi nhánh nên mốc lấy cả giá riêng cao hơn', () => {
    const now = new Date('2026-12-13T03:00:00Z');
    const old = new Date('2026-06-01T00:00:00Z');
    const rows = [
      { branchId: null, price: money('500000'), effectiveFrom: old, createdAt: old, source: 'manual' as const },
      { branchId: 'b1', price: money('1000000'), effectiveFrom: old, createdAt: old, source: 'manual' as const },
    ];
    expect(priceDropRefWide(rows, now)!.toString()).toBe('1000000');
  });
});
