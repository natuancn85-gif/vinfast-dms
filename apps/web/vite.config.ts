/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

// Chạy thử: API ở cổng 3100 (pnpm dev:api), web ở 5173 gọi /api qua proxy.
export default defineConfig({
  plugins: [react()],
  server: { port: 5173, proxy: { '/api': 'http://localhost:3100' } },
  preview: { port: 4173, proxy: { '/api': 'http://localhost:3100' } },
  // Hai trang: index.html (phần mềm nội bộ, đăng nhập) và shop.html (web bán hàng cho khách, không đăng nhập).
  build: {
    outDir: 'dist',
    sourcemap: false,
    rollupOptions: { input: { main: fileURLToPath(new URL('./index.html', import.meta.url)), shop: fileURLToPath(new URL('./shop.html', import.meta.url)) } },
  },
  test: { environment: 'jsdom', include: ['src/**/*.test.{ts,tsx}'] },
});
