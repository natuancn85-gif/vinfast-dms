/** W43 (người thử 09/12): danh sách Kiểm kho → "+ Kiểm kho" (cùng một khối) làm trắng cả app vì số hook lệch. */
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../lib/use-api', () => ({
  useApi: () => ({ data: null, loading: false, error: null, reload: () => undefined }),
}));

describe('W43: Kiểm kho không trắng màn', () => {
  it('cùng một khối đổi từ danh sách sang tạo mới (không có key) không văng lỗi', async () => {
    const { Counts } = await import('../screens/Counts');
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { rerender } = render(<Counts />);
    expect(() => rerender(<Counts mode="new" />)).not.toThrow();
    expect(screen.getByText('Tạo phiếu kiểm kho')).toBeTruthy();
    expect(() => rerender(<Counts />)).not.toThrow();
    expect(screen.queryByText('Tạo phiếu kiểm kho')).toBeNull();
    spy.mockRestore();
  });
});
