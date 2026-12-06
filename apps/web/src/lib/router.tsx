/** Bộ định tuyến theo dấu # (chạy được khi đặt web ở bất kỳ đâu, không cần cấu hình máy chủ). */
import { useEffect, useState, type AnchorHTMLAttributes, type ReactNode } from 'react';

export function currentPath(): string {
  const h = window.location.hash.replace(/^#/, '');
  return h.startsWith('/') ? h : '/';
}

export function navigate(path: string) {
  if (currentPath() !== path) window.location.hash = path;
}

export function usePath(): string {
  const [p, setP] = useState(currentPath);
  useEffect(() => {
    const on = () => setP(currentPath());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return p;
}

/** Ghép mẫu "/alerts/:id" với đường dẫn; trả tham số hoặc null. */
export function match(pattern: string, path: string): Record<string, string> | null {
  const [pathOnly] = path.split('?');
  const a = pattern.split('/').filter(Boolean);
  const b = (pathOnly ?? '').split('/').filter(Boolean);
  if (a.length !== b.length) return null;
  const out: Record<string, string> = {};
  for (let i = 0; i < a.length; i++) {
    const pa = a[i]!;
    const pb = b[i]!;
    if (pa.startsWith(':')) out[pa.slice(1)] = decodeURIComponent(pb);
    else if (pa !== pb) return null;
  }
  return out;
}

export function Link({ to, children, ...rest }: { to: string; children: ReactNode } & AnchorHTMLAttributes<HTMLAnchorElement>) {
  return (
    <a href={`#${to}`} {...rest}>
      {children}
    </a>
  );
}
