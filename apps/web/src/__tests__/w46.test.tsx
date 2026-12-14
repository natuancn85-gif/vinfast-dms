/** W46: màn Tìm xe — ghép xe trong kho với loại xe, màu, nhóm; đếm số xe theo lựa chọn (dữ liệu giả). */
import { describe, expect, it } from 'vitest';
import { colorOf } from '../components/CarColor';
import { carRows, countBy, NO_GROUP, sellCheck } from '../screens/FindCar';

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

describe('W46 lần 2: chi nhánh, quyền bán, màu chữ', () => {
  const mine = [
    { branchId: 'A', permissions: ['vehicle_sale.view', 'vehicle_sale.create'] },
    { branchId: 'B', permissions: ['vehicle_sale.view'] },
  ];
  it('bán xe chi nhánh đang chọn: được; chi nhánh khác có quyền: chuyển chi nhánh', () => {
    expect(sellCheck({ branchId: 'A', branchName: 'A' }, 'A', mine)).toEqual({ ok: true });
    expect(sellCheck({ branchId: 'A', branchName: 'A' }, 'B', mine)).toEqual({ ok: true, switchTo: 'A' });
  });
  it('không được phân quyền bán xe ở chi nhánh giữ xe: cảnh báo', () => {
    const b = sellCheck({ branchId: 'B', branchName: 'Kim Bôi' }, 'A', mine);
    expect(b.ok).toBe(false);
    expect(!b.ok && b.why).toMatch(/chưa được phân quyền bán xe ở chi nhánh Kim Bôi/);
    expect(sellCheck({ branchId: 'C', branchName: 'C' }, 'A', mine).ok).toBe(false);
  });
  it('tên màu tô đúng màu', () => {
    // W48: chữ màu đen dùng màu chữ chính (đen ở giao diện sáng, trắng ở giao diện tối), chấm màu vẫn đen.
    expect(colorOf('Đen nhám (Black Matt)')?.text).toBeUndefined();
    expect(colorOf('Đen nhám (Black Matt)')?.dot).toBe('#111111');
    expect(colorOf('Đỏ (Red Candytone)')?.text).toBe('#c62828');
    expect(colorOf('Xanh lá (Marble Green)')?.text).toBe('#2e7d32');
    expect(colorOf('Xanh dương')?.text).toBe('#1565c0');
    expect(colorOf('Trắng ngọc trai')?.text).toBeUndefined();
    expect(colorOf('Chưa rõ màu')).toBeNull();
  });
});

describe('W46: Tìm phụ tùng', async () => {
  const { qtyIn } = await import('../screens/FindPart');
  const p = { productCode: 'GIA-PT-1', name: 'Má phanh giả', kind: 'part', groupName: null, brand: null, location: null, stock: { A: '3', B: '2.5' } };
  it('tồn theo chi nhánh đang xem, hoặc cộng tất cả', () => {
    expect(qtyIn(p, 'A').toString()).toBe('3');
    expect(qtyIn(p, 'C').toString()).toBe('0');
    expect(qtyIn(p, '').toString()).toBe('5.5');
  });
});
