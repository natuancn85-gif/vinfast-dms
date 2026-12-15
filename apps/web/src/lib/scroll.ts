/**
 * W49 (anh dặn, như app KiotViet): trên điện thoại khung app đứng yên, chỉ phần giữa (`.w-body`) cuộn.
 * Cuộn lên đầu: cuộn cả phần giữa lẫn trang (máy tính vẫn cuộn trang).
 */
export function scrollToTop(smooth = false) {
  const opts: ScrollToOptions = { top: 0, ...(smooth ? { behavior: 'smooth' as const } : {}) };
  try {
    document.querySelector('.w-body')?.scrollTo?.(opts);
    window.scrollTo?.(opts);
  } catch {
    /* jsdom không có scrollTo */
  }
}
