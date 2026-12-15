import { afterEach, describe, expect, it, vi as v } from 'vitest';
import { api, ApiError, apiUrl, store } from '../lib/api';
import { fmtDate, fmtDateTime, fmtMoney, fmtQty, isVin, maskPhone } from '../lib/format';
import { match } from '../lib/router';
import { cleanScan } from '../components/ScanInput';

afterEach(() => {
  v.unstubAllGlobals();
  localStorage.clear();
});

describe('api', () => {
  it('W51 vòng 5 (tiêu chí 1.20): token chỉ ở bộ nhớ trang, không ghi localStorage / sessionStorage', () => {
    store.token = 'bi-mat';
    expect(store.token).toBe('bi-mat');
    expect(JSON.stringify({ ...localStorage })).not.toContain('bi-mat');
    expect(JSON.stringify({ ...sessionStorage })).not.toContain('bi-mat');
    store.token = null;
  });

  it('gắn token, chi nhánh, Idempotency-Key; trả JSON', async () => {
    store.token = 'tk';
    store.branchId = 'b1';
    const f = v.fn(async () => new Response(JSON.stringify({ ok: 1 }), { status: 200 }));
    v.stubGlobal('fetch', f);
    const r = await api('/x', { body: { a: 1 }, idempotencyKey: 'k1' });
    expect(r).toEqual({ ok: 1 });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/v1/x');
    const h = init.headers as Record<string, string>;
    expect(h.Authorization).toBe('Bearer tk');
    expect(h['X-Branch-Id']).toBe('b1');
    expect(h['Idempotency-Key']).toBe('k1');
    expect(init.method).toBe('POST');
  });

  it('lỗi API → ApiError với câu tiếng Việt của máy chủ', async () => {
    v.stubGlobal('fetch', async () => new Response(JSON.stringify({ code: 'VEH_SOLD', message: 'Xe đã bán' }), { status: 409 }));
    await expect(api('/x')).rejects.toMatchObject({ code: 'VEH_SOLD', message: 'Xe đã bán', status: 409 });
  });

  it('mất mạng → NETWORK', async () => {
    v.stubGlobal('fetch', async () => {
      throw new TypeError('fail');
    });
    const e = await api('/x').catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ApiError);
    expect((e as ApiError).code).toBe('NETWORK');
  });

  it('chuỗi truy vấn bỏ ô trống', () => {
    expect(apiUrl('alerts', { area: 'stock', code: '', x: undefined })).toBe('/api/v1/alerts?area=stock');
  });
});

describe('hiển thị', () => {
  it('tiền, ngày giờ Việt Nam, số lượng', () => {
    expect(fmtMoney('1234567')).toBe('1.234.567 ₫');
    expect(fmtMoney('-50000')).toBe('-50.000 ₫');
    expect(fmtDate('2026-12-05T18:30:00Z')).toBe('06/12/2026');
    expect(fmtDateTime('2026-12-05T18:30:00Z')).toBe('06/12/2026 01:30');
    expect(fmtQty('2.000')).toBe('2');
    expect(fmtQty('1.50')).toBe('1,5');
    expect(maskPhone('0912345678')).toBe('0912***678');
  });
  it('số khung', () => {
    expect(isVin('rpx ab12345678901cd')).toBe(false);
    expect(isVin('RPXAB12345678901C')).toBe(true);
    expect(isVin('RPXAB12345678901O')).toBe(false);
  });
});

describe('quét', () => {
  it('chuẩn hóa mã và kiểm số khung', () => {
    expect(cleanScan(' ab 12 ', 'code')).toEqual({ value: 'AB12' });
    expect(cleanScan('rpxab12345678901c', 'vin')).toEqual({ value: 'RPXAB12345678901C' });
    expect(cleanScan('RPX1', 'vin').error).toBeTruthy();
    expect(cleanScan(' 0123|abc ', 'raw')).toEqual({ value: '0123|abc' });
  });
});

describe('router', () => {
  it('ghép tham số', () => {
    expect(match('/alerts/:id', '/alerts/abc')).toEqual({ id: 'abc' });
    expect(match('/alerts/:id', '/alerts')).toBeNull();
    expect(match('/', '/')).toEqual({});
    expect(match('/a', '/a?x=1')).toEqual({});
  });
});
