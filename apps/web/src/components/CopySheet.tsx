/**
 * Bảng chép khai DMS (05 mục 4): ô theo đúng thứ tự form DMS, mỗi ô một nút Chép. Nhãn lấy từ Từ điển trường,
 * không gõ lại. Dùng ngay lúc làm (bán xe, lệnh xưởng...), không xếp hàng chờ.
 */
import { dmsLabel, vi, type DmsFieldKey } from '@vin/shared';
import { useState } from 'react';

export interface CopyItem {
  field: DmsFieldKey;
  value: string | null | undefined;
  /** Chữ hiển thị khác giá trị chép (ví dụ tiền có dấu chấm nhưng chép số trơn). */
  display?: string;
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Trình duyệt cũ / không phải https: dùng ô ẩn.
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand?.('copy') ?? false;
    ta.remove();
    return ok;
  }
}

export function CopySheet({ title, items }: { title?: string; items: CopyItem[] }) {
  // W23: nhớ mọi ô đã chép (không chỉ ô cuối), để biết ô nào chưa dán sang DMS.
  const [copied, setCopiedSet] = useState<Set<string>>(new Set());
  const setCopied = (id: string) => setCopiedSet((s) => new Set(s).add(id));
  return (
    <div className="copy-sheet">
      <h2>{title ?? vi.copySheet.title}</h2>
      <p className="muted">{vi.copySheet.hint}</p>
      <ol>
        {items.map((it, i) => {
          const v = it.value ?? '';
          const id = `${it.field}-${i}`;
          return (
            <li key={id} className={copied.has(id) ? 'copied' : undefined}>
              <span className="cs-label">{dmsLabel(it.field)}</span>
              <span className="cs-value">{it.display ?? (v || '—')}</span>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={!v}
                onClick={async () => {
                  if (await copyText(v)) setCopied(id);
                }}
              >
                {copied.has(id) ? vi.common.copied : vi.common.copy}
              </button>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
