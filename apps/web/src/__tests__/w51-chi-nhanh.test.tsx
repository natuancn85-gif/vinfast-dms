/** W51: Cài đặt → Chi nhánh: danh sách, thêm chi nhánh (mã viết hoa), ngừng hoạt động; menu chỉ hiện khi có quyền. */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Branches } from '../screens/Branches';
import { ALL_ITEMS } from '../menu';

const reloadBranches = vi.fn(async () => undefined);
vi.mock('../lib/session', () => ({ useSession: () => ({ can: () => true, reloadBranches }) }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const rows = [
  { id: 'b1', dealerCode: 'N64703', name: 'Hòa Bình (giả)', hasWorkshop: true, cashHandoverMethod: 'cash', active: true, createdAt: '2026-12-01T00:00:00Z', users: 5, warehouses: 6, current: true },
  { id: 'b2', dealerCode: 'N64702', name: 'Kim Bôi (giả)', hasWorkshop: false, cashHandoverMethod: 'cash', active: true, createdAt: '2026-12-01T00:00:00Z', users: 2, warehouses: 6, current: false },
];
const wait = () => act(async () => new Promise((r) => setTimeout(r, 10)));

function fakeApi() {
  const calls: { method: string; url: string; body: unknown }[] = [];
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    calls.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    return new Response(JSON.stringify(method === 'GET' ? rows : { id: 'b3' }), { status: method === 'POST' ? 201 : 200 });
  });
  return calls;
}

describe('W51 chi nhánh', () => {
  it('menu Cài đặt có mục Chi nhánh, cần quyền branch.update', () => {
    expect(ALL_ITEMS.find((i) => i.path === '/settings/branches')).toMatchObject({ label: 'Chi nhánh', perm: 'branch.update' });
  });

  it('liệt kê chi nhánh; thêm chi nhánh gửi mã viết hoa; tải lại danh sách chi nhánh của phiên', async () => {
    const calls = fakeApi();
    render(<Branches />);
    await wait();
    expect(screen.getByText('Hòa Bình (giả)')).toBeTruthy();
    expect(screen.getByText('Đang làm việc')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Thêm chi nhánh' }));
    const save = screen.getByRole('button', { name: 'Lưu' }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Tên chi nhánh'), { target: { value: 'Lạc Sơn' } });
    fireEvent.change(screen.getByLabelText('Mã đại lý DMS'), { target: { value: 'n64799' } });
    expect(save.disabled).toBe(false);
    await act(async () => fireEvent.click(save));
    await wait();
    const post = calls.find((c) => c.method === 'POST');
    expect(post?.url).toContain('/settings/branches');
    expect(post?.body).toEqual({ dealerCode: 'N64799', name: 'Lạc Sơn', hasWorkshop: true, cashHandoverMethod: 'cash' });
    expect(reloadBranches).toHaveBeenCalled();
    expect(screen.getByText(/Đã thêm chi nhánh Lạc Sơn/)).toBeTruthy();
  });

  it('không ngừng được chi nhánh đang làm việc; chi nhánh khác thì gửi ngừng hoạt động', async () => {
    const calls = fakeApi();
    render(<Branches />);
    await wait();
    fireEvent.click(screen.getByRole('button', { name: 'Sửa chi nhánh Hòa Bình (giả)' }));
    expect((screen.getByRole('button', { name: 'Ngừng hoạt động' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Bỏ qua' }));
    fireEvent.click(screen.getByRole('button', { name: 'Sửa chi nhánh Kim Bôi (giả)' }));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Ngừng hoạt động' })));
    await wait();
    expect(calls.find((c) => c.method === 'PUT')).toMatchObject({ url: expect.stringContaining('/settings/branches/b2/active'), body: { active: false } });
  });
});
