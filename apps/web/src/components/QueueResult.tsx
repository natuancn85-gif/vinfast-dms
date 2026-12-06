import { Notice } from './ui';

/** Báo kết quả lệnh ghi qua hàng đợi: đã gửi / đã lưu chờ mạng. */
export const Queued = () => <Notice tone="warn">Mất mạng: đã lưu trên máy, sẽ tự gửi khi có mạng lại. Không cần bấm lại.</Notice>;
