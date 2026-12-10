import { describe, expect, it } from 'vitest';
import { qty } from '../src/normalize.js';
import { parseCsv } from '../src/parse.js';
import { reconcileSales } from '../src/reconcile.js';

// W44 vòng 1 (kiểm Gemini 3 vòng): số lượng quá lớn, dấu tách cột, đơn DMS đã hủy cùng số khung.
describe('W44 vòng 1: đọc file DMS', () => {
  it('số lượng quá lớn (mất chữ số) báo lỗi', () => {
    expect(qty(12)).toBe(12);
    expect(() => qty(9007199254740993)).toThrow();
  });

  it('dòng đầu là tiêu đề báo cáo: vẫn nhận dấu tab ở các dòng sau', () => {
    const g = parseCsv('Bao cao thang 12\nMa don\tTong tien\nSO01\t1000000\n');
    expect(g[1]).toEqual(['Ma don', 'Tong tien']);
    expect(g[2]).toEqual(['SO01', '1000000']);
  });

  it('đơn DMS đã hủy cùng số khung không giành chỗ đơn DMS mới', () => {
    const at = new Date('2026-12-01T03:00:00Z');
    const vin = 'RPXV6AAA000000009';
    const pm = [{ id: 'S1', customerPhone: '0900000001', model: 'Evo', createdAt: at, vin, dmsSoCode: null, confirmedAt: at }];
    const dms = [
      { soCode: 'SO-OLD', customerPhone: '0900000001', model: 'Evo', createdAt: at, vin, dmsStatus: 'Đã hủy' },
      { soCode: 'SO-NEW', customerPhone: '0900000001', model: 'Evo', createdAt: at, vin, dmsStatus: 'Mới' },
    ];
    const r = reconcileSales(pm, dms, { now: at, alertsFrom: at });
    expect(r.links).toEqual([{ saleId: 'S1', soCode: 'SO-NEW' }]);
  });
});

describe('W44 vòng 2: CSV không phải UTF-8 thì báo', () => {
  it('byte lạ → lỗi rõ, không ra "�"', async () => {
    const { parseDmsFile } = await import('../src/parse.js');
    await expect(parseDmsFile('x.csv', new Uint8Array([0x4d, 0xe3, 0x0a, 0xff]))).rejects.toThrow(/UTF-8/);
  });
});
