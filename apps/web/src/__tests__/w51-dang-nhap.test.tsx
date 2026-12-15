/** W51 (tiêu chí 1.2, 1.4, 1.5): đăng nhập PIN, mã 2 bước, tự làm mới token khi hết hạn. */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi as v } from 'vitest';
import { App } from '../App';
import { SessionProvider } from '../lib/session';
import { api, store } from '../lib/api';

afterEach(() => {
  cleanup();
  v.unstubAllGlobals();
  localStorage.clear();
  window.location.hash = '';
});

const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
const ME = { user: { id: 'u1', username: 'thungan' }, branches: [{ branchId: 'b1', dealerCode: 'N64703', name: 'Chi nhánh A', permissions: ['docs.view'] }] };
const app = () =>
  render(
    <SessionProvider>
      <App />
    </SessionProvider>,
  );

describe('W51: đăng nhập', () => {
  it('máy đã ghi nhớ: chỉ gõ PIN; sai PIN 5 lần → máy quên, về đăng nhập mật khẩu', async () => {
    localStorage.setItem('vin.devices', JSON.stringify([{ deviceId: 'd1', deviceSecret: 's'.repeat(43), username: 'thungan' }]));
    const calls: string[] = [];
    v.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      calls.push(url);
      if (url.endsWith('/auth/refresh')) return json({ code: 'SESSION_EXPIRED' }, 401);
      if (url.endsWith('/auth/pin-login')) {
        const b = JSON.parse(String(init?.body)) as { pin: string };
        return b.pin === '2580' ? json({ token: 't' }) : json({ code: 'PIN_LOCKED', message: 'Sai PIN 5 lần' }, 401);
      }
      if (url.endsWith('/auth/me')) return json(ME);
      return json({}, 404);
    });
    app();
    const pin = await screen.findByLabelText('PIN');
    expect(screen.queryByLabelText('Mật khẩu')).toBeNull();
    fireEvent.change(pin, { target: { value: '0000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Đăng nhập' }));
    expect(await screen.findByText('Sai PIN 5 lần')).toBeTruthy();
    expect(await screen.findByLabelText('Mật khẩu')).toBeTruthy();
    expect(localStorage.getItem('vin.devices')).toBe('[]');
  });

  it('tài khoản có 2 bước: hỏi mã 6 số rồi mới vào', async () => {
    v.stubGlobal('fetch', async (url: string) => {
      if (url.endsWith('/auth/refresh')) return json({}, 401);
      if (url.endsWith('/auth/login')) return json({ mfaRequired: true, ticket: 'ticket-gia-123' });
      if (url.endsWith('/auth/login/totp')) return json({ token: 't' });
      if (url.endsWith('/auth/me')) return json(ME);
      return json({}, 404);
    });
    app();
    fireEvent.change(await screen.findByLabelText('Tên đăng nhập'), { target: { value: 'quanly' } });
    fireEvent.change(screen.getByLabelText('Mật khẩu'), { target: { value: 'matkhau' } });
    fireEvent.click(screen.getByRole('button', { name: 'Đăng nhập' }));
    const code = await screen.findByLabelText('Mã 6 số');
    fireEvent.change(code, { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận' }));
    await waitFor(() => expect(store.token).toBe('t'));
  });

  it('quản lý chưa bật 2 bước → màn bật 2 bước trước mọi việc', async () => {
    localStorage.setItem('vin.token', 't');
    v.stubGlobal('fetch', async (url: string) => (url.endsWith('/auth/me') ? json({ ...ME, mustSetupTotp: true }) : json({}, 404)));
    app();
    expect(await screen.findByText('Bật xác thực 2 bước', { selector: 'h1' })).toBeTruthy();
  });

  it('token hết hạn (401): tự làm mới một lần rồi gửi lại đúng lệnh', async () => {
    store.token = 'cu';
    const seen: string[] = [];
    v.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      seen.push(`${url} ${(init?.headers as Record<string, string>)?.Authorization ?? ''}`);
      if (url.endsWith('/auth/refresh')) return json({ token: 'moi' });
      const auth = (init?.headers as Record<string, string>)?.Authorization;
      return auth === 'Bearer moi' ? json({ ok: 1 }) : json({ code: 'AUTH_REQUIRED' }, 401);
    });
    expect(await api('/x')).toEqual({ ok: 1 });
    expect(seen).toEqual(['/api/v1/x Bearer cu', '/api/v1/auth/refresh ', '/api/v1/x Bearer moi']);
  });
});
