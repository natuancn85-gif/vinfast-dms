import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { missingRef, PaymentsInput, dots, onlyDigits, pastedMoney, sumMoney, type PayRow } from '../components/Payments';
import { lineAmount } from '../screens/Pos';
import { useState } from 'react';

afterEach(cleanup);

describe('Tiền ở màn bán hàng', () => {
  it('tiền một dòng: giá × số lượng (3 số lẻ) − giảm, không âm, không dùng số thực', () => {
    const it = (price: string | null, qty: string, discount = '') => lineAmount({ item: { retailPrice: price }, qty, discount });
    expect(it('120000', '2')).toBe('240000');
    expect(it('99999', '1.5')).toBe('149999'); // 149998,5 làm tròn lên
    expect(it('100000', '1', '150000')).toBe('0');
    expect(it(null, '3')).toBe('0');
    expect(it('999999999999999', '2')).toBe('1999999999999998');
  });
  it('ô tiền: chỉ giữ chữ số, hiện dấu chấm; cộng bằng BigInt', () => {
    expect(onlyDigits('1.250.000đ')).toBe('1250000');
    expect(onlyDigits('007')).toBe('7');
    // QA 14/12 vòng 5 (lỗi 9): dán số có phần lẻ không thành gấp 100 lần.
    expect(pastedMoney('1.500.000,00')).toBe('1500000');
    expect(pastedMoney('500000.00 VND')).toBe('500000');
    expect(pastedMoney('1.250.000đ')).toBe('1250000');
    expect(dots('1250000')).toBe('1.250.000');
    expect(sumMoney(['900000000000001', '1', ''])).toBe('900000000000002');
  });
  it('nhập tiền mặt + chuyển khoản; xóa về 0 thì bỏ dòng', () => {
    let last: PayRow[] = [];
    function H() {
      const [v, setV] = useState<PayRow[]>([]);
      last = v;
      return <PaymentsInput value={v} onChange={setV} />;
    }
    render(<H />);
    fireEvent.change(screen.getByLabelText('Tiền mặt'), { target: { value: '5.000.000' } });
    fireEvent.change(screen.getByLabelText('Chuyển khoản'), { target: { value: '200000' } });
    expect(last).toEqual([
      { method: 'cash', amount: '5000000' },
      { method: 'bank', amount: '200000', ref: '' },
    ]);
    // Chuyển khoản phải ghi mã giao dịch (đối chiếu sao kê).
    expect(missingRef(last)).toBe(true);
    fireEvent.change(screen.getByLabelText('Mã giao dịch'), { target: { value: 'FT26340001' } });
    expect(missingRef(last)).toBe(false);
    expect((screen.getByLabelText('Tiền mặt') as HTMLInputElement).value).toBe('5.000.000');
    fireEvent.change(screen.getByLabelText('Tiền mặt'), { target: { value: '' } });
    expect(last).toEqual([{ method: 'bank', amount: '200000', ref: 'FT26340001' }]);
  });
});
