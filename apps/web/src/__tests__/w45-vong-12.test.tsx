/** Kiểm tra 13/12 (vòng 12, lỗi 1): rớt mạng, sửa form, bấm lại cùng khóa → máy chủ trả chứng từ cũ thì phải báo, không coi là đã lưu. */
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi as v } from 'vitest';
import { useCommand } from '../lib/use-api';

afterEach(() => v.unstubAllGlobals());

describe('W45 vòng 12: useCommand', () => {
  it('sửa nội dung sau lỗi mạng, máy chủ trả duplicate → báo phần sửa chưa ghi', async () => {
    const keys: (string | null)[] = [];
    let n = 0;
    v.stubGlobal('fetch', async (_url: string, i?: RequestInit) => {
      keys.push((i?.headers as Record<string, string>)['Idempotency-Key'] ?? null);
      if (n++ === 0) throw new TypeError('mất mạng');
      return new Response(JSON.stringify({ duplicate: true, docNo: 'PC001' }), { status: 200 });
    });
    const { result } = renderHook(() => useCommand<{ amount: string }, { duplicate: boolean }>('/cash/vouchers', { idempotent: true }));
    await act(async () => void (await result.current.run({ amount: '5000000' })));
    expect(result.current.error?.code).toBe('NETWORK');
    let r: unknown;
    await act(async () => void (r = await result.current.run({ amount: '3000000' })));
    expect(keys[0]).toBe(keys[1]);
    expect(r).toBeNull();
    expect(result.current.error?.code).toBe('DUPLICATE_CHANGED');
  });

  it('bấm lại đúng nội dung cũ thì nhận kết quả như thường', async () => {
    let n = 0;
    v.stubGlobal('fetch', async () => {
      if (n++ === 0) throw new TypeError('mất mạng');
      return new Response(JSON.stringify({ duplicate: true, docNo: 'PC001' }), { status: 200 });
    });
    const { result } = renderHook(() => useCommand<{ amount: string }, { duplicate: boolean }>('/cash/vouchers', { idempotent: true }));
    await act(async () => void (await result.current.run({ amount: '5000000' })));
    let r: unknown;
    await act(async () => void (r = await result.current.run({ amount: '5000000' })));
    expect(r).toEqual({ duplicate: true, docNo: 'PC001' });
    expect(result.current.error).toBeNull();
  });
});
