import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi as v } from 'vitest';
import { ShopApp, shopPrice } from '../shop/ShopApp';

afterEach(() => {
  cleanup();
  v.unstubAllGlobals();
  localStorage.clear();
});
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });

describe('Trang bán hàng cho khách', () => {
  it('giá có dấu chấm', () => {
    expect(shopPrice('30000000')).toBe('30.000.000 ₫');
  });
  it('một cửa hàng: tự chọn, hiện xe; đăng ký lái thử gửi đủ, có đồng ý, ô bẫy trống', async () => {
    const posts: any[] = [];
    v.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (url.endsWith('/shop/branches')) return json([{ id: '11111111-1111-4111-8111-111111111111', name: 'Cửa hàng Giả' }]);
      if (url.endsWith('/shop/consent')) return json({ text: 'Tôi đồng ý cho liên hệ.' });
      if (url.includes('/shop/vehicles')) return json([{ productCode: 'XE-GIA', kind: 'vehicle', title: 'Xe Giả', description: null, imageUrl: null, price: '30000000', availability: 'in_stock' }]);
      if (url.endsWith('/shop/leads')) {
        posts.push(JSON.parse(String(init!.body)));
        return json({ ok: true }, 201);
      }
      return json({}, 404);
    });
    render(<ShopApp />);
    await screen.findByText('30.000.000 ₫');
    expect(screen.getByText('Còn xe')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Đăng ký lái thử / giữ xe' }));
    fireEvent.change(screen.getByLabelText('Họ tên'), { target: { value: 'Khách Giả' } });
    fireEvent.change(screen.getByLabelText('Số điện thoại'), { target: { value: '0900000001' } });
    const send = screen.getByRole('button', { name: 'Gửi thông tin' }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    fireEvent.click(screen.getByLabelText('Tôi đồng ý cho liên hệ.'));
    fireEvent.click(send);
    await screen.findByText('Cảm ơn anh/chị!');
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toMatchObject({ branchId: '11111111-1111-4111-8111-111111111111', kind: 'test_ride', name: 'Khách Giả', phone: '0900000001', productCode: 'XE-GIA', consent: true });
    expect(posts[0].website).toBeUndefined();
  });
});
