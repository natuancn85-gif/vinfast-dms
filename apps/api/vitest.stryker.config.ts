// W51 vòng 7 (tiêu chí 7.8): cấu hình vitest riêng cho kiểm thử đột biến — chỉ test luật thuần (không CSDL, chạy nhanh).
import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: {
    include: [
      'src/modules/cash/__tests__/cash-rules.test.ts',
      'src/modules/cash/__tests__/w51-thuoc-tinh-tien.test.ts',
      'src/modules/ledger/__tests__/plan.test.ts',
      'src/modules/ledger/__tests__/w51-dot-bien-so.test.ts',
      'src/modules/inventory/__tests__/inventory-rules.test.ts',
      'src/modules/vehicle-sales/__tests__/vehicle-sale-rules.test.ts',
      'src/modules/pos/__tests__/w51-thuoc-tinh-ban-quay.test.ts',
      'src/modules/catalog/__tests__/catalog-rules.test.ts',
    ],
  },
});
