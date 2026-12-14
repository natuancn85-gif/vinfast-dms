/**
 * W49 (anh dặn, xem KiotViet trên điện thoại): bán hàng 2 bước tách biệt.
 * Bước 1 chọn hàng: thanh dưới "Tổng tiền hàng (n)" + Lưu tạm / Thanh toán.
 * Bước 2 thanh toán: màn riêng (nút quay lại, xem hàng trong đơn, tiền, cách trả).
 * Chỉ tách trên điện thoại (≤760px, CSS `.sale-grid.step-*`); máy tính vẫn hai cột như cũ.
 */
import { useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { fmtMoney } from '../lib/format';
import { scrollToTop } from '../lib/scroll';
import { Button } from './ui';

export type CheckoutStep = 'pick' | 'pay';

export function useCheckoutStep() {
  const [step, set] = useState<CheckoutStep>('pick');
  const go = (s: CheckoutStep) => {
    set(s);
    scrollToTop();
  };
  return [step, go] as const;
}

/** Thanh dưới của bước 1 (chọn hàng). */
export function PickBar({ step, count, total, label = 'Tổng tiền hàng', onSave, saveDisabled, saveLabel = 'Lưu tạm', onPay, payDisabled }: { step: CheckoutStep; count: number; total: bigint; label?: string; onSave: () => void; saveDisabled?: boolean; saveLabel?: string; onPay: () => void; payDisabled?: boolean }) {
  if (step !== 'pick') return null;
  return (
    <div className="pick-bar" role="region" aria-label="Tổng tiền và thanh toán">
      <div className="pick-bar__sum">
        <span>
          {label} <span className="pick-bar__count">{count}</span>
        </span>
        <strong>{fmtMoney(total.toString())}</strong>
      </div>
      <div className="pick-bar__btns">
        <Button kind="secondary" disabled={saveDisabled} onClick={onSave}>
          {saveLabel}
        </Button>
        <Button disabled={payDisabled} onClick={onPay}>
          Thanh toán
        </Button>
      </div>
    </div>
  );
}

/** Đầu màn bước 2 (chỉ hiện trên điện thoại): quay lại chọn hàng, xem hàng trong đơn. */
export function PayHead({ onBack, count, due, dueLabel = 'Khách cần trả', children }: { onBack: () => void; count: number; /** Cẩm nang: con số chính của màn thanh toán, to nhất, trên cùng. */ due?: bigint; dueLabel?: string; children?: ReactNode }) {
  return (
    <div className="pay-head">
      <button type="button" className="pay-head__back" onClick={onBack}>
        <ChevronLeft size={22} aria-hidden /> Chọn hàng
      </button>
      {due !== undefined && (
        <div className="hero pay-hero">
          <span className="hero-label">{dueLabel}</span>
          <span className="hero-num">
            {fmtMoney(due.toString()).replace(/\s*₫$/, '')}
            <span className="hero-unit">₫</span>
          </span>
        </div>
      )}
      {children && (
        <details className="pay-head__items">
          <summary>Xem hàng trong đơn ({count})</summary>
          <div className="stack">{children}</div>
        </details>
      )}
    </div>
  );
}

/** Một dòng trong "Xem hàng trong đơn". */
export function PayItem({ name, qty, amount }: { name: string; qty?: string; amount?: bigint | null }) {
  return (
    <div className="pay-item">
      <span>
        {name}
        {qty && <span className="muted"> × {qty}</span>}
      </span>
      <span className="num">{amount === null || amount === undefined ? '' : fmtMoney(amount.toString())}</span>
    </div>
  );
}

/**
 * W49 (như KiotViet "Khách lẻ ›"): trên điện thoại một mục (khách, xe) gập thành một dòng, bấm mới mở ra.
 * Máy tính luôn mở như cũ (CSS `.fold`).
 */
export function Fold({ title, summary, icon, open, onToggle, className = '', children }: { title: string; summary: ReactNode; icon?: ReactNode; open: boolean; onToggle: () => void; className?: string; children: ReactNode }) {
  return (
    <section className={`card stack fold${open ? ' open' : ''}${className ? ` ${className}` : ''}`}>
      <button type="button" className="fold-head" aria-expanded={open} onClick={onToggle}>
        {icon && <span className="fold-icon">{icon}</span>}
        <span className="fold-text">
          <span className="fold-label">{title}</span>
          <span className="fold-sum">{summary}</span>
        </span>
        <ChevronRight size={20} className="fold-chev" aria-hidden />
      </button>
      <div className="fold-body stack">{children}</div>
    </section>
  );
}
