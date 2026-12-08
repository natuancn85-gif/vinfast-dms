/**
 * W34: chặn đoán mật khẩu khi mở link công khai.
 * Sai 5 lần cho một tên đăng nhập, hoặc 20 lần từ một địa chỉ, trong 15 phút: khóa 15 phút.
 * Lưu trong bộ nhớ (một máy chạy API); khởi động lại API thì xóa.
 */
export const LOGIN_LIMIT = { perUser: 5, perIp: 20, windowMs: 15 * 60_000 };

interface Hit {
  n: number;
  first: number;
}

export class LoginLimiter {
  private hits = new Map<string, Hit>();

  constructor(private readonly now: () => number = Date.now) {}

  private get(key: string) {
    const h = this.hits.get(key);
    if (h && this.now() - h.first > LOGIN_LIMIT.windowMs) {
      this.hits.delete(key);
      return undefined;
    }
    return h;
  }

  /** Số phút còn phải chờ, 0 là được thử. */
  waitMinutes(username: string, ip: string) {
    const checks: [string, number][] = [
      [`u:${username}`, LOGIN_LIMIT.perUser],
      [`ip:${ip}`, LOGIN_LIMIT.perIp],
    ];
    let wait = 0;
    for (const [k, max] of checks) {
      const h = this.get(k);
      if (h && h.n >= max) wait = Math.max(wait, Math.ceil((h.first + LOGIN_LIMIT.windowMs - this.now()) / 60_000));
    }
    return wait;
  }

  fail(username: string, ip: string) {
    for (const k of [`u:${username}`, `ip:${ip}`]) {
      const h = this.get(k);
      if (h) h.n++;
      else this.hits.set(k, { n: 1, first: this.now() });
    }
    if (this.hits.size > 10_000) this.hits.clear();
  }

  ok(username: string) {
    this.hits.delete(`u:${username}`);
  }
}
