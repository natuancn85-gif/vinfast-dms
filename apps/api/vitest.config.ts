import { defineConfig } from 'vitest/config';
// Test tích hợp dùng chung một CSDL: chạy lần lượt.
export default defineConfig({ test: { include: ['src/**/__tests__/**/*.test.ts'], fileParallelism: false, testTimeout: 20000 } });
