/**
 * W51 vòng 4 (tiêu chí 5.8): kiểm khả năng tiếp cận (axe-core, chuẩn WCAG 2.1 A/AA) trên màn đăng nhập và màn sau đăng nhập.
 * Chặn lỗi mức nghiêm trọng / rất nghiêm trọng: nút không tên, ô nhập không nhãn, ARIA sai, trùng id.
 * (Độ tương phản màu do jsdom không vẽ nên kiểm bằng bảng token trong docs/giao-dien/bang-token.md.)
 */
import { cleanup, render, screen } from '@testing-library/react';
import axe from 'axe-core';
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

async function serious(node: Element) {
  const r = await axe.run(node, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] }, rules: { 'color-contrast': { enabled: false } } });
  return r.violations.filter((x) => x.impact === 'serious' || x.impact === 'critical').map((x) => `${x.id}: ${x.nodes.map((n) => n.target.join(' ')).join(', ')}`);
}

const app = () =>
  render(
    <SessionProvider>
      <App />
    </SessionProvider>,
  );

describe('W51: tiếp cận (axe)', () => {
  it('màn đăng nhập không có lỗi tiếp cận nghiêm trọng', async () => {
    v.stubGlobal('fetch', async () => json({ code: 'SESSION_EXPIRED' }, 401));
    const { container } = app();
    await screen.findByLabelText('Mật khẩu');
    expect(await serious(container)).toEqual([]);
  });

  it('trang đầu sau đăng nhập (menu, thanh dưới điện thoại) không có lỗi tiếp cận nghiêm trọng', async () => {
    store.token = 't';
    const ME = { user: { id: 'u1', username: 'quanly' }, branches: [{ branchId: 'b1', dealerCode: 'N64703', name: 'Chi nhánh A', permissions: ['*'] }] };
    v.stubGlobal('fetch', async (url: string) => (url.endsWith('/auth/me') ? json(ME) : json([])));
    const { container } = app();
    await screen.findAllByText(/Chi nhánh A/);
    expect(await serious(container)).toEqual([]);
  });
});
