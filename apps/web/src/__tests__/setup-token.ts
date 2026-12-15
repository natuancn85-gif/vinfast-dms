/** W51 vòng 5: token nay nằm trong bộ nhớ trang (không localStorage): xóa giữa các test như localStorage.clear(). */
import { afterEach } from 'vitest';
import { store } from '../lib/api';

afterEach(() => {
  store.token = null;
});
