/** W45 (anh bảo sửa nốt): ô hủy phiếu nhập / phiếu xuất: bắt lý do, gửi kèm khóa chống trùng, lỗi máy chủ hiện ra. */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi as v } from 'vitest';
import { CancelDoc } from '../components/CancelDoc';

afterEach(() => v.unstubAllGlobals());

describe('W45: CancelDoc', () => {
  it('chưa ghi lý do thì nút khóa; ghi rồi thì gửi lý do kèm Idempotency-Key và báo xong', async () => {
    const calls: { url: string; body: string; key: string | undefined }[] = [];
    v.stubGlobal('fetch', async (url: string, i?: RequestInit) => {
      calls.push({ url, body: String(i?.body), key: (i?.headers as Record<string, string>)['Idempotency-Key'] });
      return new Response(JSON.stringify({ duplicate: false }), { status: 201 });
    });
    const done = v.fn();
    render(<CancelDoc path="/receiving/receipts/abc/cancel" label="Hủy phiếu nhập" onDone={done} />);
    const btn = screen.getByRole('button', { name: 'Hủy phiếu nhập' }) as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Lý do hủy phiếu nhập'), { target: { value: 'gõ nhầm giá' } });
    expect(btn.disabled).toBe(false);
    fireEvent.click(btn);
    await waitFor(() => expect(done).toHaveBeenCalled());
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toContain('/receiving/receipts/abc/cancel');
    expect(JSON.parse(calls[0]!.body)).toEqual({ reason: 'gõ nhầm giá' });
    expect(calls[0]!.key).toBeTruthy();
  });

  it('máy chủ từ chối thì hiện câu báo, không coi là đã hủy', async () => {
    v.stubGlobal('fetch', async () => new Response(JSON.stringify({ code: 'RECEIPT_GOODS_MOVED', message: 'Hàng không còn ở kho nhập.' }), { status: 409 }));
    const done = v.fn();
    render(<CancelDoc path="/inventory/issues/abc/cancel" label="Hủy phiếu xuất" onDone={done} />);
    fireEvent.change(screen.getByLabelText('Lý do hủy phiếu xuất'), { target: { value: 'lập nhầm' } });
    fireEvent.click(screen.getByRole('button', { name: 'Hủy phiếu xuất' }));
    await waitFor(() => expect(screen.getByText(/Hàng không còn ở kho nhập/)).toBeTruthy());
    expect(done).not.toHaveBeenCalled();
  });
});
