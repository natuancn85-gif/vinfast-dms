/**
 * W34: chặn đoán mật khẩu khi mở link công khai. Lưu trong bộ nhớ (một máy chạy API); khởi động lại API thì xóa.
 *
 * W43 (thử nghiệm 09/12): viết lại.
 * - Sai 5 lần một tên TỪ MỘT địa chỉ → khóa tên đó ở địa chỉ đó 15 phút.
 *   Trước đây khóa tên ở mọi nơi: ai biết tên đăng nhập của chủ cũng khóa được tài khoản chủ 15 phút.
 * - Sai 30 lần một tên từ mọi địa chỉ cộng lại → khóa tên đó (đoán từ nhiều máy), trừ địa chỉ tên đó đã đăng nhập đúng gần đây.
 * - Sai 20 lần từ một địa chỉ (nhiều tên) → khóa địa chỉ.
 * - Đếm theo tên (chỉ tên có thật, số dòng có hạn) KHÔNG bao giờ bị dọn khi đầy bộ nhớ.
 *   Trước đây gửi ~10.000 lần rác thì bộ dọn xóa cả đếm của tên thật đã sai 4 lần → đoán không giới hạn.
 */
export const LOGIN_LIMIT = { perUser: 5, perUserAll: 30, perIp: 20, windowMs: 15 * 60_000 };

const MAX_ROWS = 10_000;
const GOOD_IPS_PER_USER = 20;

interface Hit {
  n: number;
  first: number;
}

export class LoginLimiter {
  /** u:<tên> (không dọn), ui:<tên>|<địa chỉ>, ip:<địa chỉ> (dọn khi đầy). */
  private hits = new Map<string, Hit>();
  /** Địa chỉ mỗi tên đã đăng nhập đúng (gần nhất ở cuối). */
  private good = new Map<string, string[]>();

  constructor(private readonly now: () => number = Date.now) {}

  private get(key: string) {
    const h = this.hits.get(key);
    if (h && this.now() - h.first > LOGIN_LIMIT.windowMs) {
      this.hits.delete(key);
      return undefined;
    }
    return h;
  }

  private bump(key: string) {
    const h = this.get(key);
    if (h) h.n++;
    else this.hits.set(key, { n: 1, first: this.now() });
  }

  /** Số phút còn phải chờ, 0 là được thử. */
  waitMinutes(username: string, ip: string) {
    const checks: [string, number][] = [
      [`ui:${username}|${ip}`, LOGIN_LIMIT.perUser],
      [`ip:${ip}`, LOGIN_LIMIT.perIp],
    ];
    if (!this.good.get(username)?.includes(ip)) checks.push([`u:${username}`, LOGIN_LIMIT.perUserAll]);
    let wait = 0;
    for (const [k, max] of checks) {
      const h = this.get(k);
      if (h && h.n >= max) wait = Math.max(wait, Math.ceil((h.first + LOGIN_LIMIT.windowMs - this.now()) / 60_000));
    }
    return wait;
  }

  /** `known` = tên đăng nhập có thật. Tên không có thật chỉ đếm theo địa chỉ (gõ hàng nghìn tên bịa không làm đầy bộ nhớ). */
  fail(username: string, ip: string, known = true) {
    this.bump(`ip:${ip}`);
    // Kiểm tra 13/12 (vòng 1, lỗi 4): tên không có thật cũng đếm theo cặp tên–địa chỉ (dòng này bị dọn khi đầy), để sai 5 lần
    // thì tên có thật và tên bịa cùng bị báo khóa — không dò được tên nào có thật qua câu "thử lại sau N phút".
    this.bump(`ui:${username}|${ip}`);
    if (known) this.bump(`u:${username}`);
    if (this.hits.size > MAX_ROWS) this.sweep();
  }

  /** Đầy bộ nhớ: bỏ dòng hết hạn, rồi dòng theo địa chỉ ít lần sai nhất. Không đụng dòng `u:`. */
  private sweep() {
    for (const k of [...this.hits.keys()]) this.get(k);
    for (let level = 1; this.hits.size > MAX_ROWS / 2 && level < LOGIN_LIMIT.perIp; level++) {
      for (const [k, h] of this.hits) {
        if (this.hits.size <= MAX_ROWS / 2) break;
        if (k.startsWith('u:') || (k.startsWith('ui:') && h.n >= LOGIN_LIMIT.perUser)) continue; // dòng theo tên và cặp tên–địa chỉ đang khóa giữ lại
        if (h.n <= level) this.hits.delete(k);
      }
    }
  }

  /** Đăng nhập đúng: xóa đếm của tên ở địa chỉ này, nhớ địa chỉ này là quen. Đếm chung của tên giữ nguyên tới hết giờ. */
  ok(username: string, ip = '?') {
    this.hits.delete(`ui:${username}|${ip}`);
    const list = (this.good.get(username) ?? []).filter((x) => x !== ip);
    list.push(ip);
    this.good.set(username, list.slice(-GOOD_IPS_PER_USER));
  }
}
