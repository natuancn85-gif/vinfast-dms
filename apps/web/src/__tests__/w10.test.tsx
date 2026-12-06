import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi as v } from 'vitest';
import { AskApproval } from '../components/AskApproval';
import { PaymentsInput, type PayRow } from '../components/Payments';
import { ApiError } from '../lib/api';

afterEach(() => {
  cleanup();
  v.unstubAllGlobals();
});
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });

describe('W10', () => {
  it('vượt ngưỡng quản lý: nút ghi rõ xin chủ đại lý duyệt', () => {
    const err = new ApiError('EXPENSE_NEEDS_APPROVAL', 'cần chủ đại lý duyệt', 403, { kind: 'expense', amount: '6000000', summary: 'Phiếu chi 6000000đ', level: 'owner' });
    render(<AskApproval error={err} onApproved={() => undefined} />);
    expect(screen.getByText(/Cần chủ đại lý duyệt/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Xin chủ đại lý duyệt' })).toBeTruthy();
  });

  it('khách còn tiền cọc: hiện ô trừ tiền cọc, không cho trừ quá phần còn lại', async () => {
    v.stubGlobal('fetch', async () => json({ id: 'c1', freeDeposit: '1000000' }));
    let last: PayRow[] = [];
    function Host() {
      const [p, setP] = useState<PayRow[]>([]);
      last = p;
      return <PaymentsInput value={p} onChange={setP} customerId="c1" />;
    }
    render(<Host />);
    const box = await screen.findByLabelText('Trừ tiền cọc');
    expect(screen.getByText(/còn 1\.000\.000đ/)).toBeTruthy();
    await act(async () => fireEvent.change(box, { target: { value: '5000000' } }));
    expect(last).toEqual([{ method: 'deposit', amount: '1000000' }]);
  });

  it('khách không có tiền cọc: không hiện ô trừ cọc', async () => {
    v.stubGlobal('fetch', async () => json({ id: 'c2', freeDeposit: '0' }));
    render(<PaymentsInput value={[]} onChange={() => undefined} customerId="c2" />);
    await act(async () => undefined);
    expect(screen.queryByLabelText('Trừ tiền cọc')).toBeNull();
  });
});
