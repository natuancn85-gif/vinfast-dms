import { describe, expect, it } from 'vitest';
import { LoginLimiter, LOGIN_LIMIT } from '../services/login-limit.js';

describe('W34 + W43 chặn đoán mật khẩu', () => {
  it('sai 5 lần một tên từ một địa chỉ thì khóa ở địa chỉ đó 15 phút; địa chỉ khác vẫn vào được; hết giờ thì mở', () => {
    let t = 0;
    const l = new LoginLimiter(() => t);
    for (let i = 0; i < 4; i++) l.fail('a', '1.1.1.1');
    expect(l.waitMinutes('a', '1.1.1.1')).toBe(0);
    l.fail('a', '1.1.1.1');
    expect(l.waitMinutes('a', '1.1.1.1')).toBe(15);
    expect(l.waitMinutes('a', '9.9.9.9')).toBe(0);
    t = 15 * 60_000 + 1;
    expect(l.waitMinutes('a', '1.1.1.1')).toBe(0);
  });
  it('20 lần sai từ một địa chỉ (nhiều tên) thì khóa địa chỉ đó; đúng thì xóa đếm của tên ở địa chỉ đó', () => {
    const l = new LoginLimiter(() => 0);
    for (let i = 0; i < 20; i++) l.fail(`u${i}`, '2.2.2.2');
    expect(l.waitMinutes('moi', '2.2.2.2')).toBeGreaterThan(0);
    expect(l.waitMinutes('moi', '3.3.3.3')).toBe(0);
    l.fail('x', '4.4.4.4');
    l.ok('x', '4.4.4.4');
    for (let i = 0; i < 4; i++) l.fail('x', '4.4.4.4');
    expect(l.waitMinutes('x', '4.4.4.4')).toBe(0);
  });
  it('W43: người ngoài biết tên chủ, sai từ nhiều máy: khóa tên ở máy lạ, máy quen của chủ vẫn vào được', () => {
    const l = new LoginLimiter(() => 0);
    l.ok('chu', '10.0.0.1');
    for (let i = 0; i < LOGIN_LIMIT.perUserAll; i++) l.fail('chu', `6.6.${i >> 2}.1`);
    expect(l.waitMinutes('chu', '7.7.7.7')).toBeGreaterThan(0);
    expect(l.waitMinutes('chu', '10.0.0.1')).toBe(0);
  });
  it('W43: 10.000 lần rác (nhiều địa chỉ) không xóa đếm của tên thật đã sai 4 lần', () => {
    const l = new LoginLimiter(() => 0);
    for (let r = 0; r < 8; r++) {
      for (let i = 0; i < 4; i++) l.fail('chu', `5.5.${r}.${i}`);
      for (let i = 0; i < 12_000; i++) l.fail(`rac${i}`, `ip-${r}-${i}`, false);
    }
    expect(l.waitMinutes('chu', '8.8.8.8')).toBeGreaterThan(0);
  });
});
