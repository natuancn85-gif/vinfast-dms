import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi as v } from 'vitest';
import { Opening, summaryLines } from '../screens/Opening';

afterEach(() => {
  cleanup();
  v.unstubAllGlobals();
});

describe('Chuyển từ KiotViet', () => {
  it('tóm tắt xem trước: nhãn tiếng Việt, tiền có dấu chấm, bỏ khóa lạ', () => {
    expect(summaryLines({ customers: 2, debtTotal: '250000', unknownColumns: ['X'] })).toEqual([
      ['Số khách', '2'],
      ['Tổng nợ', expect.stringMatching(/^250\.000/)],
    ]);
  });

  it('bản xem trước còn dòng lỗi thì khóa nút Ghi; bấm Bỏ gọi /discard', async () => {
    const calls: string[] = [];
    v.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      calls.push(`${init?.method ?? 'GET'} ${url}`);
      if (url.endsWith('/opening'))
        return Response.json({ parts: false, customers: false, cash: false, vehiclesMissing: 0, goLive: null, imports: [{ id: 'i1', kind: 'parts', status: 'preview', fileName: 'a.xlsx', summary: {}, errors: [], errorCount: 1, createdAt: '2026-12-06T01:00:00Z' }] });
      if (url.endsWith('/opening/i1'))
        return Response.json({ id: 'i1', kind: 'parts', status: 'preview', fileName: 'a.xlsx', summary: { lines: 1, value: '120000' }, errors: [{ rowNo: 3, message: 'tồn âm' }], createdAt: '' });
      if (url.endsWith('/discard')) return Response.json({ id: 'i1', status: 'discarded' }, { status: 201 });
      return Response.json([]);
    });
    render(<Opening />);
    fireEvent.click(await screen.findByText('a.xlsx'));
    expect(await screen.findByText('Dòng 3: tồn âm')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Ghi đầu kỳ' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Bỏ' }));
    await waitFor(() => expect(calls.some((c) => c === 'POST /api/v1/opening/i1/discard')).toBe(true));
    expect(await screen.findByText('Đã bỏ bản xem trước.')).toBeTruthy();
  });

  it('phần đã ghi: Hủy cần lý do, gửi /cancel kèm khóa chống trùng', async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    v.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      if (url.endsWith('/opening'))
        return Response.json({ parts: false, customers: false, cash: true, vehiclesMissing: 0, goLive: null, imports: [{ id: 'c1', kind: 'cash', status: 'posted', fileName: null, summary: {}, errors: [], errorCount: 0, cancelled: false, createdAt: '2026-12-06T01:00:00Z' }] });
      if (url.endsWith('/cancel')) return Response.json({ docNo: 'OB-N64703-2612-0001-H', duplicate: false }, { status: 201 });
      return Response.json([]);
    });
    render(<Opening />);
    fireEvent.click(await screen.findByRole('button', { name: 'Hủy' }));
    const go = screen.getByRole('button', { name: 'Hủy phần này' }) as HTMLButtonElement;
    expect(go.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Lý do hủy'), { target: { value: 'gõ sai số' } });
    fireEvent.click(go);
    expect(await screen.findByText(/Đã hủy phần tiền đầu kỳ/)).toBeTruthy();
    const c = calls.find((x) => x.url.endsWith('/opening/c1/cancel'))!;
    expect(JSON.parse(String(c.init?.body))).toEqual({ reason: 'gõ sai số' });
    expect((c.init?.headers as Record<string, string>)['Idempotency-Key']).toBeTruthy();
  });
});
