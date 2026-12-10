import { afterEach, describe, expect, it } from 'vitest';
import { clientIp } from '../request-context.js';

// W44 (kiểm Gemini 10/12): máy gọi không tự khai địa chỉ giả qua header để né giới hạn đăng nhập sai.
const req = (ip: string | undefined, headers: Record<string, string> = {}) => ({ ip, headers });

describe('W44 clientIp', () => {
  afterEach(() => {
    delete process.env.TRUSTED_PROXIES;
  });

  it('máy trong mạng gọi thẳng API: bỏ qua header tự khai', () => {
    expect(clientIp(req('192.168.1.20', { 'cf-connecting-ip': '1.1.1.1', 'x-forwarded-for': '8.8.8.8' }))).toBe('192.168.1.20');
    expect(clientIp(req('::ffff:192.168.1.20', { 'x-forwarded-for': '8.8.8.8' }))).toBe('192.168.1.20');
  });

  it('qua máy chuyển tiếp của mình: lấy ô CUỐI của x-forwarded-for (ô đầu máy gọi tự ghi được)', () => {
    expect(clientIp(req('127.0.0.1', { 'x-forwarded-for': '6.6.6.6, 192.168.1.20' }))).toBe('192.168.1.20');
    expect(clientIp(req('::1', { 'x-forwarded-for': '203.0.113.7' }))).toBe('203.0.113.7');
  });

  it('máy trong mạng qua web (vite / Caddy) khai cf-connecting-ip giả: không tin', () => {
    expect(clientIp(req('127.0.0.1', { 'x-forwarded-for': '192.168.1.20', 'cf-connecting-ip': '1.1.1.1' }))).toBe('192.168.1.20');
  });

  it('Cloudflare Tunnel (cloudflared trên máy chủ): tin cf-connecting-ip', () => {
    expect(clientIp(req('127.0.0.1', { 'cf-connecting-ip': '203.0.113.50' }))).toBe('203.0.113.50');
    expect(clientIp(req('127.0.0.1', { 'x-forwarded-for': '127.0.0.1', 'cf-connecting-ip': '203.0.113.50' }))).toBe('203.0.113.50');
  });

  it('Caddy trong Docker: chỉ tin khi nằm trong TRUSTED_PROXIES', () => {
    const viaCaddy = req('172.18.0.5', { 'x-forwarded-for': '192.168.1.20' });
    expect(clientIp(viaCaddy)).toBe('172.18.0.5');
    process.env.TRUSTED_PROXIES = '172.16.0.0/12';
    expect(clientIp(viaCaddy)).toBe('192.168.1.20');
    expect(clientIp(req('172.18.0.5', { 'x-forwarded-for': '172.18.0.1', 'cf-connecting-ip': '203.0.113.50' }))).toBe('203.0.113.50');
  });

  it('vòng 1: hai chặng chuyển tiếp của mình nối nhau → bỏ qua cả hai, lấy máy gọi', () => {
    process.env.TRUSTED_PROXIES = '172.16.0.0/12, 10.0.0.0/8';
    expect(clientIp(req('172.18.0.5', { 'x-forwarded-for': '6.6.6.6, 192.168.1.20, 10.0.0.2' }))).toBe('192.168.1.20');
  });

  it('header rác không phải địa chỉ IP thì bỏ', () => {
    expect(clientIp(req('127.0.0.1', { 'x-forwarded-for': 'abc', 'cf-connecting-ip': 'xyz' }))).toBe('127.0.0.1');
    expect(clientIp(req(undefined))).toBe('?');
  });
});
