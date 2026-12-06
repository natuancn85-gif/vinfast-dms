import { describe, expect, it } from 'vitest';
import { Decimal } from '@vin/shared';
import { isVin, planPartsReceipt, receivingAlerts, type DoLine, type ReceivedLine } from '../services/receiving-rules.js';

const D = (x: number) => new Decimal(x);
const NOW = new Date('2026-12-07T03:00:00Z');
const ago = (d: number) => new Date(NOW.getTime() - d * 86_400_000);
const L = (no: string, key: string, code: string, qty: number, o: Partial<DoLine> = {}): DoLine => ({ dmsDoNo: no, lineKey: key, productCode: code, vin: null, qtyDelivered: qty, pgiAt: ago(3), receivedAt: null, ...o });

describe('số khung', () => {
  it.each([
    ['RPXV6AAA000000001', true],
    ['RPXV6AAA00000001', false],
    ['RPXV6AAO000000001', false],
  ])('%s → %s', (v, ok) => expect(isVin(v)).toBe(ok));
});

describe('Nhận đủ / chỉ sửa dòng lệch', () => {
  const lines = [L('D1', 'a', 'A', 10), L('D1', 'b', 'B', 5), L('D1', 'b2', 'B', 3)];
  it('không sửa dòng nào = nhận đủ', () => {
    expect(planPartsReceipt(lines, []).map((x) => [x.lineKey, x.received.toString()])).toEqual([
      ['a', '10'],
      ['b', '5'],
      ['b2', '3'],
    ]);
  });
  it('mã lặp nhiều dòng: chia lần lượt, không âm; nhận thừa dồn dòng cuối', () => {
    expect(planPartsReceipt(lines, [{ productCode: 'B', qty: D(2), reason: 'thiếu' }]).filter((x) => x.productCode === 'B').map((x) => x.received.toString())).toEqual(['2', '0']);
    expect(planPartsReceipt(lines, [{ productCode: 'B', qty: D(9), reason: 'thừa' }]).filter((x) => x.productCode === 'B').map((x) => x.received.toString())).toEqual(['5', '4']);
  });
  it('lệch phải có lý do; mã ngoài DO bị chặn', () => {
    expect(() => planPartsReceipt(lines, [{ productCode: 'A', qty: D(9) }])).toThrow(/cần ghi lý do/);
    expect(() => planPartsReceipt(lines, [{ productCode: 'Z', qty: D(1), reason: 'x' }])).toThrow(/không có trên đơn/);
  });
});

describe('cảnh báo nhận hàng', () => {
  const R = (o: Partial<ReceivedLine>): ReceivedLine => ({ receiptId: 'r1', receiptAt: ago(2), dmsDoNo: 'D1', doLineKey: 'a', productCode: 'A', serial: null, qtyExpected: D(10), qtyReceived: D(10), stub: false, stubResolvedAt: null, ...o });
  it('DO xuất kho quá 2 ngày chưa nhận (chỉ khi đã bật cảnh báo, chỉ DO sau ngày bật)', () => {
    const doLines = [L('D1', 'a', 'A', 10), L('D2', 'x', 'X', 1), L('D3', 'y', 'Y', 1, { pgiAt: ago(1) }), L('D0', 'z', 'Z', 1, { pgiAt: ago(100) })];
    const a = receivingAlerts({ doLines, received: [R({})], alertsFrom: ago(30), now: NOW });
    expect(a.filter((x) => x.code === 'DO_NOT_RECEIVED').map((x) => x.dmsRef)).toEqual(['D2']);
    expect(receivingAlerts({ doLines, received: [], alertsFrom: null, now: NOW }).filter((x) => x.code === 'DO_NOT_RECEIVED')).toEqual([]);
  });
  it('xe đã nhận theo số khung tính là đã nhận', () => {
    const doLines = [L('D5', 'k', 'XE', 1, { vin: 'V1' })];
    expect(receivingAlerts({ doLines, received: [R({ dmsDoNo: 'D5', doLineKey: null, serial: 'V1' })], alertsFrom: ago(30), now: NOW }).filter((x) => x.code === 'DO_NOT_RECEIVED')).toEqual([]);
  });
  it('nhận quá 1 ngày mà DMS chưa xác nhận; lệch số; xe nhận tạm', () => {
    const doLines = [L('D1', 'a', 'A', 10)];
    const a = receivingAlerts({
      doLines,
      received: [R({ qtyReceived: D(8) }), R({ dmsDoNo: null, doLineKey: null, serial: 'V9', qtyExpected: null, qtyReceived: D(1), stub: true })],
      alertsFrom: null,
      now: NOW,
    });
    expect(a.map((x) => `${x.code}:${x.dmsRef}`)).toEqual(['DO_NOT_CONFIRMED_DMS:D1', 'RECEIPT_QTY_DIFF:D1/A', 'VEH_STUB_PENDING:V9']);
    const ok = receivingAlerts({ doLines: [L('D1', 'a', 'A', 10, { receivedAt: ago(1) })], received: [R({})], alertsFrom: null, now: NOW });
    expect(ok).toEqual([]);
  });
});
