/** W41: khung giờ được đăng nhập (giờ Việt Nam, UTC+7, không đổi giờ mùa hè). Luật thuần, dễ test. */
export interface AccessWindow {
  /** 0 = Chủ nhật, 1 = Thứ hai … 6 = Thứ bảy. */
  day: number;
  from: string;
  to: string;
}

const mins = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h! * 60 + m!;
};

/** Trống = toàn thời gian. Khung qua nửa đêm (22:00 → 06:00) tính phần sau nửa đêm cho ngày hôm sau. */
export function inAccessHours(hours: readonly AccessWindow[] | null | undefined, now: Date): boolean {
  if (!hours?.length) return true;
  const vn = new Date(now.getTime() + 7 * 3600_000);
  const day = vn.getUTCDay();
  const t = vn.getUTCHours() * 60 + vn.getUTCMinutes();
  return hours.some((w) => {
    const f = mins(w.from);
    const to = mins(w.to);
    if (f <= to) return w.day === day && t >= f && t < to;
    return (w.day === day && t >= f) || ((w.day + 1) % 7 === day && t < to);
  });
}

export const DAY_NAMES = ['Chủ nhật', 'Thứ hai', 'Thứ ba', 'Thứ tư', 'Thứ năm', 'Thứ sáu', 'Thứ bảy'];
