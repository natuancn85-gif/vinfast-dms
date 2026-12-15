// W51 vòng 7 (tiêu chí 7.8): kiểm thử đột biến luật lõi tiền / thuế / sổ / tồn / bán xe. Stryker sửa lén từng chỗ trong mã
// (đổi dấu, đổi so sánh, bỏ dòng…); test phải bắt được (đỏ). Điểm < 70% thì CI đỏ: viết thêm test cho chỗ "sống sót".
//   pnpm --filter @vin/api dot-bien        (báo cáo: reports/mutation/mutation.html)
/** @type {import('@stryker-mutator/api/core').PartialStrykerOptions} */
export default {
  testRunner: 'vitest',
  plugins: ['@stryker-mutator/vitest-runner'],
  // Bộ TypeScript của repo (bản mới) không còn hàm Stryker dùng để chép tsconfig: không cần (vitest tự dịch).
  tsconfigFile: 'tsconfig.stryker-khong-dung.json',
  vitest: { configFile: 'vitest.stryker.config.ts' },
  mutate: [
    'src/modules/cash/services/cash-rules.ts',
    'src/modules/ledger/services/plan.ts',
    'src/modules/inventory/services/inventory-rules.ts',
    // Vòng 8: chia tiền nhiều cách trả + dòng sổ tiền bán quầy; luật giá và quy đổi đơn vị.
    'src/modules/pos/services/pos-rules.ts',
    'src/modules/catalog/services/catalog-rules.ts',
    // Chỉ phần tính giá xe + so mẫu xe (dòng 1–56); phần ghép đơn DMS / cảnh báo phía sau là luật đối chiếu, không phải luật tiền.
    'src/modules/vehicle-sales/services/vehicle-sale-rules.ts:1-56',
  ],
  // Chạy ngay trong repo (tsconfig kế thừa tsconfig.base.json ở gốc, thư mục tạm không có); Stryker tự trả mã về như cũ khi xong.
  inPlace: true,
  coverageAnalysis: 'perTest',
  reporters: ['clear-text', 'progress', 'html', 'json'],
  thresholds: { high: 85, low: 70, break: 70 },
  concurrency: 4,
  tempDirName: '.stryker-tmp',
};
