import { describe, expect, it } from 'vitest';
import { LoginLimiter } from '../services/login-limit.js';

describe('W34 chặn đoán mật khẩu', () => {
  it('sai 5 lần một tên thì khóa 15 phút, hết giờ thì mở', () => {
    let t = 0;
    const l = new LoginLimiter(() => t);
    for (let i = 0; i < 4; i++) l.fail('a', '1.1.1.1');
    expect(l.waitMinutes('a', '1.1.1.1')).toBe(0);
    l.fail('a', '1.1.1.1');
    expect(l.waitMinutes('a', '9.9.9.9')).toBe(15);
    expect(l.waitMinutes('b', '9.9.9.9')).toBe(0);
    t = 15 * 60_000 + 1;
    expect(l.waitMinutes('a', '1.1.1.1')).toBe(0);
  });
  it('20 lần sai từ một địa chỉ (nhiều tên) thì khóa địa chỉ đó; đúng thì xóa đếm của tên', () => {
    const l = new LoginLimiter(() => 0);
    for (let i = 0; i < 20; i++) l.fail(`u${i}`, '2.2.2.2');
    expect(l.waitMinutes('moi', '2.2.2.2')).toBeGreaterThan(0);
    expect(l.waitMinutes('moi', '3.3.3.3')).toBe(0);
    l.fail('x', '4.4.4.4');
    l.ok('x');
    for (let i = 0; i < 4; i++) l.fail('x', '4.4.4.4');
    expect(l.waitMinutes('x', '5.5.5.5')).toBe(0);
  });
});
