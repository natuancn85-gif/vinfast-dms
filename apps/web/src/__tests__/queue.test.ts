import { afterEach, describe, expect, it, vi as v } from 'vitest';
import { flushQueue, queued, retryQueued, sendOrQueue, setQueueUser } from '../lib/offline-queue';

afterEach(() => {
  v.unstubAllGlobals();
  localStorage.clear();
  setQueueUser(null);
});
const A = { id: 'u-a', username: 'thukhoA' };
const B = { id: 'u-b', username: 'nguoiB' };
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
const cmd = { path: '/receiving/vehicles', key: 'k1', label: 'Nhận 2 xe', branchId: 'b1', body: { a: 1 } };

describe('Hàng đợi khi mất mạng', () => {
  it('mất mạng → lưu; có mạng → gửi lại cùng khóa và chi nhánh lúc tạo', async () => {
    setQueueUser(A);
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
    setQueueUser(A);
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
  it('máy dùng chung: lệnh của A không gửi dưới tên B; A đăng nhập lại thì gửi', async () => {
    setQueueUser(A);
    v.stubGlobal('fetch', async () => {
      throw new TypeError('offline');
    });
    await sendOrQueue(cmd);
    expect(queued()[0]).toMatchObject({ owner: 'u-a', ownerName: 'thukhoA' });
    setQueueUser(B);
    const f = v.fn(async (_u: string, _i?: RequestInit) => json({ ok: 1 }));
    v.stubGlobal('fetch', f);
    expect(await flushQueue()).toEqual({ sent: 0, left: 1 });
    expect(f).not.toHaveBeenCalled();
    setQueueUser(null);
    expect(await flushQueue()).toEqual({ sent: 0, left: 1 });
    setQueueUser(A);
    await new Promise((r) => setTimeout(r, 0));
    expect(queued()).toHaveLength(0);
    expect(f).toHaveBeenCalledTimes(1);
  });
  it('W19: lệnh cũ không ghi người tạo không tự gửi dưới tên người đang đăng nhập', async () => {
    localStorage.setItem('vin.queue', JSON.stringify([{ ...cmd, method: 'POST', at: new Date().toISOString() }]));
    setQueueUser(B);
    const f = v.fn(async (_u: string, _i?: RequestInit) => json({ ok: 1 }));
    v.stubGlobal('fetch', f);
    expect(await flushQueue()).toEqual({ sent: 0, left: 1 });
    expect(f).not.toHaveBeenCalled();
    expect(queued()[0]!.error).toMatch(/không ghi người tạo/);
  });
  it('W20: hết phiên đăng nhập (401) lúc gửi lại → lệnh vẫn chờ, không bị đánh lỗi; lệnh lỗi bấm "Gửi lại" được', async () => {
    setQueueUser(A);
    v.stubGlobal('fetch', async () => {
      throw new TypeError('offline');
    });
    await sendOrQueue(cmd);
    v.stubGlobal('fetch', async () => json({ code: 'AUTH_REQUIRED', message: 'Cần đăng nhập' }, 401));
    expect(await flushQueue()).toEqual({ sent: 0, left: 1 });
    expect(queued()[0]!.error).toBeUndefined();
    v.stubGlobal('fetch', async () => json({ code: 'SHIFT_NOT_OPEN', message: 'Chưa mở ca' }, 400));
    await flushQueue();
    expect(queued()[0]!.error).toBe('Chưa mở ca');
    v.stubGlobal('fetch', async () => json({ ok: 1 }));
    expect(await retryQueued('k1')).toEqual({ sent: 1, left: 0 });
  });
});
