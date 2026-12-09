// W43: phải đứng đầu — bù crypto.randomUUID khi mở qua wifi (http, không https).
import './lib/polyfill';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import { startQueue } from './lib/offline-queue';
import { SessionProvider } from './lib/session';
import './styles.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <SessionProvider>
        <App />
      </SessionProvider>
    </ErrorBoundary>
  </StrictMode>,
);

startQueue();

// PWA: cài lên màn hình điện thoại, mở được khi mạng chập chờn. Chỉ bật ở bản dựng (không ở lúc dev).
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => void navigator.serviceWorker.register('/sw.js'));
}
