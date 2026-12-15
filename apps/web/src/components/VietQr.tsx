/**
 * W49 (anh dặn): mã QR chuyển khoản có sẵn số tiền, hiện ngay dưới dòng chuyển khoản ở mọi màn thu tiền (bán xe, bán đồ,
 * sửa chữa, thu nợ). Bấm vào mã để phóng to cho khách quét. Tạo ngay trên máy (lib/vietqr.ts), không gọi dịch vụ ngoài.
 */
import { useEffect, useRef, useState } from 'react';
import { bankBin, vietQrPayload } from '../lib/vietqr';
import type { BankAccount } from '../lib/vietqr';

const dots = (s: string) => s.replace(/\B(?=(\d{3})+(?!\d))/g, '.');

export function VietQr({ account, amount, note }: { account: BankAccount; amount: string; note?: string }) {
  const bin = bankBin(account.bankName);
  const box = useRef<HTMLDivElement>(null);
  const [big, setBig] = useState(false);
  const payload = bin ? vietQrPayload({ bin, accountNo: account.accountNo, amount, ...(note ? { note } : {}) }) : '';
  useEffect(() => {
    const el = box.current;
    if (!el || !payload) return;
    let live = true;
    void import('@zxing/browser').then(({ BrowserQRCodeSvgWriter }) => {
      if (!live) return;
      const svg = new BrowserQRCodeSvgWriter().write(payload, 240, 240);
      svg.setAttribute('viewBox', `0 0 240 240`);
      svg.removeAttribute('width');
      svg.removeAttribute('height');
      el.replaceChildren(svg);
    });
    return () => {
      live = false;
    };
  }, [payload]);
  if (!bin)
    return (
      <p className="small muted" role="note">
        Chưa tạo được mã QR: không nhận ra ngân hàng "{account.bankName}". Sửa tên ngân hàng ở Kế toán → Tài khoản ngân hàng (VD: Vietcombank, BIDV, MB).
      </p>
    );
  return (
    <div className={`vietqr${big ? ' big' : ''}`}>
      <button type="button" className="vietqr__code" aria-label={big ? 'Thu nhỏ mã QR' : 'Phóng to mã QR'} onClick={() => setBig((b) => !b)}>
        <div ref={box} role="img" aria-label={`Mã QR chuyển ${dots(amount)} đồng vào ${account.bankName} ${account.accountNo}`} />
      </button>
      <div className="vietqr__info">
        <strong className="vietqr__amount">{dots(amount)} ₫</strong>
        <span>{account.bankName}</span>
        <span className="mono">{account.accountNo}</span>
        <span>{account.accountName}</span>
        <span className="small muted">Khách mở app ngân hàng, quét mã: số tiền đã điền sẵn.</span>
      </div>
    </div>
  );
}
