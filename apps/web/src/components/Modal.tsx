/**
 * W38 (anh dặn): mọi phiếu, form thêm mới mở ra một khung riêng đủ rộng (kiểu KiotViet):
 * tiêu đề, dòng ghi chú, các ô nhãn bên trái / ô nhập bên phải chia hai cột, nút Bỏ qua / Lưu ở dưới.
 * Bấm ra ngoài hoặc Esc để đóng.
 */
import { X } from 'lucide-react';
import { useEffect, type ReactNode } from 'react';

export function Modal({ title, note, onClose, footer, children, size = 'md' }: { title: string; note?: ReactNode; onClose: () => void; footer?: ReactNode; children: ReactNode; size?: 'sm' | 'md' | 'lg' }) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', esc);
    document.body.classList.add('modal-open');
    return () => {
      document.removeEventListener('keydown', esc);
      document.body.classList.remove('modal-open');
    };
  }, [onClose]);
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal card modal-${size}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button type="button" className="link-btn modal-x" aria-label="Đóng" onClick={onClose}>
            <X size={18} strokeWidth={2} aria-hidden />
          </button>
        </div>
        {note && <div className="small muted modal-note">{note}</div>}
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

/** Hai cột ô nhập. */
export function KvGrid({ children }: { children: ReactNode }) {
  return <div className="kv-grid">{children}</div>;
}
export function KvCol({ children }: { children: ReactNode }) {
  return <div className="kv-col">{children}</div>;
}
/** Một dòng: nhãn bên trái, ô bên phải. `req` = bắt buộc (dấu *). */
export function KvRow({ label, hint, req, half, className, children }: { label: string; hint?: ReactNode; req?: boolean; /** W49: điện thoại xếp 2 ô một hàng. */ half?: boolean; className?: string; children: ReactNode }) {
  return (
    <label className={`kv-row${half ? ' kv-row--half' : ''}${className ? ` ${className}` : ''}`}>
      <span className="kv-label">
        {label}
        {req && <span className="req"> *</span>}
      </span>
      <span className="kv-ctl">
        {children}
        {hint && <span className="small muted">{hint}</span>}
      </span>
    </label>
  );
}
/** Tiêu đề nhóm ô trong khung (VD: "Thông tin đăng nhập"). */
export function KvSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="kv-section">
      <h3>{title}</h3>
      {children}
    </section>
  );
}
