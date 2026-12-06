import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi as v } from 'vitest';
import { PhotoInput } from '../components/Photos';

afterEach(() => {
  cleanup();
  v.unstubAllGlobals();
});

describe('Chụp ảnh', () => {
  it('chọn ảnh → tải lên /photos (form) → giữ chuỗi photo:<id>; bỏ ảnh được', async () => {
    const calls: { url: string; body: unknown }[] = [];
    v.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      calls.push({ url, body: init?.body });
      if (url.endsWith('/photos')) return new Response(JSON.stringify({ id: 'a1', ref: 'photo:a1' }), { status: 201 });
      return new Response(new Blob([new Uint8Array([1])]), { status: 200 });
    });
    v.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} }));
    let last: string[] = [];
    function H() {
      const [p, setP] = useState<string[]>([]);
      last = p;
      return <PhotoInput value={p} onChange={setP} max={2} label="Ảnh thử" />;
    }
    render(<H />);
    fireEvent.change(screen.getByLabelText('Ảnh thử'), { target: { files: [new File([new Uint8Array([0xff, 0xd8, 0xff])], 'a.jpg', { type: 'image/jpeg' })] } });
    await waitFor(() => expect(last).toEqual(['photo:a1']));
    expect(calls[0]!.url).toBe('/api/v1/photos');
    expect(calls[0]!.body).toBeInstanceOf(FormData);
    await waitFor(() => expect(calls.some((c) => c.url === '/api/v1/photos/a1')).toBe(true));
    fireEvent.click(screen.getByRole('button', { name: 'Bỏ ảnh' }));
    expect(last).toEqual([]);
  });
});

describe('Báo cuối ngày', () => {
  it('hiện số theo ngày chọn, gọi đúng đường dẫn', async () => {
    const urls: string[] = [];
    v.stubGlobal('fetch', async (url: string) => {
      urls.push(url);
      return new Response(
        JSON.stringify({
          day: '2026-12-05',
          documents: [{ docType: 'BL', name: 'Bán lẻ tại quầy', count: 2 }],
          revenue: { retail: '1090910', service: '0', vehicle: '0', vat: '109090' },
          cogs: '800000',
          cashIn: '1200000',
          cashOut: '0',
          bankIn: '0',
          bankOut: '0',
          newCustomerDebt: '0',
          partsStockValueEndOfDay: '1320000',
        }),
        { status: 200 },
      );
    });
    const { DailyReport } = await import('../screens/Money');
    render(<DailyReport />);
    await screen.findByText('1.090.910 ₫');
    expect(screen.getByText('BL · Bán lẻ tại quầy')).toBeTruthy();
    expect(urls[0]).toMatch(/^\/api\/v1\/reports\/daily\?day=\d{4}-\d{2}-\d{2}$/);
  });
});
