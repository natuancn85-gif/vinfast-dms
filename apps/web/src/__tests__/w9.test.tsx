import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi as v } from 'vitest';
import { AskApproval } from '../components/AskApproval';
import { ApiError } from '../lib/api';

afterEach(() => {
  cleanup();
  v.unstubAllGlobals();
  v.useRealTimers();
});
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });

describe('Xin duyệt', () => {
  it('lỗi cần duyệt → bấm xin duyệt → quản lý duyệt → tự gửi lại kèm mã duyệt', async () => {
    v.useFakeTimers({ shouldAdvanceTime: true });
    const calls: { url: string; body: unknown }[] = [];
    let status = 'pending';
    v.stubGlobal('fetch', async (url: string, i?: RequestInit) => {
      calls.push({ url, body: i?.body ? JSON.parse(String(i.body)) : null });
      return json({ id: 'ap-1', status, decisionNote: null });
    });
    const err = new ApiError('DEBT_NEEDS_APPROVAL', 'Khách nợ 200000đ: cần quản lý duyệt.', 403, { kind: 'pos_sale', amount: '200000', summary: 'Bán quầy 200000đ: khách nợ 200000đ' });
    const onApproved = v.fn();
    render(<AskApproval error={err} onApproved={onApproved} />);
    expect(screen.getByText(/Cần quản lý duyệt: Bán quầy/)).toBeTruthy();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Xin quản lý duyệt' })));
    expect(calls[0]).toMatchObject({ url: '/api/v1/approvals/requests', body: { kind: 'pos_sale', amount: '200000' } });
    expect(await screen.findByText(/chờ quản lý duyệt/)).toBeTruthy();
    status = 'approved';
    await act(async () => {
      await v.advanceTimersByTimeAsync(4100);
    });
    expect(onApproved).toHaveBeenCalledWith('ap-1');
  });

  it('lỗi thường thì không hiện gì', () => {
    const { container } = render(<AskApproval error={new ApiError('X', 'lỗi', 400)} onApproved={() => undefined} />);
    expect(container.textContent).toBe('');
  });
});
