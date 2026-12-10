/** W43: mở qua wifi (http, không https) trình duyệt không có crypto.randomUUID → bù; màn văng lỗi không trắng cả trang. */
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ErrorBoundary } from '../components/ErrorBoundary';

describe('W43: chống trắng màn', () => {
  it('bù crypto.randomUUID khi trình duyệt tắt nó', async () => {
    const old = crypto.randomUUID;
    Object.defineProperty(crypto, 'randomUUID', { value: undefined, configurable: true, writable: true });
    vi.resetModules();
    await import('../lib/polyfill');
    const id = crypto.randomUUID();
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(crypto.randomUUID()).not.toBe(id);
    Object.defineProperty(crypto, 'randomUUID', { value: old, configurable: true, writable: true });
  });

  it('màn văng lỗi: hiện thông báo + nút tải lại, không trắng', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const Boom = () => {
      throw new Error('hỏng thử');
    };
    render(
      <ErrorBoundary resetKey="/a">
        <Boom />
      </ErrorBoundary>,
    );
    expect(screen.getByText('Màn này gặp lỗi')).toBeTruthy();
    expect(screen.getByText('hỏng thử')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Tải lại trang' })).toBeTruthy();
    spy.mockRestore();
  });
});

describe('W43: hỏi lại trước khi xóa, hủy, sửa', async () => {
  const { confirmText } = await import('../lib/api');
  it('xóa, hủy, sửa có câu cảnh báo; tạo mới và lưu tự động thì không', () => {
    expect(confirmText('DELETE', '/x/1')).toMatch(/XÓA/);
    expect(confirmText('POST', '/pos/sales/1/cancel')).toMatch(/HỦY/);
    expect(confirmText('PUT', '/staff/users/1/profile')).toMatch(/Lưu thay đổi/);
    expect(confirmText('PATCH', '/customers/1')).toMatch(/trước và sau/);
    expect(confirmText('POST', '/pos/sales')).toBeNull();
    expect(confirmText('PUT', '/inventory/counts/1/entries')).toBeNull();
  });
});
