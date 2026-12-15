import { defineConfig } from 'vitest/config';
// Test tích hợp dùng chung một CSDL: chạy lần lượt.
export default defineConfig({
  test: {
    include: ['src/**/__tests__/**/*.test.ts'], fileParallelism: false, testTimeout: 20000,
    // W51 vòng 4 (tiêu chí 7.4): ngưỡng độ phủ (đo 15/12/2026: câu 90,7%, nhánh 80,1%, hàm 95,1%, dòng 95,9%). Chỉ tăng, không hạ.
    coverage: { provider: 'v8', thresholds: { statements: 90, branches: 79, functions: 94, lines: 95 } },
  } });
