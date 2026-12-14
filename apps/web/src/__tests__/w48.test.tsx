/** W48: giao diện theo cẩm nang — số tiền làm tròn tách đơn vị, kỳ so sánh ở Tổng quan. */
import { describe, expect, it } from 'vitest';
import { moneyParts } from '../lib/format';
import { previousRange } from '../screens/Dashboard';

describe('W48 cẩm nang giao diện', () => {
  it('số tiền làm tròn, đơn vị tách riêng', () => {
    expect(moneyParts('359860000')).toEqual({ num: '359,9', unit: 'triệu ₫' });
    expect(moneyParts('1250000000')).toEqual({ num: '1,3', unit: 'tỷ ₫' });
    expect(moneyParts('20000000')).toEqual({ num: '20', unit: 'triệu ₫' });
    expect(moneyParts('-5000000')).toEqual({ num: '−5', unit: 'triệu ₫' });
    expect(moneyParts('850000').unit).toBe('₫');
    expect(moneyParts('850000').num).toMatch(/^850\.000$/);
    expect(moneyParts('0')).toEqual({ num: '0', unit: '₫' });
  });

  it('kỳ trước để so sánh', () => {
    const now = new Date('2026-04-15T03:00:00Z');
    expect(previousRange('today', now)).toEqual({ from: '2026-04-14', to: '2026-04-14' });
    expect(previousRange('7d', now)).toEqual({ from: '2026-04-02', to: '2026-04-08' });
    expect(previousRange('month', now)).toEqual({ from: '2026-03-01', to: '2026-03-31' });
    expect(previousRange('lastMonth', now)).toEqual({ from: '2026-02-01', to: '2026-02-28' });
    expect(previousRange('month', new Date('2026-01-10T03:00:00Z'))).toEqual({ from: '2025-12-01', to: '2025-12-31' });
  });
});
