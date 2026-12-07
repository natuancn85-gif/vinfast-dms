import { describe, expect, it } from 'vitest';
import { chunkBySize, claimAlerts, dcStage, gsmApproved, invoiceNoFromFileName, lineProblems, pickClaimPolicy, vinFromFileName } from '../services/claim-rules.js';

const pol = (id: string, modelPrefix: string | null, validFrom: string, validTo: string | null = null) => ({ id, code: id, modelPrefix, amount: '1000000', validFrom, validTo, needsThanks: true });

describe('T12B: luật claim', () => {
  it('chọn chính sách theo ngày hóa đơn và đầu mã dài nhất', () => {
    const ps = [pol('chung', null, '2026-01-01'), pol('eh9', 'EH9', '2026-11-01', '2026-11-30'), pol('eh9m', 'EH9M', '2026-11-15', '2026-11-30')];
    expect(pickClaimPolicy(ps, 'EH9M_2026_BLK', '2026-11-20')?.id).toBe('eh9m');
    expect(pickClaimPolicy(ps, 'EH9X_2026', '2026-11-20')?.id).toBe('eh9');
    expect(pickClaimPolicy(ps, 'EH9M_2026_BLK', '2026-12-01')?.id).toBe('chung');
    expect(pickClaimPolicy(ps.slice(1), 'EH9M_2026_BLK', '2026-10-01')).toBeNull();
  });

  it('nhận số hóa đơn, số khung trong tên file; khớp nhiều thì không đoán', () => {
    expect(invoiceNoFromFileName('HD_0000123_N64703.pdf', ['123', '456'])).toBe('123');
    expect(invoiceNoFromFileName('hoa don 00000456.pdf', ['0000456'])).toBe('0000456');
    // W21: hai hóa đơn trùng phần số (năm khác) → không đoán
    expect(invoiceNoFromFileName('HD_0000456.pdf', ['0000456', '000456', '789'])).toBeNull();
    expect(invoiceNoFromFileName('HD_0000789.pdf', ['0000456', '000456', '789'])).toBe('789');
    expect(invoiceNoFromFileName('gop 0123 0456.pdf', ['0123', '0456'])).toBeNull();
    expect(invoiceNoFromFileName('scan.pdf', ['123'])).toBeNull();
    expect(vinFromFileName('tri-an-rpxv6aaa000000001.pdf', ['RPXV6AAA000000001', 'RPXV6AAA000000002'])).toBe('RPXV6AAA000000001');
  });

  it('chia file ≤ giới hạn, giữ thứ tự', () => {
    expect(chunkBySize([4, 4, 3, 9, 1], (x) => x, 10)).toEqual([[4, 4], [3], [9, 1]]);
    expect(chunkBySize([12, 1], (x) => x, 10)).toEqual([[12], [1]]);
  });

  it('vấn đề từng dòng, trạng thái DMS, cảnh báo', () => {
    expect(lineProblems({ hasPolicy: true, invoiceNo: '1', hasInvoiceFile: true, needsThanks: true, hasThanksFile: true, dmsAmount: null, amount: '1' })).toEqual([]);
    expect(lineProblems({ hasPolicy: false, invoiceNo: null, hasInvoiceFile: false, needsThanks: true, hasThanksFile: false, dmsAmount: '2', amount: '1' })).toHaveLength(4);
    expect([dcStage('Bị HO từ chối'), dcStage('SAP phê duyệt'), dcStage('Chờ HO xử lý'), dcStage('Đã hủy')]).toEqual(['rejected', 'approved', 'pending', 'cancelled']);
    expect([gsmApproved('Đã duyệt'), gsmApproved('Chờ duyệt'), gsmApproved('Từ chối')]).toEqual([true, false, false]);
    const now = new Date('2026-12-06T03:00:00Z');
    const a = claimAlerts(
      [
        { dmsSoCode: 'A', vin: null, claimStatus: 'Chưa tạo', dmsDcNo: null, invoicedAt: new Date('2026-11-20T03:00:00Z'), dmsAmount: null, pmAmount: null },
        { dmsSoCode: 'B', vin: null, claimStatus: 'Chưa tạo', dmsDcNo: null, invoicedAt: new Date('2026-12-04T03:00:00Z'), dmsAmount: '2000000', pmAmount: '1500000' },
      ],
      now,
    );
    expect(a.map((x) => `${x.code}:${x.dmsRef}`)).toEqual(['CLAIM_ORDER_NO_DC:A', 'CLAIM_AMOUNT_DIFF:B']);
  });
});
