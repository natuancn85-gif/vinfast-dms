import { describe, expect, it } from 'vitest';
import { parsePasteTable, parseVnMoney } from '../src/paste.js';

describe('bảng dán', () => {
  it('tìm dòng tiêu đề theo tên cột, bỏ dòng trống, ô theo khóa', () => {
    const t = parsePasteTable('Tiêu đề trang\nSTT\tSố chứng từ\tPhát sinh nợ\n1\tDO1\t1.000\n\n2\tDO2\t2.000\n', { ref: ['Số chứng từ'], debit: ['Phát sinh nợ'], credit: ['Phát sinh có'] }, ['ref']);
    expect(t?.rows.map((r) => r.cells)).toEqual([{ ref: 'DO1', debit: '1.000' }, { ref: 'DO2', debit: '2.000' }]);
    expect(t?.missing).toEqual(['credit']);
    expect(parsePasteTable('a\tb', { ref: ['Số chứng từ'] }, ['ref'])).toBeNull();
  });
  it('đọc số tiền kiểu Việt Nam', () => {
    expect(['1.234.567', '1,000', '-5.000', '(2.000)', '0', '1.2.3', 'abc', '12 000 đ'].map((s) => parseVnMoney(s))).toEqual(['1234567', '1000', '-5000', '-2000', '0', null, null, '12000']);
    // W10b: ',000' sau dấu '.' là phần lẻ, không nhân 1.000 lần.
    expect(['28.500.000,000', '1,500,000.00', '1.000,50', '1.000.000,000,000'].map((s) => parseVnMoney(s))).toEqual(['28500000', '1500000', null, null]);
  });
});
