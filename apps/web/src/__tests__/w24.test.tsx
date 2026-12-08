/** W24: dòng xe để chọn xe 2 bước. */
import { describe, expect, it } from 'vitest';
import { modelOf } from '../screens/VehicleSales';

describe('W24: dòng xe', () => {
  it('theo ô Dòng xe; chưa ghi thì theo phần đầu mã xe', () => {
    expect(modelOf({ model: 'Evo Lite', productCode: 'EVOL_2026_RED' })).toBe('Evo Lite');
    expect(modelOf({ model: null, productCode: 'EH9M_2026_BLK' })).toBe('EH9M');
    expect(modelOf({ model: '  ', productCode: 'FELIZ' })).toBe('FELIZ');
  });
});
