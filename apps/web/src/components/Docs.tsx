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
  const open = async (ref: string) => {
    const b = await api<Blob>(`/photos/${ref.slice(6)}`, { blob: true });
    window.open(URL.createObjectURL(b), '_blank');
  };
  return (
    <ul className="small">
      {docs.map((d) => (
        <li key={d.ref}>
          <Button kind="ghost" onClick={() => void open(d.ref)}>
            {d.name}
          </Button>
        </li>
      ))}
    </ul>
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
            for (const f of files) {
              if (onCccd && f.type.startsWith('image/')) {
                const qr = await readQrFromImage(f);
                if (qr && looksLikeCccdQr(qr)) (onCccd(qr), setNote(`Ảnh ${f.name} là căn cước: đã điền thông tin khách.`));
              }
              add.push({ ref: await uploadDoc(f), name: f.name.slice(0, 120) });
            }
            onChange([...value, ...add].slice(0, 10));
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

