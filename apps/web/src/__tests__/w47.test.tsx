/** W47: ô Trả thẳng / Trả góp trên đơn xe. */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi, vi as v } from 'vitest';
import { InstallmentBox, installmentBody, noInstallment, type InstallmentDraft } from '../screens/VehicleSales';

vi.mock('../lib/session', () => ({ useSession: () => ({ can: () => true, branchId: 'b1' }) }));
afterEach(() => {
  cleanup();
  v.unstubAllGlobals();
});

describe('W47 trả góp', () => {
  it('tick Trả góp: hiện đơn vị (một đơn vị thì chọn sẵn), số tiền gợi ý = phần còn lại; Trả thẳng thì không gửi trả góp', async () => {
    v.stubGlobal('fetch', async () => new Response(JSON.stringify([{ id: 'fc-1', name: 'Tài chính Giả A' }]), { status: 200 }));
    let last: InstallmentDraft = noInstallment();
    function Host() {
      const [d, setD] = useState<InstallmentDraft>(noInstallment);
      last = d;
      return <InstallmentBox value={d} onChange={setD} rest={30_000_000n} />;
    }
    render(<Host />);
    expect(screen.queryByLabelText('Đơn vị trả góp')).toBeNull();
    await act(async () => new Promise((r) => setTimeout(r, 10)));
    await act(async () => fireEvent.click(screen.getByLabelText('Trả góp')));
    expect(screen.getByRole('option', { name: 'Tài chính Giả A' })).toBeTruthy();
    expect(last).toMatchObject({ on: true, financeCompanyId: 'fc-1', amount: '30000000' });
    expect(installmentBody(last)).toEqual({ financeCompanyId: 'fc-1', amount: '30000000', contractNo: undefined });
    await act(async () => fireEvent.click(screen.getByLabelText('Trả thẳng')));
    expect(installmentBody(last)).toBeUndefined();
  });
});
