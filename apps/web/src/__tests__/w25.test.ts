import { describe, expect, it } from 'vitest';
import { carInfo } from '../screens/VehicleSales';

describe('W25 màn bán xe: dòng xe + màu dễ hiểu từ tên phiên bản DMS', () => {
  it('đọc tên phiên bản khi danh mục chưa ghi tay', () => {
    expect(carInfo({ productCode: 'ESMF1LHHHPGNQVN', name: 'FELIZ_2025_HT_Marble_Green_GNW', dmsName: 'FELIZ_2025_HT_Marble_Green_GNW' })).toEqual({ line: 'Feliz 2025', color: 'Xanh lá (Marble Green)', trim: 'HT' });
    expect(carInfo({ productCode: 'X1', name: 'EVO_GRAND_LITE_Black_Matt_BAR' })).toMatchObject({ line: 'Evo Grand Lite', color: 'Đen nhám (Black Matt)' });
  });
  it('ghi tay trong danh mục thì theo ghi tay', () => {
    expect(carInfo({ productCode: 'X1', name: 'FELIZ_2025_HT_Marble_Green_GNW', model: 'Feliz', color: 'Xanh lá' })).toMatchObject({ line: 'Feliz', color: 'Xanh lá' });
  });
});
