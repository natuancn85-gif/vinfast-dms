/// <reference types="vitest/config" />
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { defineConfig } from "vite";

/** W51 vòng 7 (1.31): CSP chặt đọc thẳng từ deploy/Caddyfile, để kịch bản trình duyệt (vite preview) chạy đúng chính sách máy thật. */
function cspFromCaddy() {
  try {
    return (
      /Content-Security-Policy "([^"]+)"/.exec(
        readFileSync(
          fileURLToPath(new URL("../../deploy/Caddyfile", import.meta.url)),
          "utf8",
        ),
      )?.[1] ?? ""
    );
  } catch {
    return ""; // dựng ảnh Docker web không chép thư mục deploy: preview không dùng ở đó
  }
}
export const CSP = cspFromCaddy();

// Chạy thử: API ở cổng 3100 (pnpm dev:api), web ở 5173 gọi /api qua proxy.
export default defineConfig({
  plugins: [react()],
  server: { port: 5173, proxy: { "/api": "http://localhost:3100" } },
  // W34: "serve:web" chạy bản đã build (không phải bản dev) cho máy khác cùng wifi và link công khai qua Cloudflare Tunnel.
  preview: {
    port: 4173,
    host: true,
    allowedHosts: [".trycloudflare.com"],
    headers: CSP ? { "Content-Security-Policy": CSP } : {},
    proxy: { "/api": { target: "http://localhost:3100", xfwd: true } },
  },
  // Hai trang: index.html (phần mềm nội bộ, đăng nhập) và shop.html (web bán hàng cho khách, không đăng nhập).
  build: {
    outDir: "dist",
    sourcemap: false,
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL("./index.html", import.meta.url)),
        shop: fileURLToPath(new URL("./shop.html", import.meta.url)),
      },
    },
  },
  test: {
    environment: "jsdom",
    include: ["src/**/*.test.{ts,tsx}"],
    setupFiles: ["src/__tests__/setup-token.ts"],
    // W51 vòng 4: ngưỡng độ phủ giữ không tụt. Vòng 7 (7.10): tính trên MỌI file trong src (kể cả file chưa test nào mở),
    // màn nào cũng được mở với dữ liệu mẫu (w51-man-hinh.test.tsx). Đo 15/12/2026: dòng 43,6%, câu 41,3%.
    coverage: {
      provider: "v8",
      include: ["src/**/*.{ts,tsx}"],
      exclude: ["src/**/__tests__/**", "src/**/*.d.ts"],
      thresholds: { statements: 40, branches: 32, functions: 26, lines: 42 },
    },
  },
});
