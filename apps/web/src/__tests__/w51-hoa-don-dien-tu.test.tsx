/** W51 (tiêu chí 2.11, 1.15): màn Hóa đơn điện tử (chọn đơn → tải file; nhập file số hóa đơn); cảnh báo trang http. */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi as v } from 'vitest';
import { Einvoice } from '../screens/Einvoice';
import { plainHttp } from '../screens/Login';
import { SessionProvider } from '../lib/session';

afterEach(() => {
  cleanup();
  v.unstubAllGlobals();
});
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
const PENDING = [
  { kind: 'goods', id: 'g1', no: 'BL000123', at: '2026-12-14T03:00:00Z', customer: 'Khách Giả', taxCode: null, total: '1119998', requested: true },
  { kind: 'workshop', id: 'r1', no: 'RO-GIA-51', at: '2026-12-14T04:00:00Z', customer: 'Cty Giả', taxCode: '0100000000', total: '330000', requested: true },
];

describe('W51: hóa đơn điện tử', () => {
  it('chọn đơn rồi tải file gửi đúng danh sách; nhập file báo số đơn đã ghi', async () => {
    const sent: { url: string; body: unknown }[] = [];
    v.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => undefined }));
    v.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      sent.push({ url, body: init?.body });
      if (url.startsWith('/api/v1/reports/einvoice/pending')) return json(PENDING);
      if (url.startsWith('/api/v1/reports/einvoice/export')) return new Response(new Blob(['x']), { status: 201 });
      if (url.startsWith('/api/v1/reports/einvoice/import')) return json({ linked: 1, rows: [{ ref: 'BL000123', invoiceNo: '0000123', status: 'linked' }, { ref: 'X', invoiceNo: '9', status: 'not_found', message: 'Không có đơn' }] }, 201);
      return json({}, 404);
    });
    render(
      <SessionProvider>
        <Einvoice />
      </SessionProvider>,
    );
    expect(await screen.findByText('RO-GIA-51')).toBeTruthy();
    expect(screen.getByText('Cty Giả (MST 0100000000)')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Chọn RO-GIA-51'));
    fireEvent.click(screen.getByRole('button', { name: /Tải file \(1 đơn\)/ }));
    await waitFor(() => expect(sent.some((s) => s.url.startsWith('/api/v1/reports/einvoice/export'))).toBe(true));
    const ex = sent.find((s) => s.url.startsWith('/api/v1/reports/einvoice/export'))!;
    expect(JSON.parse(String(ex.body))).toEqual({ items: [{ kind: 'workshop', id: 'r1' }] });
    fireEvent.change(screen.getByLabelText('File hóa đơn đã phát hành'), { target: { files: [new File(['x'], 'kq.xlsx')] } });
    expect(await screen.findByText('Đã ghi số hóa đơn cho 1 đơn.')).toBeTruthy();
    expect(screen.getByText('Không thấy đơn')).toBeTruthy();
  });

  it('cảnh báo khi mở bằng http thường (trừ máy mình)', () => {
    expect(plainHttp({ protocol: 'http:', hostname: '192.168.1.10' })).toBe(true);
    expect(plainHttp({ protocol: 'https:', hostname: '192.168.1.10' })).toBe(false);
    expect(plainHttp({ protocol: 'http:', hostname: 'localhost' })).toBe(false);
  });
});
