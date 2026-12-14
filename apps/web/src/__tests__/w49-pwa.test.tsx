/** W49 (phương án 1): cài phần mềm lên điện thoại dạng PWA — manifest, biểu tượng PNG cho iPhone, service worker, camera. */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { InstallApp, isIos } from '../components/InstallApp';
import { cameraError } from '../components/ScanInput';
import { vi as t } from '@vin/shared';

// Test chạy trong thư mục apps/web (pnpm -r test, vitest).
const web = (p: string) => resolve(process.cwd(), p);
const pub = (p: string) => web(`public${p}`);

describe('W49: tệp PWA', () => {
  const manifest = JSON.parse(readFileSync(pub('/manifest.webmanifest'), 'utf8')) as {
    display: string;
    start_url: string;
    scope: string;
    icons: { src: string; sizes: string; type: string; purpose: string }[];
    shortcuts: { url: string }[];
  };

  it('manifest đủ điều kiện cài trên Android: standalone + PNG 192, 512 + maskable, tệp có thật', () => {
    expect(manifest.display).toBe('standalone');
    expect(manifest.start_url).toBe('/');
    expect(manifest.scope).toBe('/');
    const png = manifest.icons.filter((i) => i.type === 'image/png');
    expect(png.map((i) => i.sizes)).toEqual(expect.arrayContaining(['192x192', '512x512']));
    expect(manifest.icons.some((i) => i.purpose === 'maskable')).toBe(true);
    for (const i of manifest.icons) expect(existsSync(pub(i.src)), i.src).toBe(true);
    for (const s of manifest.shortcuts) expect(s.url.startsWith('/#/')).toBe(true);
  });

  it('index.html: biểu tượng PNG cho iPhone + thẻ mở toàn màn hình', () => {
    const html = readFileSync(web('index.html'), 'utf8');
    expect(html).toContain('rel="manifest"');
    expect(html).toMatch(/rel="apple-touch-icon" href="\/apple-touch-icon\.png"/);
    expect(existsSync(pub('/apple-touch-icon.png'))).toBe(true);
    expect(html).toContain('name="apple-mobile-web-app-capable" content="yes"');
    expect(html).toContain('name="apple-mobile-web-app-title"');
  });

  it('service worker: không lưu đệm /api, các tệp lưu sẵn đều có thật', () => {
    const sw = readFileSync(pub('/sw.js'), 'utf8');
    expect(sw).toContain("startsWith('/api/')");
    const shell = JSON.parse(sw.match(/const SHELL = (\[[^\]]+\])/)![1]!.replace(/'/g, '"')) as string[];
    for (const f of shell) if (f !== '/') expect(existsSync(f === '/index.html' ? web('index.html') : pub(f)), f).toBe(true);
  });
});

describe('W49: camera nói rõ lý do', () => {
  it('http (không https) → báo cần https', () => {
    expect(cameraError(new Error('x'), false)).toBe(t.scan.cameraNeedsHttps);
  });
  it('bị từ chối quyền → chỉ chỗ bật lại', () => {
    Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: () => undefined }, configurable: true });
    expect(cameraError({ name: 'NotAllowedError' }, true)).toBe(t.scan.cameraDenied);
    expect(cameraError({ name: 'NotFoundError' }, true)).toBe(t.scan.noCamera);
  });
});

describe('W49: khung mời cài', () => {
  const ua = navigator.userAgent;
  const setUa = (v: string) => Object.defineProperty(navigator, 'userAgent', { value: v, configurable: true });
  afterEach(() => {
    setUa(ua);
    localStorage.clear();
  });

  it('nhận ra iPhone, iPad (kể cả iPad báo là Mac)', () => {
    expect(isIos('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', 5)).toBe(true);
    expect(isIos('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 5)).toBe(true);
    expect(isIos('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 0)).toBe(false);
    expect(isIos('Mozilla/5.0 (Linux; Android 14)', 5)).toBe(false);
  });

  it('iPhone: chỉ dẫn Chia sẻ → Thêm vào MH chính; bấm Để sau thì ẩn luôn', () => {
    setUa('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)');
    const { unmount } = render(<InstallApp />);
    expect(screen.getByText(t.install.ios)).toBeTruthy();
    fireEvent.click(screen.getByText(t.install.later));
    expect(screen.queryByText(t.install.ios)).toBeNull();
    unmount();
    render(<InstallApp />);
    expect(screen.queryByText(t.install.ios)).toBeNull();
  });

  it('Android: chưa có sự kiện cài thì không hiện; có thì hiện nút Cài đặt', () => {
    setUa('Mozilla/5.0 (Linux; Android 14)');
    render(<InstallApp />);
    expect(screen.queryByText(t.install.androidBtn)).toBeNull();
    const ev = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), { prompt: async () => undefined, userChoice: Promise.resolve({ outcome: 'accepted' }) });
    act(() => void window.dispatchEvent(ev));
    expect(ev.defaultPrevented).toBe(true);
    expect(screen.getByText(t.install.androidBtn)).toBeTruthy();
  });
});
