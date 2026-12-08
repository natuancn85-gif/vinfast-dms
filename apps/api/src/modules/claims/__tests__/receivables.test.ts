import { describe, expect, it } from 'vitest';
import { Decimal } from '@vin/shared';
import { buildReceivables } from '../services/receivables.js';

const D = (n: number) => new Decimal(n);
const day = (s: string) => new Date(s + 'T03:00:00Z');
const NOW = day('2026-12-07');
const empty = { dc: [], wc: [], wcs: [], gsm: [] };

describe('bảng tiền VinFast còn nợ (dữ liệu giả)', () => {
  it('DC: từ chối, chờ lâu, OCR không khớp tô đỏ; đã hủy bỏ qua', () => {
    const r = buildReceivables(
      {
        ...empty,
        dc: [
          { dmsDcNo: 'DC1', dmsStatus: 'HO từ chối', txnDate: day('2026-11-01'), dmsCreatedAt: null, claimTotal: D(37000000), ocrStatus: 'Không khớp', reason: 'Gộp hóa đơn theo bảng kê' },
          { dmsDcNo: 'DC2', dmsStatus: 'Chờ HO xử lý', txnDate: day('2026-11-10'), dmsCreatedAt: null, claimTotal: D(50000000), ocrStatus: null, reason: null },
          { dmsDcNo: 'DC3', dmsStatus: 'SAP phê duyệt', txnDate: day('2026-12-01'), dmsCreatedAt: null, claimTotal: D(10000000), ocrStatus: 'Không khớp', reason: null },
          { dmsDcNo: 'DC4', dmsStatus: 'Đã hủy', txnDate: day('2026-12-01'), dmsCreatedAt: null, claimTotal: D(99), ocrStatus: null, reason: null },
        ],
      },
      NOW,
    );
    expect(r.items.map((i) => [i.dmsRef, i.red])).toEqual([
      ['DC1', true],
      ['DC2', true],
      ['DC3', false],
    ]);
    expect(r.alerts.map((a) => `${a.code}:${a.dmsRef}`).sort()).toEqual(['DC_OCR_MISMATCH:DC1', 'DC_REJECTED:DC1', 'DC_WAITING_LONG:DC2']);
    expect(r.totals.find((t) => t.kind === 'dc')!.owed.toString()).toBe('97000000');
    expect(r.grand.toString()).toBe('97000000');
  });

  it('Bảo hành: ĐXBH đã vào WCS không tính hai lần; duyệt chưa vào WCS, duyệt thiếu, bị khóa', () => {
    const r = buildReceivables(
      {
        ...empty,
        wc: [
          { dmsWcNo: 'WC1', dmsStatus: 'Đã duyệt', dmsRoNo: null, dmsCreatedAt: null, totalRequested: D(500000), approvedAmount: D(500000), approvedAt: day('2026-12-01'), locked: 'Không', reason: null, dmsWcsNo: 'WCS1' },
          { dmsWcNo: 'WC2', dmsStatus: 'Đã duyệt', dmsRoNo: null, dmsCreatedAt: null, totalRequested: D(500000), approvedAmount: D(450000), approvedAt: day('2026-12-01'), locked: 'Không', reason: null, dmsWcsNo: null },
          { dmsWcNo: 'WC3', dmsStatus: 'Chờ duyệt', dmsRoNo: null, dmsCreatedAt: day('2026-12-05'), totalRequested: D(200000), approvedAmount: null, approvedAt: null, locked: null, reason: null, dmsWcsNo: null },
          { dmsWcNo: 'WC4', dmsStatus: 'Đã duyệt', dmsRoNo: null, dmsCreatedAt: null, totalRequested: D(300000), approvedAmount: D(300000), approvedAt: null, locked: 'Có', reason: 'Thiếu ảnh', dmsWcsNo: null },
        ],
        wcs: [
          { dmsWcsNo: 'WCS1', settlementPeriod: '10/2026', dmsCreatedAt: null, laborTotal: D(1000000), partsTotal: D(4000000), requestStatus: 'Mở', lockStatus: null },
          { dmsWcsNo: 'WCS2', settlementPeriod: '11/2026', dmsCreatedAt: null, laborTotal: D(100), partsTotal: null, requestStatus: 'Mở', lockStatus: null },
        ],
      },
      NOW,
    );
    expect(r.items.map((i) => i.dmsRef).sort()).toEqual(['WC2', 'WC3', 'WC4', 'WCS1', 'WCS2']);
    expect(r.alerts.map((a) => `${a.code}:${a.dmsRef}`).sort()).toEqual(['WCS_OPEN_LATE:WCS1', 'WTY_APPROVED_LESS:WC2', 'WTY_NOT_IN_WCS:WC2', 'WTY_REJECTED:WC4']);
    expect(r.items.find((i) => i.dmsRef === 'WC2')!.owed.toString()).toBe('450000');
  });

  it('GSM: đã duyệt mà chưa có Số HĐ xuất cho VF', () => {
    const r = buildReceivables(
      { ...empty, gsm: [{ dmsGsmNo: 'G1', dmsStatus: 'Đã phê duyệt', paymentPeriod: '11/2026', dmsCreatedAt: null, amount: D(1080000), invoiceNoToVf: null, dmsSapFiDoc: null }] },
      NOW,
    );
    expect(r.alerts.map((a) => a.code)).toEqual(['GSM_NO_INVOICE']);
    expect(r.items[0]!.stage).toBe('Đã duyệt, cần xuất hóa đơn cho VF');
  });
});
