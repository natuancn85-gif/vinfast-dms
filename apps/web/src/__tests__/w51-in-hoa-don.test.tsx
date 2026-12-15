/** W51 (tiêu chí 2.2, 5.6): bản in hóa đơn 4 khổ giấy, số tiền in đúng số máy chủ trả. */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { PAGE_CSS, PAPER_SIZES, Receipt, type PrintData } from '../screens/PrintInvoice';

const data: PrintData = {
  kind: 'goods',
  title: 'HÓA ĐƠN BÁN HÀNG',
  no: 'BL000123',
  at: '2026-12-15T03:00:00.000Z',
  status: 'posted',
  company: { name: 'Cửa hàng Giả', taxCode: '0100000000', address: 'Số 1 Đường Giả' },
  branch: { name: 'Chi nhánh Giả', code: 'N00000' },
  customer: { name: 'Khách Giả', phone: '0901******', address: 'Xóm Giả' },
  seller: 'Người Bán Giả',
  extra: [],
  lines: [
    { code: 'PT-1', name: 'Phụ tùng một', qty: '3', unitPrice: '333333', discount: '1', amount: '999998', vatRate: 10 },
    { code: 'PT-2', name: 'Phụ tùng hai', qty: '1', unitPrice: '125000', discount: '5000', amount: '120000', vatRate: 10 },
  ],
  gross: '1124999',
  discount: '5001',
  vat: [{ rate: 10, net: '1018180', vat: '101818' }],
  total: '1119998',
  paid: [{ method: 'cash', amount: '700000', ref: null }],
  paidTotal: '700000',
  financed: '0',
  due: '419998',
  invoiceNo: null,
  note: null,
};

afterEach(cleanup);

describe('W51: in hóa đơn', () => {
  it('có đủ 4 khổ giấy, mỗi khổ một cỡ trang in', () => {
    expect(PAPER_SIZES.map(([p]) => p)).toEqual(['58', '80', 'A5', 'A4']);
    expect(PAGE_CSS['58']).toBe('58mm auto');
    expect(PAGE_CSS.A4).toBe('A4');
  });

  it.each(PAPER_SIZES.map(([p]) => p))('khổ %s: in tổng, thuế, còn nợ đúng từng đồng (dạng 1.000.000)', (paper) => {
    render(<Receipt d={data} paper={paper} />);
    expect(screen.getByTestId('print-total').textContent).toBe('1.119.998 ₫');
    expect(screen.getByText('101.818 ₫')).toBeTruthy();
    expect(screen.getByText('419.998 ₫')).toBeTruthy();
    expect(document.querySelector(`.receipt--${paper}`)).toBeTruthy();
    // Giấy cuộn hẹp: bỏ cột đơn giá, giảm (in dưới tên hàng); A5, A4 có đủ cột.
    const heads = [...document.querySelectorAll('.receipt__lines th')].map((t) => t.textContent);
    expect(heads.includes('Đơn giá')).toBe(paper === 'A5' || paper === 'A4');
  });

  it('hóa đơn đã hủy in chữ ĐÃ HỦY', () => {
    render(<Receipt d={{ ...data, status: 'cancelled' }} paper="80" />);
    expect(screen.getByText('ĐÃ HỦY')).toBeTruthy();
  });
});

describe('W51: đơn vị quy đổi trên giỏ hàng', async () => {
  const { baseQtyOf } = await import('../screens/VehicleSales');
  it('số lượng gốc = số lượng × số quy đổi, không làm tròn', () => {
    expect(baseQtyOf('2', '12')).toBe('24');
    expect(baseQtyOf('1.5', '12')).toBe('18');
    expect(baseQtyOf('3', undefined)).toBe('3');
    expect(baseQtyOf('0.5', '2.5')).toBe('1.25');
  });
});
