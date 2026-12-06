import { describe, expect, it } from 'vitest';
import { Decimal } from '@vin/shared';
import { matchPurchaseOrders, purchasingAlerts, suggest } from '../services/purchasing-rules.js';

const NOW = new Date('2026-12-07T03:00:00Z');
const at = (h: number) => new Date(NOW.getTime() + h * 3_600_000);
const row = (code: string, o: Partial<Parameters<typeof suggest>[0][number]> = {}) => ({ productCode: code, productName: null, minQty: 1, maxQty: 6, onOrderQty: 0, onRoQty: 0, reorderPoint: 2, suggestedOrderQty: 0, stockQty: 0, ...o });

describe('Gợi ý đặt', () => {
  it('số mặc định = số DMS; PM tính từ tồn thật để so; chờ LSC làm giảm hàng sẵn có', () => {
    const s = suggest(
      [row('A', { suggestedOrderQty: 4 }), row('B', { suggestedOrderQty: 6 }), row('C'), row('D', { suggestedOrderQty: 0 })],
      new Map([
        ['A', new Decimal(3)],
        ['C', new Decimal(2)],
        ['D', new Decimal(5)],
      ]),
      new Map([['C', new Decimal(1)]]),
    );
    expect(s.map((x) => [x.productCode, x.dmsSuggested, x.pmSuggested, x.qty, x.differs])).toEqual([
      ['A', 4, 0, 4, true],
      ['C', 0, 5, 5, true],
      ['B', 6, 6, 6, false],
    ]);
  });
});

describe('Ghép PO', () => {
  const o = (id: string, h: number, lines: [string, number][]) => ({ id, exportedAt: at(h), lines: lines.map(([productCode, qty]) => ({ productCode, qty })) });
  const p = (no: string, h: number | null, lines: [string, number][]) => ({ dmsPoNo: no, createdAt: h === null ? null : at(h), lines: lines.map(([productCode, qtyOrdered]) => ({ productCode, qtyOrdered })) });
  it('cùng bộ mã, số lượng, trong 3 ngày sau lúc ra file; mỗi PO một phiếu', () => {
    const r = matchPurchaseOrders(
      [o('o1', 0, [['A', 2], ['B', 1]]), o('o2', 1, [['A', 2], ['B', 1]]), o('o3', 0, [['C', 1]])],
      [p('PO1', 2, [['B', 1], ['A', 2]]), p('PO2', 3, [['A', 1], ['A', 1], ['B', 1]]), p('PO3', 100, [['C', 1]]), p('PO4', -5, [['C', 1]])],
      new Set(),
    );
    expect(r).toEqual([
      { orderId: 'o1', dmsPoNo: 'PO1' },
      { orderId: 'o2', dmsPoNo: 'PO2' },
    ]);
  });
  it('PO đã ghép rồi không ghép lại', () => {
    expect(matchPurchaseOrders([o('o1', 0, [['A', 1]])], [p('PO1', 1, [['A', 1]])], new Set(['PO1']))).toEqual([]);
  });
});

describe('Cảnh báo đặt hàng', () => {
  const L = (code: string, ordered: number, confirmed: number | null, received = 0) => ({ productCode: code, ordered, confirmed, delivered: 0, received: new Decimal(received) });
  it('ra file chưa có PO; PO chưa xác nhận; xác nhận thiếu; quá ngày mong muốn', () => {
    const a = purchasingAlerts({
      unmatched: [
        { id: 'o1', exportedAt: at(-72) },
        { id: 'o2', exportedAt: at(-24) },
      ],
      pos: [
        { dmsPoNo: 'P1', createdAt: at(-100), desiredDate: null, lines: [L('A', 2, null)] },
        { dmsPoNo: 'P2', createdAt: at(-10), desiredDate: null, lines: [L('A', 2, null)] },
        { dmsPoNo: 'P3', createdAt: at(-100), desiredDate: at(-1), lines: [L('A', 4, 3, 3), L('B', 1, 1, 0)] },
        { dmsPoNo: 'P4', createdAt: at(-100), desiredDate: at(-1), lines: [L('A', 1, 1, 1)] },
      ],
      now: NOW,
    });
    expect(a.map((x) => `${x.code}:${x.refId ?? x.dmsRef}`)).toEqual(['PR_NO_PO:o1', 'PO_NOT_CONFIRMED:P1', 'PO_SHORT_CONFIRMED:P3', 'PO_LATE:P3']);
  });
});
