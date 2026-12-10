/** Tải tài liệu kèm (ảnh / PDF) dùng chung: bán hàng, chuyển chi nhánh, xuất hủy… (W24, W27, W28). */
import { useRef, useState } from 'react';
import { api } from '../lib/api';
import { looksLikeCccdQr, readQrFromImage } from '../lib/qr';
import { uploadPhoto } from './Photos';
import { Button, ErrorBox, Notice } from './ui';

/** W24: tải tài liệu (ảnh / PDF chương trình VinFast) → `photo:<id>`. */
export async function uploadDoc(file: File): Promise<string> {
  if (file.type.startsWith('image/')) return uploadPhoto(file);
  const fd = new FormData();
  fd.append('file', file, file.name);
  return (await api<{ ref: string }>('/photos', { method: 'POST', body: fd })).ref;
}
export function DocLinks({ docs }: { docs: { ref: string; name: string }[] }) {
  const [err, setErr] = useState<Error | null>(null);
  const open = async (ref: string) => {
    setErr(null);
    // W44 vòng 2 (Gemini): mở tab ngay lúc bấm (trình duyệt chặn cửa sổ mở sau khi chờ tải), tải xong mới gắn file vào.
    const win = window.open('', '_blank');
    try {
      const b = await api<Blob>(`/photos/${ref.slice(6)}`, { blob: true });
      const url = URL.createObjectURL(b);
      if (win) win.location.href = url;
      else Object.assign(document.createElement('a'), { href: url, target: '_blank', rel: 'noopener' }).click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000); // W43 (Gemini vòng 7): trả bộ nhớ sau khi tab đã mở
    } catch (e) {
      // W44 vòng 6 (Gemini): mở tệp lỗi (hết quyền, mất mạng) thì báo tại chỗ, không để lỗi trôi mất.
      win?.close();
      setErr(e as Error);
    }
  };
  return (
    <>
    {err ? <ErrorBox error={err} /> : null}
    <ul className="small">
      {docs.map((d) => (
        <li key={d.ref}>
          <Button kind="ghost" onClick={() => void open(d.ref)}>
            {d.name}
          </Button>
        </li>
      ))}
    </ul>
    </>
  );
}
/** W24/W27: tải tài liệu kèm (ảnh / PDF). Nút to dễ bấm. Ảnh có mã QR căn cước → báo lên để tự điền khách. */
export function DocInput({ value, onChange, onCccd, hint }: { value: { ref: string; name: string }[]; onChange: (v: { ref: string; name: string }[]) => void; onCccd?: (qr: string) => void; hint?: string }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const pick = useRef<HTMLInputElement>(null);
  return (
    <div className="stack">
      <input
        ref={pick}
        type="file"
        hidden
        aria-label="Tải tài liệu kèm theo"
        accept="image/*,application/pdf"
        multiple
        onChange={async (e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = '';
          setBusy(true);
          setErr(null);
          setNote(null);
          try {
            const add = [];
            let imgs = 0;
            let found = false;
            for (const f of files) {
              if (onCccd && f.type.startsWith('image/')) {
                imgs++;
                const qr = await readQrFromImage(f);
                if (qr && looksLikeCccdQr(qr)) (onCccd(qr), (found = true), setNote(`Ảnh ${f.name} là căn cước: đã quét, cập nhật vào phần Khách hàng.`));
              }
              add.push({ ref: await uploadDoc(f), name: f.name.slice(0, 120) });
            }
            onChange([...value, ...add].slice(0, 10));
            if (imgs && !found) setNote('Đã tải lên. Không thấy mã QR căn cước trong ảnh: nếu là căn cước thì chụp rõ mặt trước (thấy mã QR góc trên) rồi tải lại.');
          } catch (x) {
            setErr(x as Error);
          } finally {
            setBusy(false);
          }
        }}
      />
      <button type="button" className="big-upload" disabled={busy} onClick={() => pick.current?.click()}>
        <span className="big-upload__icon">⇪</span>
        <span>
          <strong>{busy ? 'Đang tải lên…' : 'Chọn tài liệu tải lên'}</strong>
          <span className="small muted">{hint ?? 'Ảnh căn cước, hợp đồng, phiếu chương trình VinFast (ảnh hoặc PDF, tối đa 10 tệp)'}</span>
        </span>
      </button>
      {note && <Notice tone="ok">{note}</Notice>}
      <ErrorBox error={err} />
      {value.length > 0 && <DocLinks docs={value} />}
    </div>
  );
}

