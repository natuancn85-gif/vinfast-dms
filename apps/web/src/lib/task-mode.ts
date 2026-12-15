/**
 * W49 (anh dặn, như app KiotViet): trên điện thoại, màn làm việc (bán hàng, lập phiếu…) mở toàn màn hình:
 * ẩn thanh trên và thanh 5 nút dưới; góc trên có nút X quay về màn chính.
 * Bấm X khi đơn đang làm dở thì hỏi "Lưu tạm?" (màn đăng ký `setLeaveGuard`).
 */
export function isTaskPath(path: string): boolean {
  const p = path.split('?')[0] ?? path;
  return /(^|\/)new(\/|$)/.test(p) || /^\/(pos|money\/(thu|chi)|counts\/[^/]+)$/.test(p);
}

let home = '/';
/** Màn chính gần nhất (không phải màn làm việc): X quay về đây. */
export const setHomePath = (p: string) => {
  home = p;
};
export const homePath = () => home;

export interface LeaveGuard {
  /** Đang có dữ liệu chưa lưu. */
  dirty: () => boolean;
  /** Có thì hỏi "Lưu tạm"; không có thì hỏi "Bỏ phiếu đang làm?". */
  save?: () => void;
}
let guard: LeaveGuard | null = null;
export function setLeaveGuard(g: LeaveGuard) {
  guard = g;
  return () => {
    if (guard === g) guard = null;
  };
}
export const leaveGuard = () => guard;
