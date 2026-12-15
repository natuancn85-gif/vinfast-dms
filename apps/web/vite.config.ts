/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

// Chạy thử: API ở cổng 3100 (pnpm dev:api), web ở 5173 gọi /api qua proxy.
export default defineConfig({
  plugins: [react()],
  server: { port: 5173, proxy: { '/api': 'http://localhost:3100' } },
  // W34: "serve:web" chạy bản đã build (không phải bản dev) cho máy khác cùng wifi và link công khai qua Cloudflare Tunnel.
  preview: { port: 4173, host: true, allowedHosts: ['.trycloudflare.com'], proxy: { '/api': { target: 'http://localhost:3100', xfwd: true } } },
  // Hai trang: index.html (phần mềm nội bộ, đăng nhập) và shop.html (web bán hàng cho khách, không đăng nhập).
  build: {
    outDir: 'dist',
    sourcemap: false,
    rollupOptions: { input: { main: fileURLToPath(new URL('./index.html', import.meta.url)), shop: fileURLToPath(new URL('./shop.html', import.meta.url)) } },
  },
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}'],
    setupFiles: ['src/__tests__/setup-token.ts'],
    // W51 vòng 4: ngưỡng độ phủ giữ không tụt (đo 15/12/2026: câu 24,9%; giao diện kiểm thêm bằng kịch bản trình duyệt e2e/*.cjs).
    coverage: { provider: 'v8', thresholds: { statements: 24, branches: 18, functions: 17, lines: 25 } },
  },
});
