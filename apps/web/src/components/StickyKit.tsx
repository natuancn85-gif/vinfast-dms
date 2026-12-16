/**
 * W52 (anh dặn 16/12/2026): phiếu nhiều dòng (nhập hàng, chuyển, xuất, đặt, kiểm, lệnh xưởng…) và danh sách:
 * kéo xuống thì ô thêm hàng, tiêu đề cột vẫn đứng yên ở trên, không bị kéo mất.
 * - `useStickyTop`: đo chiều cao thanh trên (logo + menu xanh), ghi vào biến CSS `--top-h`.
 * - `DocBar`: khung ô tìm / quét / thêm hàng dính dưới thanh trên; tự ghi chiều cao của mình vào `--doc-bar-h` của khung cha
 *   để bảng dòng hàng (`.doc-lines`) vừa màn hình, tiêu đề cột dính trên cùng bảng.
 */
import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';

const observe = (el: Element, on: () => void) => {
  if (typeof ResizeObserver === 'undefined') return () => undefined;
  const ro = new ResizeObserver(on);
  ro.observe(el);
  return () => ro.disconnect();
};

/** Gọi ở khung ứng dụng (đã có thanh trên): đo thanh trên mỗi khi nó đổi cỡ (mở menu, xoay máy…). */
export function useStickyTop(ready: boolean) {
  useEffect(() => {
    const head = document.querySelector('.w-head');
    if (!ready || !head) return;
    const set = () => document.documentElement.style.setProperty('--top-h', `${Math.round(head.getBoundingClientRect().height)}px`);
    set();
    return observe(head, set);
  }, [ready]);
}

/** Khung ô thêm hàng của phiếu: dính trên cùng khi kéo xuống. */
export function DocBar({ children, className }: { children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    const card = el?.parentElement;
    if (!el || !card) return;
    // Điện thoại: khung trang tự cuộn, tiêu đề trang dính trên cùng: ô thêm hàng dính ngay dưới tiêu đề.
    const pageHead = el.closest('.page')?.querySelector('.page-head');
    const set = () => {
      card.style.setProperty('--doc-bar-h', `${Math.round(el.getBoundingClientRect().height)}px`);
      if (pageHead) document.documentElement.style.setProperty('--page-head-h', `${Math.round(pageHead.getBoundingClientRect().height)}px`);
    };
    set();
    const offs = [observe(el, set), pageHead ? observe(pageHead, set) : () => undefined];
    return () => offs.forEach((off) => off());
  }, []);
  return (
    <div ref={ref} className={`doc-bar${className ? ` ${className}` : ''}`}>
      {children}
    </div>
  );
}
