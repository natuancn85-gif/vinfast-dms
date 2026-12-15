/** W49 (anh dặn, như KiotViet): bán hàng 2 bước (chọn hàng → thanh toán), Lưu tạm đơn, thẻ chọn cách trả. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { listDrafts, removeDraft, saveDraft } from '../lib/sale-drafts';
import { PickBar } from '../components/CheckoutSteps';
import { PaymentsInput, type PayRow } from '../components/Payments';

vi.mock('../lib/api', () => ({ api: vi.fn(async (path: string) => (path === '/bank-accounts' ? [{ id: 'tk1', bankName: 'Vietcombank', accountNo: '0123456789', accountName: 'CUA HANG GIA', isDefault: true }] : {})) }));

afterEach(cleanup);

describe('W49: Lưu tạm đơn', () => {
  beforeEach(() => localStorage.clear());
  it('lưu, liệt kê theo chi nhánh, xóa', () => {
    const d = saveDraft({ branchId: 'cn1', userId: 'u1', title: 'Khách lẻ · Phụ tùng giả', total: '850000', count: 1, data: { x: 1 } });
    saveDraft({ branchId: 'cn2', userId: 'u1', title: 'Khác', total: '1', count: 1, data: {} });
    expect(listDrafts('cn1', 'u1').map((x) => x.title)).toEqual(['Khách lẻ · Phụ tùng giả']);
    saveDraft({ id: d.id, branchId: 'cn1', userId: 'u1', title: 'Sửa lại', total: '900000', count: 2, data: {} });
    expect(listDrafts('cn1', 'u1')).toHaveLength(1);
    expect(listDrafts('cn1', 'u1')[0]!.title).toBe('Sửa lại');
    removeDraft(d.id, 'u1');
    expect(listDrafts('cn1', 'u1')).toHaveLength(0);
  });
  it('QA 14/12 vòng 4 (lỗi 7): người lưu nhiều đơn không đẩy mất đơn lưu tạm của người khác trên cùng máy', () => {
    saveDraft({ branchId: 'cn1', userId: 'u2', title: 'Đơn của B', total: '1', count: 1, data: {} });
    for (let i = 0; i < 25; i++) saveDraft({ branchId: 'cn1', userId: 'u1', title: `A${i}`, total: '1', count: 1, data: {} });
    expect(listDrafts('cn1', 'u2').map((x) => x.title)).toEqual(['Đơn của B']);
    expect(listDrafts('cn1', 'u1')).toHaveLength(20);
  });
  it('bỏ đơn quá 3 ngày', () => {
    localStorage.setItem('vin.sale.drafts', JSON.stringify([{ id: 'a', at: '2020-01-01T00:00:00Z', branchId: 'cn1', userId: 'u1', title: 'cũ', total: '0', count: 0, data: {} }]));
    expect(listDrafts('cn1', 'u1')).toHaveLength(0);
  });
  // QA 14/12 lỗi 5: máy dùng chung: đơn lưu tạm (có SĐT, CCCD khách) chỉ người lưu thấy; người khác không xóa được.
  it('đơn lưu tạm của người khác không hiện, không xóa được; đơn cũ không ghi người lưu không hiện', () => {
    const a = saveDraft({ branchId: 'cn1', userId: 'u1', title: 'Đơn của A', total: '1', count: 1, data: { cust: { phone: '0900000001' } } });
    localStorage.setItem('vin.sale.drafts', JSON.stringify([...JSON.parse(localStorage.getItem('vin.sale.drafts')!), { id: 'cu', at: new Date().toISOString(), branchId: 'cn1', title: 'cũ', total: '0', count: 0, data: {} }]));
    expect(listDrafts('cn1', 'u2')).toHaveLength(0);
    expect(listDrafts('cn1', null)).toHaveLength(0);
    removeDraft(a.id, 'u2');
    expect(listDrafts('cn1', 'u1').map((x) => x.title)).toEqual(['Đơn của A']);
  });
});

describe('W49: thanh dưới bước chọn hàng', () => {
  it('hiện tổng, Lưu tạm và Thanh toán; bước thanh toán thì ẩn', () => {
    const onSave = vi.fn();
    const onPay = vi.fn();
    const { rerender } = render(<PickBar step="pick" count={2} total={850000n} onSave={onSave} onPay={onPay} />);
    expect(screen.getByText('Tổng tiền hàng')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Lưu tạm' }));
    fireEvent.click(screen.getByRole('button', { name: 'Thanh toán' }));
    expect(onSave).toHaveBeenCalled();
    expect(onPay).toHaveBeenCalled();
    rerender(<PickBar step="pay" count={2} total={850000n} onSave={onSave} onPay={onPay} />);
    expect(screen.queryByRole('button', { name: 'Thanh toán' })).toBeNull();
  });
});

describe('W49: thẻ cách trả', () => {
  function Box() {
    const [v, setV] = useState<PayRow[]>([]);
    return (
      <>
        <PaymentsInput tabs value={v} onChange={setV} due="850000" />
        <output data-testid="v">{JSON.stringify(v)}</output>
      </>
    );
  }
  it('chọn Chuyển khoản là điền đủ số tiền vào chuyển khoản, chọn Tiền mặt là điền tiền mặt', async () => {
    render(<Box />);
    fireEvent.click(screen.getByRole('tab', { name: 'Chuyển khoản' }));
    expect(screen.getByTestId('v').textContent).toContain('"method":"bank","amount":"850000"');
    expect(screen.queryByLabelText('Tiền mặt')).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: 'Tiền mặt' }));
    expect(screen.getByTestId('v').textContent).toBe('[{"method":"cash","amount":"850000"}]');
  });

  it('QA 14/12 vòng 7 (lỗi 1): số tự điền đổi theo số cần trả mới; đã sửa tay thì giữ', () => {
    function Box2() {
      const [v, setV] = useState<PayRow[]>([]);
      const [due, setDue] = useState('850000');
      return (
        <>
          <PaymentsInput tabs value={v} onChange={setV} due={due} />
          <button type="button" onClick={() => setDue('1200000')}>thêm hàng</button>
          <output data-testid="v2">{JSON.stringify(v)}</output>
        </>
      );
    }
    render(<Box2 />);
    fireEvent.click(screen.getByRole('tab', { name: 'Chuyển khoản' }));
    fireEvent.click(screen.getByText('thêm hàng'));
    expect(screen.getByTestId('v2').textContent).toContain('"method":"bank","amount":"1200000"');
    cleanup();
    render(<Box2 />);
    fireEvent.click(screen.getByRole('tab', { name: 'Tiền mặt' }));
    fireEvent.change(screen.getByLabelText('Tiền mặt'), { target: { value: '500.000' } });
    fireEvent.click(screen.getByText('thêm hàng'));
    expect(screen.getByTestId('v2').textContent).toBe('[{"method":"cash","amount":"500000"}]');
  });
});

describe('QA 14/12 vòng 7 (lỗi 10): tài khoản nhận không còn dùng được', () => {
  it('đổi về tài khoản mặc định của chi nhánh', async () => {
    function Box3() {
      const [v, setV] = useState<PayRow[]>([{ method: 'bank', amount: '100000', ref: 'FT1', bankAccountId: 'tk-cu' }]);
      return (
        <>
          <PaymentsInput value={v} onChange={setV} due="100000" />
          <output data-testid="v3">{JSON.stringify(v)}</output>
        </>
      );
    }
    render(<Box3 />);
    await waitFor(() => expect(screen.getByTestId('v3').textContent).toContain('"bankAccountId":"tk1"'));
  });
});

describe('W49: màn làm việc toàn màn hình (ẩn thanh dưới, có nút X)', () => {
  it('nhận đúng màn làm việc', async () => {
    const { isTaskPath } = await import('../lib/task-mode');
    for (const p of ['/sales/vehicles/new', '/sales/vehicles/new?vin=X', '/workshop/new/bao-hanh', '/receiving/new', '/transfers/new', '/stock-out/internal/new', '/purchasing/new', '/pos', '/money/thu', '/counts/abc']) expect(isTaskPath(p)).toBe(true);
    for (const p of ['/', '/dashboard', '/find-car', '/customers', '/receiving', '/counts', '/money', '/sales/vehicles/abc']) expect(isTaskPath(p)).toBe(false);
  });
});
