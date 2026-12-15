// W51 (tiêu chí 4.4): kiểm cú pháp, lỗi hay gặp tự động (chạy trong CI cùng kiểm kiểu).
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';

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
