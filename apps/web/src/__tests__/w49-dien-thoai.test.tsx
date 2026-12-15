/** W49 (anh dặn): giao diện điện thoại theo màu web — thanh dưới, bảng "Thêm", bảng tự có nhãn cột, bộ lọc gập. */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FilterPane } from '../components/ListKit';
import { MobileNav } from '../components/MobileNav';
import { ALL_ITEMS } from '../menu';
import { labelTable } from '../lib/table-labels';

const allowed = new Set(['dashboard.view', 'vehicle_sale.create', 'vehicle_sale.view', 'ro.create', 'ro.view', 'product.view', 'cashbook.view']);
const logout = vi.fn();
vi.mock('../lib/session', () => ({
  useSession: () => ({
    user: { username: 'gia' },
    logout,
    can: (p: string | string[]) => (Array.isArray(p) ? p : [p]).some((x) => allowed.has(x)),
  }),
}));

afterEach(cleanup);

describe('W49: thanh dưới điện thoại', () => {
  it('chỉ hiện nhóm được quyền + nút Thêm; mục đang mở sáng đúng nhóm', () => {
    const active = ALL_ITEMS.find((i) => i.path === '/catalog')!;
    render(<MobileNav path="/catalog" active={active} />);
    const tabs = screen.getByRole('navigation', { name: 'Menu điện thoại' });
    const names = Array.from(tabs.querySelectorAll('button')).map((b) => b.textContent);
    expect(names).toEqual(['Tổng quan', 'Bán xe', 'Tìm xe, PT', 'Kho', 'Thêm']);
    expect(screen.getByRole('button', { name: 'Kho' }).getAttribute('aria-current')).toBe('page');
  });

  it('Thêm: mở bảng mọi chức năng được quyền + đăng xuất', () => {
    render(<MobileNav path="/" active={null} />);
    fireEvent.click(screen.getByRole('button', { name: 'Thêm' }));
    const sheet = screen.getByRole('dialog', { name: 'Tất cả chức năng' });
    expect(sheet.textContent).toContain('Sổ quỹ, công nợ khách');
    expect(sheet.textContent).not.toContain('Công nợ VinFast');
    fireEvent.click(screen.getByRole('button', { name: 'Đăng xuất' }));
    expect(logout).toHaveBeenCalled();
  });
});

describe('W49: bảng thành thẻ có nhãn', () => {
  it('ô lấy nhãn theo tiêu đề cột; ô gộp cột và ô đã có nhãn giữ nguyên', () => {
    document.body.innerHTML = `<table class="table"><thead><tr><th>Mã</th><th colspan="2">Tên</th><th>Tồn</th></tr></thead>
      <tbody><tr><td>A1</td><td>Xe</td><td>đỏ</td><td data-label="Riêng">3</td></tr><tr><td colspan="4">Chưa có gì.</td></tr></tbody></table>`;
    labelTable(document.querySelector('table')!);
    const [a, b, c, d] = Array.from(document.querySelectorAll('tbody tr:first-child td'));
    expect([a, b, c, d].map((x) => x!.getAttribute('data-label'))).toEqual(['Mã', 'Tên', 'Tên', 'Riêng']);
    expect(document.querySelector('td[colspan="4"]')!.hasAttribute('data-label')).toBe(false);
  });
});

describe('W49: bộ lọc gập', () => {
  it('nút Bộ lọc mở / ẩn cột lọc', () => {
    render(
      <FilterPane>
        <span>Ô lọc</span>
      </FilterPane>,
    );
    const aside = screen.getByText('Ô lọc').parentElement!;
    expect(aside.className).not.toContain('open');
    fireEvent.click(screen.getByRole('button', { name: /Bộ lọc/ }));
    expect(aside.className).toContain('open');
    expect(screen.getByRole('button', { name: /Ẩn bộ lọc/ })).toBeTruthy();
  });
});
