import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi as v } from 'vitest';
import { PaymentsInput, type PayRow } from '../components/Payments';
import { DashboardBody, periodRange, type DashboardData } from '../screens/Dashboard';

afterEach(() => {
  cleanup();
  v.unstubAllGlobals();
});
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });

describe('W26', () => {
  it('kỳ xem tổng quan theo giờ Việt Nam', () => {
    const now = new Date('2026-03-31T18:30:00Z'); // 01:30 ngày 01/04 giờ Việt Nam
    expect(periodRange('today', now)).toEqual({ from: '2026-04-01', to: '2026-04-01' });
    expect(periodRange('month', now)).toEqual({ from: '2026-04-01', to: '2026-04-01' });
    expect(periodRange('lastMonth', now)).toEqual({ from: '2026-03-01', to: '2026-03-31' });
    expect(periodRange('7d', now)).toEqual({ from: '2026-03-26', to: '2026-04-01' });
    expect(periodRange('lastMonth', new Date('2026-01-10T03:00:00Z'))).toEqual({ from: '2025-12-01', to: '2025-12-31' });
  });

  it('tổng quan: số xe, nhân viên bán, chi nhánh, loại xe', () => {
    const d: DashboardData = {
      range: { from: '2026-04-01', to: '2026-04-02' },
      kpis: { vehiclesOrdered: 3, vehiclesDelivered: 2, vehicleRevenue: '90000000', goodsRevenue: '1500000', posCount: 1, workshopRevenue: '300000', workshopCount: 1, cashIn: '50000000', bankIn: '20000000', openAlerts: 0, vehiclesInStock: 7 },
      daily: [
        { day: '2026-04-01', vehicle: '60000000', goods: '1000000', workshop: '0' },
        { day: '2026-04-02', vehicle: '30000000', goods: '500000', workshop: '300000' },
      ],
      byBranch: [{ id: 'b1', name: 'Hòa Bình', vehicles: 3, vehicle: '90000000', goods: '1500000', workshop: '300000' }],
      bySeller: [{ id: 'u1', name: 'Nhân viên A', vehicles: 2, vehicle: '60000000', goods: '1000000' }],
      byModel: [{ model: 'Feliz 2025', color: 'Xanh lá', count: 2, vehicle: '60000000' }],
      stockByModel: [{ model: 'Evo Grand', count: 7 }],
    };
    render(<DashboardBody d={d} />);
    // W48: con số hero = doanh thu kỳ (xe 90tr + đồ 1,5tr + sửa 0,3tr = 91,8 triệu), xe bán thành một dòng trong danh sách.
    expect(screen.getByText('91,8')).toBeTruthy();
    expect(screen.getByText('Xe bán (chốt đơn): 3 xe')).toBeTruthy();
    expect(screen.getByText('Đã giao 2 xe')).toBeTruthy();
    expect(screen.getByText('Nhân viên A')).toBeTruthy();
    expect(screen.getAllByText('Hòa Bình').length).toBe(1);
    expect(screen.getByText('Feliz 2025')).toBeTruthy();
    expect(screen.getByText('Evo Grand')).toBeTruthy();
  });

  it('chuyển khoản: chọn tài khoản nhận, mặc định tài khoản đánh dấu mặc định', async () => {
    v.stubGlobal('fetch', async (url: string) =>
      url.includes('/bank-accounts')
        ? json([
            { id: '11111111-1111-4111-8111-111111111111', bankName: 'Vietcombank', accountNo: '0123456789', accountName: 'CUA HANG', isDefault: true },
            { id: '22222222-2222-4222-8222-222222222222', bankName: 'BIDV', accountNo: '9876543210', accountName: 'CUA HANG', isDefault: false },
          ])
        : json({}, 404),
    );
    let last: PayRow[] = [];
    function Host() {
      const [p, setP] = useState<PayRow[]>([]);
      last = p;
      return <PaymentsInput value={p} onChange={setP} due="5000000" />;
    }
    render(<Host />);
    fireEvent.change(screen.getByLabelText('Chuyển khoản'), { target: { value: '5000000' } });
    const sel = (await screen.findByLabelText('Tài khoản nhận')) as HTMLSelectElement;
    expect(sel.value).toBe('11111111-1111-4111-8111-111111111111');
    fireEvent.change(sel, { target: { value: '22222222-2222-4222-8222-222222222222' } });
    expect(last).toEqual([{ method: 'bank', amount: '5000000', ref: '', bankAccountId: '22222222-2222-4222-8222-222222222222' }]);
  });
});
