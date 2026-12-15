/**
 * W44 (anh dặn "phương án 1"): cài phần mềm lên điện thoại nhân viên như ứng dụng (PWA), không qua CH Play / App Store.
 * Android (Chrome): bắt sự kiện beforeinstallprompt, hiện nút "Cài đặt".
 * iPhone: Safari không có nút cài, chỉ hiện chỉ dẫn "Chia sẻ → Thêm vào MH chính".
 * Đã mở từ màn hình chính (standalone) hoặc đã bấm "Để sau" thì không hiện.
 */
import { vi } from '@vin/shared';
import { useEffect, useState } from 'react';

type PromptEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };

const HIDE_KEY = 'vin.install.hidden';
let deferred: PromptEvent | null = null;
const subs = new Set<() => void>();

// Bắt sớm (lúc nạp trang), vì Chrome có thể bắn sự kiện trước khi khung này hiện ra.
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferred = e as PromptEvent;
    subs.forEach((f) => f());
  });
  window.addEventListener('appinstalled', () => {
    deferred = null;
    subs.forEach((f) => f());
  });
}

export function isStandalone(): boolean {
  return window.matchMedia?.('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
}

export function isIos(ua: string = navigator.userAgent, touch: number = navigator.maxTouchPoints ?? 0): boolean {
  // iPad đời mới báo mình là "Macintosh": nhận ra nhờ màn hình cảm ứng.
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && touch > 1);
}

export function InstallApp() {
  const [, tick] = useState(0);
  const [hidden, setHidden] = useState(() => localStorage.getItem(HIDE_KEY) === '1');
  useEffect(() => {
    const f = () => tick((n) => n + 1);
    subs.add(f);
    return () => void subs.delete(f);
  }, []);
  if (hidden || isStandalone()) return null;
  const ios = isIos();
  if (!deferred && !ios) return null;
  const hide = () => {
    localStorage.setItem(HIDE_KEY, '1');
    setHidden(true);
  };
  return (
    <div className="install-app" role="region" aria-label={vi.install.title}>
      <strong>{vi.install.title}</strong>
      <span className="small">{ios ? vi.install.ios : vi.install.android}</span>
      <span className="install-actions">
        {deferred && (
          <button
            type="button"
            className="btn btn-primary"
            onClick={async () => {
              const ev = deferred;
              if (!ev) return;
              await ev.prompt();
              await ev.userChoice;
              deferred = null;
              tick((n) => n + 1);
            }}
          >
            {vi.install.androidBtn}
          </button>
        )}
        <button type="button" className="btn btn-ghost" onClick={hide}>
          {vi.install.later}
        </button>
      </span>
    </div>
  );
}
