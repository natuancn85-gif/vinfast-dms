/** Giờ Việt Nam (UTC+7, không có giờ mùa hè). Ngày hiển thị dd/mm/yyyy, kỳ mm/yyyy. */
export const VN_OFFSET_MIN = 7 * 60;

export function vnToUtc(y: number, mo: number, d: number, h = 0, mi = 0, s = 0): Date {
  return new Date(Date.UTC(y, mo - 1, d, h, mi, s) - VN_OFFSET_MIN * 60_000);
}

/** Ngày theo lịch Việt Nam, YYYY-MM-DD, để so "cùng ngày". */
export function vnDay(d: Date): string {
  return new Date(d.getTime() + VN_OFFSET_MIN * 60_000).toISOString().slice(0, 10);
}

/** dd/mm/yyyy theo giờ Việt Nam. */
export function formatDate(d: Date): string {
  const [y, m, day] = vnDay(d).split('-');
  return `${day}/${m}/${y}`;
}
