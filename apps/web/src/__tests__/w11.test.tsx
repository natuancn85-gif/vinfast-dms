import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi as v } from 'vitest';
import { BULK_MAX, bulkLines, Catalog } from '../screens/Catalog';

afterEach(() => {
  cleanup();
  v.unstubAllGlobals();
});
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });

describe('W11 dán bảng giá', () => {
  it('đọc mã + giá kiểu Việt Nam, báo dòng giá hỏng', () => {
    const rows = [
      { rowNo: 1, cells: { code: 'PT-01', price: '1.250.000' } },
      { rowNo: 2, cells: { code: 'PT-02', price: '1.250.000,00' } },
      { rowNo: 3, cells: { code: 'PT-03', price: 'abc' } },
      { rowNo: 4, cells: { code: '', price: '5' } },
    ];
    const r = bulkLines({ text: '', rows, missing: [] });
    expect(r.lines).toEqual([
      { productCode: 'PT-01', price: '1250000' },
      { productCode: 'PT-02', price: '1250000' },
    ]);
    expect(r.bad).toEqual(['dòng 3 (PT-03)']);
  });

  it('máy chủ báo lỗi từng dòng: hiện danh sách, không báo đã lưu', async () => {
    const calls: { url: string; body?: string; key?: string }[] = [];
    v.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      calls.push({ url, body: init?.body as string | undefined, key: (init?.headers as Record<string, string> | undefined)?.['Idempotency-Key'] });
      if (url.includes('/prices/bulk')) return json({ code: 'PRICE_BULK_INVALID', message: 'Bảng giá có 1 dòng lỗi, chưa lưu dòng nào.', errors: [{ line: 2, productCode: 'XX', message: 'Mã chưa có trong danh mục' }] }, 400);
      return json([]);
    });
    render(<Catalog />);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Dán bảng giá' })));
    await act(async () => fireEvent.change(screen.getByLabelText('Dán bảng'), { target: { value: 'Mã hàng\tGiá\nPT-01\t100.000\nXX\t200.000' } }));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Đặt giá cho 2 mã' })));
    expect(JSON.parse(calls.find((c) => c.url.includes('/prices/bulk'))!.body!).lines).toEqual([
      { productCode: 'PT-01', price: '100000' },
      { productCode: 'XX', price: '200000' },
    ]);
    expect((await screen.findByTestId('bulk-errors')).textContent).toContain('Dòng 2 XX: Mã chưa có trong danh mục');
    // Có khóa chống gửi trùng; bấm lại cùng bảng thì gửi cùng khóa.
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Đặt giá cho 2 mã' })));
    const keys = calls.filter((c) => c.url.includes('/prices/bulk')).map((c) => c.key);
    expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(keys[1]).toBe(keys[0]);
  });

  it('dán quá giới hạn: báo rõ phải chia bảng, nút khóa', async () => {
    v.stubGlobal('fetch', async () => json([]));
    render(<Catalog />);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Dán bảng giá' })));
    const text = ['Mã hàng\tGiá', ...Array.from({ length: BULK_MAX + 1 }, (_, i) => `PT-${i}\t1000`)].join('\n');
    await act(async () => fireEvent.change(screen.getByLabelText('Dán bảng'), { target: { value: text } }));
    expect(screen.getByTestId('bulk-too-many').textContent).toContain(`tối đa ${BULK_MAX}`);
    expect((screen.getByRole('button', { name: `Đặt giá cho ${BULK_MAX + 1} mã` }) as HTMLButtonElement).disabled).toBe(true);
  });
});
