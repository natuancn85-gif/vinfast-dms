// Service worker tối giản: giữ khung ứng dụng để mở được khi mạng chập chờn.
// KHÔNG lưu đệm /api (dữ liệu luôn lấy mới; lệnh ghi chờ mạng nằm ở hàng đợi trong ứng dụng).
const CACHE = 'vin-web-v2';
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(['/', '/index.html', '/manifest.webmanifest', '/icon.svg'])));
  self.skipWaiting();
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))));
  self.clients.claim();
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  // Trang: mạng trước, hết mạng thì dùng bản đã lưu. Tệp tĩnh có mã băm: lưu đệm trước.
  if (e.request.mode === 'navigate') {
    // Trang bán hàng cho khách (/shop) không dùng khung nội bộ khi mất mạng.
    if (url.pathname.startsWith('/shop')) return;
    e.respondWith(fetch(e.request).catch(() => caches.match('/index.html')));
    return;
  }
  e.respondWith(
    caches.match(e.request).then(
      (hit) =>
        hit ||
        fetch(e.request).then((res) => {
          if (res.ok && url.pathname.startsWith('/assets/')) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(e.request, copy));
          }
          return res;
        }),
    ),
  );
});
