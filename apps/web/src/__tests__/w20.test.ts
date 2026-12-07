import { describe, expect, it } from 'vitest';
import { parseVinCost } from '../screens/Opening';

describe('W20: dán giá vốn xe đầu kỳ', () => {
  it('phần lẻ ".00" / ",00" không nhân giá lên 100 lần', () => {
    expect(parseVinCost('RPXV6AAA000000001 25,000,000.00')).toEqual({ vin: 'RPXV6AAA000000001', cost: '25000000' });
    expect(parseVinCost('RPXV6AAA000000001\t25.000.000')).toEqual({ vin: 'RPXV6AAA000000001', cost: '25000000' });
    expect(parseVinCost('RPXV6AAA000000001;25000000,00')).toEqual({ vin: 'RPXV6AAA000000001', cost: '25000000' });
    expect(parseVinCost('RPXV6AAA000000001 25000000')).toEqual({ vin: 'RPXV6AAA000000001', cost: '25000000' });
    expect(parseVinCost('   ')).toBeNull();
  });
});
