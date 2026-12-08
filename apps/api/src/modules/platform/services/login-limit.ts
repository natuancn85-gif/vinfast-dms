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

  /** `known` = tên đăng nhập có thật. Tên không có thật chỉ đếm theo địa chỉ (gõ hàng nghìn tên bịa không làm đầy bộ nhớ). */
  fail(username: string, ip: string, known = true) {
    for (const k of known ? [`u:${username}`, `ip:${ip}`] : [`ip:${ip}`]) {
      const h = this.get(k);
      if (h) h.n++;
      else this.hits.set(k, { n: 1, first: this.now() });
    }
    // W40 (Gemini vòng 6, 11): đầy bộ nhớ thì bỏ dòng hết hạn, rồi bỏ dòng ÍT lần sai nhất trước (1 lần, rồi 2 lần...);
    // tên thật đã sai nhiều lần không bị đẩy ra bởi hàng loạt lần thử rác.
    if (this.hits.size > 10_000) {
      for (const k of [...this.hits.keys()]) this.get(k);
      for (let level = 1; level < LOGIN_LIMIT.perUser && this.hits.size > 5_000; level++) {
        for (const [k, h] of this.hits) {
          if (this.hits.size <= 5_000) break;
          if (h.n <= level) this.hits.delete(k);
        }
      }
    }
  }

  ok(username: string) {
    this.hits.delete(`u:${username}`);
  }
}
