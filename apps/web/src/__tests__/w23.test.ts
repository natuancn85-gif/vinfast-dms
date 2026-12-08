/** W23: sao kê có dấu gạch; hàng đợi mất mạng không để bản cũ đè bản mới cùng khóa. */
import { afterEach, describe, expect, it, vi as v } from 'vitest';
import { flushQueue, queued, sendOrQueue, setQueueUser } from '../lib/offline-queue';
import { stmtMoney } from '../screens/Cash';

afterEach(() => {
  v.unstubAllGlobals();
  localStorage.clear();
  setQueueUser(null);
});
const A = { id: 'u-a', username: 'thukhoA' };
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
const offline = async () => {
  throw new TypeError('offline');
};

describe('W23: sao kê', () => {
  it('ô không phát sinh ghi "-" / "—" là 0, không làm hỏng cả dòng', () => {
    expect(['-', '—', '–', '', '1.500.000'].map(stmtMoney)).toEqual(['0', '0', '0', '0', '1500000']);
  });
});

describe('W23: hàng đợi cùng khóa (số đếm kiểm kê)', () => {
  it('gửi thẳng được bản mới → bỏ bản cũ còn trong hàng đợi (không gửi lại đè)', async () => {
    setQueueUser(A);
    v.stubGlobal('fetch', offline);
    await sendOrQueue({ method: 'PUT', path: '/inventory/counts/c1/entries', key: 'count-c1', label: 'Lưu số đếm', branchId: 'b1', body: { n: 10 } });
    expect(queued()).toHaveLength(1);
    const f = v.fn(async () => json({ ok: 1 }));
    v.stubGlobal('fetch', f);
    await sendOrQueue({ method: 'PUT', path: '/inventory/counts/c1/entries', key: 'count-c1', label: 'Lưu số đếm', branchId: 'b1', body: { n: 11 } });
    expect(queued()).toHaveLength(0);
    expect(await flushQueue()).toEqual({ sent: 0, left: 0 });
    expect(f).toHaveBeenCalledTimes(1);
  });
  it('đang gửi bản cũ thì có bản mới cùng khóa vào hàng đợi → giữ bản mới để gửi tiếp', async () => {
    setQueueUser(A);
    v.stubGlobal('fetch', offline);
    const cmd = { method: 'PUT' as const, path: '/inventory/counts/c2/entries', key: 'count-c2', label: 'Lưu số đếm', branchId: 'b1' };
    await sendOrQueue({ ...cmd, body: { n: 10 } });
    const bodies: unknown[] = [];
    v.stubGlobal('fetch', async (_u: string, i?: RequestInit) => {
      bodies.push(JSON.parse(String(i?.body)));
      if (bodies.length === 1) {
        // Trong lúc bản 10 mã đang gửi: quét thêm, mạng chập → bản 11 mã vào hàng đợi.
        localStorage.setItem('vin.queue', JSON.stringify([{ ...cmd, body: { n: 11 }, at: new Date(Date.now() + 1000).toISOString(), owner: A.id, ownerName: A.username }]));
      }
      return json({ ok: 1 });
    });
    await flushQueue();
    expect(queued().map((c) => c.body)).toEqual([{ n: 11 }]);
    expect(await flushQueue()).toEqual({ sent: 1, left: 0 });
    expect(bodies).toEqual([{ n: 10 }, { n: 11 }]);
  });
});
