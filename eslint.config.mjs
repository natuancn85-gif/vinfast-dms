// W51 (tiêu chí 4.4): kiểm cú pháp, lỗi hay gặp tự động (chạy trong CI cùng kiểm kiểu).
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import security from 'eslint-plugin-security';
import regexp from 'eslint-plugin-regexp';

/** Tên trường tiền hay gặp (khớp toàn tên). */
const MONEY = '/^(amount|balance|total|paid|price|listPrice|unitPrice|batteryPrice|debt|due|discount|vfDiscount|financed|cost|unitCost|value|vat|net|deposit|refund|customerTotal)$/';

export default tseslint.config(
  { ignores: ['**/dist/**', '**/node_modules/**', 'packages/db/migrations/**', '**/*.cjs', 'apps/web/public/**', 'docs/**', 'scripts/**'] },
  js.configs.recommended,
  // W51 vòng 4 (tiêu chí 1.22): quét mã tĩnh tìm lỗi bảo mật (regex treo máy, eval, đường dẫn file lấy từ người dùng…).
  {
    ...security.configs.recommended,
    files: ['apps/**/src/**/*.{ts,tsx}', 'packages/*/src/**/*.ts'],
    // Test, bộ dựng CSDL test đọc file mẫu theo đường dẫn ghép: không phải dữ liệu người dùng.
    ignores: ['**/__tests__/**', '**/*.test.{ts,tsx}', 'apps/api/src/test-kit/**', 'apps/api/src/thu-tai/**'],
    plugins: { ...security.configs.recommended.plugins, regexp },
    rules: {
      ...Object.fromEntries(Object.keys(security.configs.recommended.rules).map((k) => [k, 'error'])),
      // Đọc obj[key] là cách viết thường ngày của mã này (346 chỗ, khóa đều từ danh sách cố định / zod): báo nhầm, tắt.
      'security/detect-object-injection': 'off',
      // Thay bằng kiểm chính xác: regex có thể quay lui vô hạn (ReDoS) mới báo (luật dưới).
      'security/detect-unsafe-regex': 'off',
      'regexp/no-super-linear-backtracking': 'error',
      'regexp/no-super-linear-move': 'off',
    },
  },
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
    rules: {
      // W51 vòng 7 (tiêu chí 4.13): any là lỗi ở mã chạy thật; test được dùng (khối dưới).
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none' }],
      '@typescript-eslint/no-non-null-assertion': 'off',
      'no-empty': ['error', { allowEmptyCatch: true }],
      eqeqeq: ['error', 'smart'],
      'no-console': ['error', { allow: ['error', 'warn', 'log'] }],
      // Mã dùng cách viết (a(), b()) cho nhiều lệnh ngắn: giữ nguyên.
      '@typescript-eslint/no-unused-expressions': 'off',
    },
  },
  {
    // W51 vòng 4 (tiêu chí 2.1 siết): tiền không cộng trừ nhân chia bằng Number, kể cả chỉ để hiển thị: dùng decimal.js (@vin/shared).
    files: ['apps/**/src/**/*.{ts,tsx}', 'packages/*/src/**/*.ts'],
    ignores: ['**/__tests__/**', '**/*.test.{ts,tsx}'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: `BinaryExpression[operator=/^[-+*\\/]$/] > CallExpression[callee.name=/^(Number|parseFloat|parseInt)$/][arguments.0.property.name=${MONEY}]`,
          message: 'Tiền tính bằng decimal.js (Decimal / money trong @vin/shared), không dùng Number.',
        },
      ],
    },
  },
  {
    // W51 vòng 4 (tiêu chí 4.8): module máy chủ chỉ dùng module khác qua index.ts của module đó.
    files: ['apps/api/src/modules/**/*.ts'],
    ignores: ['**/__tests__/**', '**/*.test.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { regex: '^\\.\\./\\.\\./(?!\\.\\.|common/)[^/]+/(?!index\\.js$).+', message: 'Module khác: import qua modules/<tên>/index.ts.' },
            { regex: '^\\.\\./\\.\\./\\.\\./modules/[^/]+/(?!index\\.js$).+', message: 'Module khác: import qua modules/<tên>/index.ts.' },
          ],
        },
      ],
    },
  },
  {
    // Test đọc JSON trả về của API: được dùng any. W51 vòng 7: biến thừa trong test cũng là lỗi (lint 0 cảnh báo).
    files: ['**/__tests__/**', '**/*.test.{ts,tsx}', 'apps/api/src/test-kit/**', 'apps/api/src/thu-tai/**'],
    rules: { '@typescript-eslint/no-explicit-any': 'off' },
  },
  {
    // W51 vòng 7 (tiêu chí 4.14): giới hạn độ phức tạp cho mã chạy thật. Chỗ cũ vượt ngưỡng có dòng
    // "eslint-disable-next-line ... nợ kỹ thuật" và nằm trong docs/no-ky-thuat.md; mã mới không được vượt.
    files: ['apps/**/src/**/*.{ts,tsx}', 'packages/*/src/**/*.ts'],
    ignores: ['**/__tests__/**', '**/*.test.{ts,tsx}', 'apps/api/src/test-kit/**', 'apps/api/src/thu-tai/**'],
    rules: {
      complexity: ['error', 30],
      'max-depth': ['error', 5],
      'max-params': ['error', 6],
      'max-lines': ['error', { max: 1500, skipBlankLines: true, skipComments: true }],
    },
  },
  {
    files: ['apps/web/src/**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    rules: { 'react-hooks/rules-of-hooks': 'error' },
  },
);
