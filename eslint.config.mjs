// W51 (tiêu chí 4.4): kiểm cú pháp, lỗi hay gặp tự động (chạy trong CI cùng kiểm kiểu).
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';

/** Tên trường tiền hay gặp (khớp toàn tên). */
const MONEY = '/^(amount|balance|total|paid|price|listPrice|unitPrice|batteryPrice|debt|due|discount|vfDiscount|financed|cost|unitCost|value|vat|net|deposit|refund|customerTotal)$/';

export default tseslint.config(
  { ignores: ['**/dist/**', '**/node_modules/**', 'packages/db/migrations/**', '**/*.cjs', 'apps/web/public/**', 'docs/**', 'scripts/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
    rules: {
      // Dữ liệu ngoài (JSON, test) có lúc phải dùng any; vẫn cảnh báo để giảm dần.
      '@typescript-eslint/no-explicit-any': 'off',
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
    // Test chép khung dựng sẵn: biến thừa chỉ cảnh báo.
    files: ['**/__tests__/**', '**/*.test.{ts,tsx}'],
    rules: { '@typescript-eslint/no-unused-vars': 'warn' },
  },
  {
    files: ['apps/web/src/**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    rules: { 'react-hooks/rules-of-hooks': 'error' },
  },
);
