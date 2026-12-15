import { describe, expect, it } from 'vitest';
import { money } from '@vin/shared';
import { dropPct, kindFromDms, pickPrice, planDmsCatalog, priceDropRef, priceDropRefWide, toBaseQty, trackingOf, type ExistingItem, type PriceRow } from '../services/catalog-rules.js';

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

// W51 vòng 8 (7.8): test biên cho luật giá (kiểm thử đột biến chỉ ra các chỗ đổi dấu so sánh mà test cũ không bắt).
describe('W51 vòng 8: biên của luật giá', () => {
  const now = d('2026-12-15T00:00:00Z');
  const day = 86_400_000;
  const ago = (n: number) => new Date(now.getTime() - n * day);

  it('pickPrice: giá hiệu lực đúng lúc xét thì dùng; cùng lúc hiệu lực, cùng phạm vi thì dòng tạo sau thắng', () => {
    const a = row({ price: '100', at: now.toISOString() });
    expect(pickPrice([a], now, null)).toBe(a);
    expect(pickPrice([a], new Date(now.getTime() - 1), null)).toBeNull();
    const old = { ...row({ price: '200', at: ago(1).toISOString() }), createdAt: ago(1) };
    const fix = { ...row({ price: '300', at: ago(1).toISOString() }), createdAt: now };
    expect(pickPrice([old, fix], now, null)).toBe(fix);
    expect(pickPrice([fix, old], now, null)).toBe(fix);
    // Giá chung mới hơn đè giá riêng cũ; giá riêng chi nhánh khác không lọt vào.
    const own = row({ price: '400', at: ago(5).toISOString(), branchId: 'B1' });
    const wide = row({ price: '500', at: ago(2).toISOString() });
    expect(pickPrice([own, wide], now, 'B1')).toBe(wide);
    expect(pickPrice([own], now, 'B2')).toBeNull();
    expect(pickPrice([own], now, null)).toBeNull();
  });

  it('priceDropRef: lấy giá cao nhất trong đúng 30 ngày, cùng phạm vi, đã hiệu lực', () => {
    const cur = { ...row({ price: '100', at: ago(1).toISOString() }), createdAt: ago(1) };
    const in30 = { ...row({ price: '150', at: ago(40).toISOString() }), createdAt: ago(30) };
    const out30 = { ...row({ price: '900', at: ago(60).toISOString() }), createdAt: new Date(ago(30).getTime() - 1) };
    const future = { ...row({ price: '800', at: new Date(now.getTime() + 1).toISOString() }), createdAt: ago(1) };
    const other = { ...row({ price: '700', at: ago(3).toISOString(), branchId: 'B2' }), createdAt: ago(3) };
    expect(priceDropRef([cur, in30, out30, future, other], 'B1', now)!.toString()).toBe('150');
    expect(priceDropRef([cur, in30, out30, future, other], 'B2', now)!.toString()).toBe('700');
    expect(priceDropRef([cur], null, now)!.toString()).toBe('100');
    expect(priceDropRef([], null, now)).toBeNull();
    // Chưa có giá đang bán nhưng có giá vừa đặt (hiệu lực đúng lúc xét): vẫn làm mốc.
    expect(priceDropRef([{ ...row({ price: '50', at: now.toISOString() }), createdAt: now }], null, now)!.toString()).toBe('50');
    // Giá thấp hơn mốc không kéo mốc xuống.
    const low = { ...row({ price: '10', at: ago(2).toISOString() }), createdAt: ago(2) };
    expect(priceDropRef([in30, low], null, now)!.toString()).toBe('150');
  });

  it('priceDropRefWide: cao nhất giữa mốc chung và mốc từng chi nhánh có giá riêng', () => {
    const wide = { ...row({ price: '100', at: ago(2).toISOString() }), createdAt: ago(2) };
    const b1 = { ...row({ price: '300', at: ago(3).toISOString(), branchId: 'B1' }), createdAt: ago(3) };
    const b2 = { ...row({ price: '200', at: ago(3).toISOString(), branchId: 'B2' }), createdAt: ago(3) };
    expect(priceDropRefWide([wide, b1, b2], now)!.toString()).toBe('300');
    expect(priceDropRefWide([wide], now)!.toString()).toBe('100');
    expect(priceDropRefWide([b2], now)!.toString()).toBe('200');
    expect(priceDropRefWide([], now)).toBeNull();
    const high = { ...row({ price: '900', at: ago(2).toISOString() }), createdAt: ago(2) };
    expect(priceDropRefWide([high, b1], now)!.toString()).toBe('900');
  });

  it('dropPct: không mốc, mốc 0, không hạ → 0; hạ thì ra đúng phần trăm', () => {
    expect(dropPct(null, money('100'))).toBe(0);
    expect(dropPct(money('0'), money('0'))).toBe(0);
    expect(dropPct(money('100'), money('100'))).toBe(0);
    expect(dropPct(money('100'), money('120'))).toBe(0);
    expect(dropPct(money('200'), money('150'))).toBe(25);
    expect(dropPct(money('100'), money('0'))).toBe(100);
  });

  it('trackingOf, kindFromDms: xe / pin theo số khung, công không tồn; phụ tùng của xe, của pin vẫn là phụ tùng', () => {
    expect((['vehicle', 'battery', 'labor', 'part', 'accessory'] as const).map((k) => trackingOf(k))).toEqual(['serial', 'serial', 'none', 'qty', 'qty']);
    expect([kindFromDms('Xe máy điện'), kindFromDms('XMĐ'), kindFromDms('Pin'), kindFromDms('Pin LFP'), kindFromDms('Bộ pin xe')]).toEqual(['vehicle', 'vehicle', 'battery', 'battery', 'battery']);
    expect([kindFromDms('Phụ tùng xe máy điện'), kindFromDms('Phụ kiện pin'), kindFromDms('Phụ kiện'), kindFromDms('Ốp pinion'), kindFromDms(null), kindFromDms('')]).toEqual(['part', 'accessory', 'accessory', 'part', 'part', 'part']);
  });

  it('toBaseQty: nhân chính xác; lẻ đúng 3 chữ số còn nhận, 4 chữ số thì từ chối', () => {
    expect(toBaseQty('2', '24')!.toString()).toBe('48');
    expect(toBaseQty('0.5', '0.25')!.toString()).toBe('0.125');
    expect(toBaseQty('0.5', '0.125')).toBeNull();
  });
});
