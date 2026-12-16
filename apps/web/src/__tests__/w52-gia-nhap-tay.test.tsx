/** W52 (anh dặn 16/12/2026): xe "nhận tạm" gõ giá nhập ngay ở phiếu nhập, gửi kèm khóa chống trùng. */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi as v } from 'vitest';
import { StubCost } from '../screens/Receiving';

afterEach(() => v.unstubAllGlobals());

describe('W52: gõ giá xe nhận tạm', () => {
  it('chỉ nhận số đồng > 0; gửi giá kèm Idempotency-Key rồi tải lại phiếu', async () => {
    const calls: { url: string; body: string; key: string | undefined }[] = [];
    v.stubGlobal('fetch', async (url: string, i?: RequestInit) => {
      calls.push({ url, body: String(i?.body), key: (i?.headers as Record<string, string>)['Idempotency-Key'] });
      return new Response(JSON.stringify({ docNo: 'GRV-1', duplicate: false }), { status: 201 });
    });
    const done = v.fn();
    render(<StubCost lineId="l1" serial="RPXV6AAA000000072" onDone={done} />);
    const btn = screen.getByRole('button', { name: 'Lưu giá' }) as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Giá nhập xe RPXV6AAA000000072'), { target: { value: '29.000.000' } });
    expect(btn.disabled).toBe(false);
    fireEvent.click(btn);
    await waitFor(() => expect(done).toHaveBeenCalled());
    expect(calls[0]!.url).toContain('/receiving/lines/l1/cost');
    expect(JSON.parse(calls[0]!.body)).toEqual({ unitCost: '29000000' });
    expect(calls[0]!.key).toBeTruthy();
  });
});
