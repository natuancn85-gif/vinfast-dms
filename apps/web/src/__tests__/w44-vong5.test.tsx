/** W44 vòng 5 (Gemini): ô số lượng dòng lệnh xưởng chỉ một dấu chấm, tối đa 3 số lẻ. */
import { describe, expect, it } from 'vitest';
import { oneDot } from '../screens/Workshop';

describe('W44 vòng 5: số lượng dòng lệnh xưởng', () => {
  it('nhiều dấu chấm gộp về một, tối đa 3 số lẻ, dấu phẩy là dấu chấm', () => {
    expect(oneDot('1.2.3')).toBe('1.23');
    expect(oneDot('1,5')).toBe('1.5');
    expect(oneDot('2.12345')).toBe('2.123');
    expect(oneDot('3a')).toBe('3');
    expect(Number.isNaN(Number(oneDot('1.2.3')))).toBe(false);
  });
});

describe('W44 vòng 6: mở app lúc mất mạng', () => {
  it('lỗi mạng khi hỏi phiên → giữ đăng nhập (không xóa token); máy chủ báo 401 mới xóa', async () => {
    const { cleanup, render, screen } = await import('@testing-library/react');
    const { vi } = await import('vitest');
    const { App } = await import('../App');
    const { SessionProvider } = await import('../lib/session');
    localStorage.setItem('vin.token', 't-giu');
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('Failed to fetch');
    });
    render(
      <SessionProvider>
        <App />
      </SessionProvider>,
    );
    await screen.findAllByText(/Đăng nhập/);
    expect(localStorage.getItem('vin.token')).toBe('t-giu');
    cleanup();
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ code: 'UNAUTHORIZED', message: 'hết phiên' }), { status: 401 }));
    render(
      <SessionProvider>
        <App />
      </SessionProvider>,
    );
    await screen.findAllByText(/Đăng nhập/);
    expect(localStorage.getItem('vin.token')).toBeNull();
    cleanup();
    vi.unstubAllGlobals();
    localStorage.clear();
  });
});
