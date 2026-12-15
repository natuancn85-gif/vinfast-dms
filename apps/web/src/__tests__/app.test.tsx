import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi as v } from 'vitest';
import { App } from '../App';
import { SessionProvider } from '../lib/session';
import { store } from '../lib/api';

afterEach(() => {
  cleanup();
  v.unstubAllGlobals();
  localStorage.clear();
  window.location.hash = '';
});

const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
const ME = {
  user: { id: 'u1', username: 'thukho' },
  branches: [{ branchId: 'b1', dealerCode: 'N64703', name: 'Chi nhánh A', permissions: ['stock.view', 'stock.transfer', 'docs.view'] }],
};

describe('Khung ứng dụng', () => {
  it('đăng nhập → một chi nhánh tự chọn → trang đầu chỉ hiện việc có quyền', async () => {
    v.stubGlobal('fetch', async (url: string) => {
      if (url.endsWith('/auth/login')) return json({ token: 't', mustChangePassword: false, branches: ME.branches });
      if (url.endsWith('/auth/me')) return json(ME);
      return json({}, 404);
    });
    render(
      <SessionProvider>
        <App />
      </SessionProvider>,
    );
    fireEvent.change(await screen.findByLabelText('Tên đăng nhập'), { target: { value: 'thukho' } });
    fireEvent.change(screen.getByLabelText('Mật khẩu'), { target: { value: 'matkhau123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Đăng nhập' }));
    // W26: menu dọc bên trái + ô trên trang đầu đều chỉ có mục người này được làm.
    expect((await screen.findAllByText('Nhập hàng')).length).toBeGreaterThan(0);
    expect(screen.queryByText('Bán xe')).toBeNull();
    expect(screen.queryByText('Cảnh báo lệch')).toBeNull();
    expect(localStorage.getItem('vin.branch')).toBe('b1');
  });

  it('mật khẩu tạm → bắt đổi mật khẩu trước', async () => {
    v.stubGlobal('fetch', async (url: string) => {
      if (url.endsWith('/auth/login')) return json({ token: 't', mustChangePassword: true, branches: ME.branches });
      if (url.endsWith('/auth/me')) return json(ME);
      return json({}, 404);
    });
    render(
      <SessionProvider>
        <App />
      </SessionProvider>,
    );
    fireEvent.change(await screen.findByLabelText('Tên đăng nhập'), { target: { value: 'a' } });
    fireEvent.change(screen.getByLabelText('Mật khẩu'), { target: { value: 'b' } });
    fireEvent.click(screen.getByRole('button', { name: 'Đăng nhập' }));
    expect(await screen.findByText(/mật khẩu tạm/)).toBeTruthy();
  });

  it('màn hình không có quyền → báo, không gọi API', async () => {
    store.token = 't';
    localStorage.setItem('vin.branch', 'b1');
    window.location.hash = '/dms';
    const f = v.fn(async (url: string) => (url.endsWith('/auth/me') ? json(ME) : json({}, 404)));
    v.stubGlobal('fetch', f);
    render(
      <SessionProvider>
        <App />
      </SessionProvider>,
    );
    expect(await screen.findByText(/chưa có quyền/)).toBeTruthy();
    expect(f.mock.calls.some((c) => String(c[0]).includes('dms-imports'))).toBe(false);
  });
});
