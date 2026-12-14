/** W46: màn Tìm xe — ghép xe trong kho với loại xe, màu, nhóm; đếm số xe theo lựa chọn (dữ liệu giả). */
import { describe, expect, it } from 'vitest';
import { carRows, countBy, NO_GROUP } from '../screens/FindCar';

const items = [
  { id: '1', kind: 'vehicle', productCode: 'FELIZ_GIA_XANH', name: 'Feliz giả xanh', model: 'Feliz', color: 'Xanh', retailPrice: null, groupName: 'Xe ga' },
  { id: '2', kind: 'vehicle', productCode: 'FELIZ_GIA_DO', name: 'Feliz giả đỏ', model: 'Feliz', color: 'Đỏ', retailPrice: null, groupName: 'Xe ga' },
  { id: '3', kind: 'vehicle', productCode: 'EVO_GIA_DEN', name: 'Evo giả đen', model: 'Evo', color: 'Đen', retailPrice: null },
];
const car = (vin: string, productCode: string, color: string | null = null) => ({ vin, productCode, engineNo: null, color, batterySerial: null, warehouse: 'Kho xe' });
const stock = [car('RLGIA000000000001', 'FELIZ_GIA_XANH'), car('RLGIA000000000002', 'FELIZ_GIA_XANH'), car('RLGIA000000000003', 'EVO_GIA_DEN'), car('RLGIA000000000004', 'FELIZ_GIA_DO', 'Đỏ đô')];

describe('W46: Tìm xe', () => {
  it('mỗi xe có loại, màu (ưu tiên màu trên thẻ xe), nhóm', () => {
    const rows = carRows(items, stock);
    expect(rows.map((r) => [r.line, r.color, r.group])).toEqual([
      ['Feliz', 'Xanh', 'Xe ga'],
      ['Feliz', 'Xanh', 'Xe ga'],
      ['Evo', 'Đen', NO_GROUP],
      ['Feliz', 'Đỏ đô', 'Xe ga'],
    ]);
  });

  it('đếm theo màu, giữ cả màu đang hết xe (0), còn xe xếp trước theo vần', () => {
    const rows = carRows(items, stock).filter((r) => r.line === 'Feliz');
    expect(countBy(rows, (r) => r.color, ['Xanh', 'Trắng'])).toEqual([
      ['Đỏ đô', 1],
      ['Xanh', 2],
      ['Trắng', 0],
    ]);
  });

  it('xe chưa có trong danh mục vẫn hiện theo mã', () => {
    const [r] = carRows([], [car('RLGIA000000000009', 'VERO_X_2026')]);
    expect(r!.line).toBe('VERO');
    expect(r!.group).toBe(NO_GROUP);
  });
});
