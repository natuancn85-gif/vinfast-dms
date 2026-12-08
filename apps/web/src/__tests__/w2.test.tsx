import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi as v } from 'vitest';
import { ApprovalCard } from '../components/ApprovalCard';
import { Agent } from '../screens/Agent';

afterEach(() => {
  cleanup();
  v.unstubAllGlobals();
});
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });

describe('Hộp duyệt', () => {
  it('kiểm kê: Không duyệt gửi approve=false kèm ghi chú đúng đường dẫn', async () => {
    const f = v.fn(async (_u: string, _i?: RequestInit) => json({}));
    v.stubGlobal('fetch', f);
    const done = v.fn();
    render(<ApprovalCard item={{ kind: 'count_diff', id: 'c1', title: 'Kiểm kê lệch 2 dòng', amount: null, level: 'manager', since: '2026-12-05T01:00:00Z', ageDays: 1, action: '' }} canDecide onDone={done} />);
    fireEvent.change(screen.getByPlaceholderText(/Ghi chú/), { target: { value: 'đếm lại kệ B' } });
    fireEvent.click(screen.getByRole('button', { name: 'Không duyệt (đếm lại)' }));
    await waitFor(() => expect(done).toHaveBeenCalled());
    const [url, init] = f.mock.calls[0]!;
    expect(url).toBe('/api/v1/inventory/counts/c1/decision');
    expect(JSON.parse(String(init!.body))).toEqual({ approve: false, note: 'đếm lại kệ B' });
  });
  it('ưu đãi vượt mức chủ đại lý: hiện nhãn', () => {
    render(<ApprovalCard item={{ kind: 'vehicle_discount', id: 's1', title: 'Ưu đãi', amount: '6000000', level: 'owner', since: '2026-12-05T01:00:00Z', ageDays: 0, action: '' }} canDecide={false} onDone={() => {}} />);
    expect(screen.getByText('Chủ đại lý duyệt')).toBeTruthy();
    expect(screen.getByText('6.000.000 ₫')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Duyệt' })).toBeNull();
  });
});

describe('Trợ lý', () => {
  it('hỏi → hiện câu trả lời và lệnh chờ duyệt; gửi kèm lịch sử', async () => {
    const bodies: unknown[] = [];
    v.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (url.includes('/agent/kinds')) return json([{ kind: 'gsm.book', title: 'Ghi sổ GSM VinFast đã duyệt', permission: 'claims.manage', needsApproval: true }]);
      if (url.includes('/agent/commands')) return json([]);
      if (url.endsWith('/agent/ask')) {
        bodies.push(JSON.parse(String(init!.body)));
        return json({ answer: 'VinFast còn nợ 990.000 ₫.', commands: [{ id: 'x', kind: 'gsm.book', status: 'pending' }] });
      }
      return json({}, 404);
    });
    render(<Agent />);
    fireEvent.click(screen.getByText('VinFast còn nợ mình bao nhiêu?'));
    expect(await screen.findByText('VinFast còn nợ 990.000 ₫.')).toBeTruthy();
    expect(await screen.findByText(/Đã tạo lệnh chờ duyệt: Ghi sổ GSM/)).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText('Hỏi trợ lý…'), { target: { value: 'Còn gì nữa?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Hỏi' }));
    await waitFor(() => expect(bodies).toHaveLength(2));
    expect((bodies[1] as { history: unknown[] }).history).toEqual([
      { role: 'user', text: 'VinFast còn nợ mình bao nhiêu?' },
      { role: 'assistant', text: 'VinFast còn nợ 990.000 ₫.' },
    ]);
  });
  it('máy chủ chưa bật AI: báo câu dễ hiểu, giữ lại câu hỏi', async () => {
    v.stubGlobal('fetch', async (url: string) => (url.endsWith('/agent/ask') ? json({ code: 'AI_NOT_CONFIGURED', message: 'x' }, 503) : json([])));
    render(<Agent />);
    fireEvent.change(screen.getByPlaceholderText('Hỏi trợ lý…'), { target: { value: 'Bảng lệch?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Hỏi' }));
    expect(await screen.findByText(/chưa được bật trên máy chủ/)).toBeTruthy();
    expect((screen.getByPlaceholderText('Hỏi trợ lý…') as HTMLTextAreaElement).value).toBe('Bảng lệch?');
  });
});
