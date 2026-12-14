/**
 * W45 (kiểm tra vòng 2, lỗi 4; anh bảo sửa): ô hủy phiếu nhập hàng / phiếu xuất ngay trong dòng chi tiết của danh sách.
 * Bắt ghi lý do; gửi kèm Idempotency-Key (bấm lại không hủy hai lần). Máy chủ đảo chứng từ, phiếu vẫn giữ và hiện "Đã hủy".
 */
import { useState } from 'react';
import { api, newKey } from '../lib/api';
import { Button, ErrorBox, Input } from './ui';

export function CancelDoc({ path, label, onDone }: { path: string; label: string; onDone: () => void }) {
  const [reason, setReason] = useState('');
  const [key] = useState(() => newKey());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const go = async () => {
    setBusy(true);
    setErr(null);
    try {
      await api(path, { body: { reason: reason.trim() }, idempotencyKey: key });
      onDone();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="stack" onClick={(e) => e.stopPropagation()}>
      <div className="row">
        <Input aria-label={`Lý do ${label.toLowerCase()}`} placeholder="Lý do hủy (bắt buộc)" value={reason} onChange={(e) => setReason(e.target.value)} style={{ flex: 1, maxWidth: 420 }} />
        <Button kind="danger" busy={busy} disabled={reason.trim().length < 3} onClick={go}>
          {label}
        </Button>
      </div>
      {err && <ErrorBox error={err} />}
    </div>
  );
}
