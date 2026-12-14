/**
 * Chụp / chọn ảnh, thu nhỏ trên máy (cạnh dài 1600px, JPEG) rồi tải lên `POST /photos` → chuỗi `photo:<id>`.
 * Xem lại ảnh: tải kèm token (thẻ <img> không gửi được token) rồi hiện bằng URL tạm.
 */
import { X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { ErrorBox } from './ui';

const MAX_SIDE = 1600;

async function shrink(file: File): Promise<Blob> {
  if (typeof createImageBitmap !== 'function') return file;
  try {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
    if (k === 1 && file.size < 1_500_000) return file;
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * k);
    c.height = Math.round(bmp.height * k);
    c.getContext('2d')?.drawImage(bmp, 0, 0, c.width, c.height);
    return await new Promise<Blob>((ok) => c.toBlob((b) => ok(b ?? file), 'image/jpeg', 0.82));
  } catch {
    return file;
  }
}

export async function uploadPhoto(file: File): Promise<string> {
  const fd = new FormData();
  fd.append('file', await shrink(file), file.name.replace(/\.\w+$/, '') + '.jpg');
  return (await api<{ ref: string }>('/photos', { method: 'POST', body: fd })).ref;
}

export function PhotoThumb({ photo }: { photo: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    const id = photo.startsWith('photo:') ? photo.slice(6) : null;
    if (!id) return;
    let u: string | null = null;
    let live = true;
    api<Blob>(`/photos/${id}`, { blob: true })
      .then((b) => {
        u = URL.createObjectURL(b);
        if (live) setUrl(u);
      })
      .catch(() => {});
    return () => {
      live = false;
      if (u) URL.revokeObjectURL(u);
    };
  }, [photo]);
  return url ? <img className="thumb" src={url} alt="Ảnh đã chụp" /> : <span className="thumb thumb-empty">Ảnh</span>;
}

export function PhotoInput({ value, onChange, max = 10, label = 'Chụp ảnh' }: { value: string[]; onChange: (v: string[]) => void; max?: number; label?: string }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const add = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy(true);
    setErr(null);
    try {
      const refs: string[] = [];
      for (const f of Array.from(files).slice(0, max - value.length)) refs.push(await uploadPhoto(f));
      onChange([...value, ...refs]);
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="stack">
      <div className="thumbs">
        {value.map((p) => (
          <span key={p} className="thumb-wrap">
            <PhotoThumb photo={p} />
            <button type="button" className="thumb-x" aria-label="Bỏ ảnh" onClick={() => onChange(value.filter((x) => x !== p))}>
              <X size={18} strokeWidth={2} aria-hidden />
            </button>
          </span>
        ))}
      </div>
      {value.length < max && (
        <label className={`btn btn-secondary${busy ? ' is-busy' : ''}`}>
          {busy ? 'Đang tải ảnh…' : `${label} (${value.length}/${max})`}
          <input type="file" accept="image/*" capture="environment" multiple hidden disabled={busy} aria-label={label} onChange={(e) => (void add(e.target.files), (e.target.value = ''))} />
        </label>
      )}
      <ErrorBox error={err} />
    </div>
  );
}
