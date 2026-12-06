/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Chạy thử: API ở cổng 3100 (pnpm dev:api), web ở 5173 gọi /api qua proxy.
export default defineConfig({
  plugins: [react()],
  server: { port: 5173, proxy: { '/api': 'http://localhost:3100' } },
  preview: { port: 4173, proxy: { '/api': 'http://localhost:3100' } },
  build: { outDir: 'dist', sourcemap: false },
  test: { environment: 'jsdom', include: ['src/**/*.test.{ts,tsx}'] },
});
