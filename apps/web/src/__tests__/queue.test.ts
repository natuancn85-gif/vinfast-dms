import { afterEach, describe, expect, it, vi as v } from 'vitest';
import { flushQueue, queued, sendOrQueue } from '../lib/offline-queue';

afterEach(() => {
  v.unstubAllGlobals();
  localStorage.clear();
});
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
const cmd = { path: '/receiving/vehicles', key: 'k1', label: 'Nhận 2 xe', branchId: 'b1', body: { a: 1 } };

describe('Hàng đợi khi mất mạng', () => {
  it('mất mạng → lưu; có mạng → gửi lại cùng khóa và chi nhánh lúc tạo', async () => {
    v.stubGlobal('fetch', async () => {
      throw new TypeError('offline');
    });
    expect(await sendOrQueue(cmd)).toEqual({ queued: true });
    expect(await sendOrQueue(cmd)).toEqual({ queued: true });
    expect(queued()).toHaveLength(1);
    localStorage.setItem('vin.branch', 'b2');
    const f = v.fn(async (_u: string, _i?: RequestInit) => json({ ok: 1 }));
    v.stubGlobal('fetch', f);
    expect(await flushQueue()).toEqual({ sent: 1, left: 0 });
    const h = f.mock.calls[0]![1]!.headers as Record<string, string>;
    expect([h['Idempotency-Key'], h['X-Branch-Id']]).toEqual(['k1', 'b1']);
  });
  it('lỗi nghiệp vụ lúc gửi ngay → báo lỗi, không lưu; lúc gửi lại → giữ lại kèm lỗi', async () => {
    v.stubGlobal('fetch', async () => json({ code: 'VEH_SOLD', message: 'Xe đã bán' }, 409));
    await expect(sendOrQueue(cmd)).rejects.toMatchObject({ code: 'VEH_SOLD' });
    expect(queued()).toHaveLength(0);
    v.stubGlobal('fetch', async () => {
      throw new TypeError('offline');
    });
    await sendOrQueue(cmd);
    await sendOrQueue({ ...cmd, key: 'k2' });
    v.stubGlobal('fetch', async (_u: string, i?: RequestInit) => ((i!.headers as Record<string, string>)['Idempotency-Key'] === 'k1' ? json({ code: 'X', message: 'Không nhận' }, 400) : json({})));
    expect(await flushQueue()).toEqual({ sent: 1, left: 1 });
    expect(queued()[0]).toMatchObject({ key: 'k1', error: 'Không nhận' });
  });
});
