/**
 * Quét mã (05 mục 4): camera (mã vạch, QR, QR trên CCCD gắn chip, số khung 17 ký tự), quét liên tục,
 * có ô gõ tay dự phòng. Máy quét cầm tay (giả bàn phím) gõ vào ô rồi Enter: cũng chạy.
 * Camera: dùng BarcodeDetector của trình duyệt nếu có (Chrome Android), không có thì dùng @zxing (iPhone).
 */
import { vi } from '@vin/shared';
import { useEffect, useRef, useState } from 'react';
import { isVin, normalizeCode } from '../lib/format';

export type ScanMode = 'code' | 'vin' | 'raw';

export function cleanScan(raw: string, mode: ScanMode): { value: string; error?: string } {
  if (mode === 'raw') return { value: raw.trim() };
  const v = normalizeCode(raw);
  if (mode === 'vin' && !isVin(v)) return { value: v, error: vi.scan.vinInvalid };
  return { value: v };
}

type Stopper = () => void;

/** Lý do không mở được camera, nói rõ để nhân viên tự xử lý (W44: chạy cả khi cài PWA trên iPhone/Android). */
export function cameraError(e: unknown, secure: boolean = window.isSecureContext): string {
  if (!secure || !navigator.mediaDevices?.getUserMedia) return vi.scan.cameraNeedsHttps;
  const name = (e as { name?: string } | null)?.name;
  if (name === 'NotAllowedError' || name === 'SecurityError') return vi.scan.cameraDenied;
  return vi.scan.noCamera;
}

async function startCamera(video: HTMLVideoElement, onText: (t: string) => void): Promise<Stopper> {
  const BD = (window as unknown as { BarcodeDetector?: new (o?: unknown) => { detect: (v: HTMLVideoElement) => Promise<{ rawValue: string }[]> } }).BarcodeDetector;
  if (BD) {
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
    video.srcObject = stream;
    await video.play();
    const det = new BD();
    let on = true;
    const loop = async () => {
      if (!on) return;
      try {
        for (const c of await det.detect(video)) onText(c.rawValue);
      } catch {
        /* khung hình lỗi: bỏ qua */
      }
      setTimeout(loop, 250);
    };
    void loop();
    return () => {
      on = false;
      stream.getTracks().forEach((t) => t.stop());
    };
  }
  const { BrowserMultiFormatReader } = await import('@zxing/browser');
  const reader = new BrowserMultiFormatReader();
  const controls = await reader.decodeFromVideoDevice(undefined, video, (res) => {
    if (res) onText(res.getText());
  });
  return () => controls.stop();
}

export function ScanInput({
  mode = 'code',
  continuous = true,
  label,
  onScan,
  autoFocus,
}: {
  mode?: ScanMode;
  /** Quét liên tục: không tắt camera sau mỗi mã (nhận hàng, kiểm kê). */
  continuous?: boolean;
  label?: string;
  onScan: (value: string) => void;
  autoFocus?: boolean;
}) {
  const [text, setText] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [cam, setCam] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const stopRef = useRef<Stopper | null>(null);
  const last = useRef<{ v: string; at: number }>({ v: '', at: 0 });

  const accept = (raw: string, fromCamera: boolean) => {
    const r = cleanScan(raw, mode);
    if (!r.value) return;
    // Camera đọc cùng một mã nhiều lần mỗi giây: bỏ lặp trong 2 giây.
    const now = Date.now();
    if (fromCamera && r.value === last.current.v && now - last.current.at < 2000) return;
    last.current = { v: r.value, at: now };
    if (r.error) {
      setErr(r.error);
      return;
    }
    setErr(null);
    navigator.vibrate?.(60);
    onScan(r.value);
    if (fromCamera && !continuous) setCam(false);
  };

  useEffect(() => {
    if (!cam || !videoRef.current) return;
    let cancelled = false;
    startCamera(videoRef.current, (t) => accept(t, true))
      .then((stop) => {
        if (cancelled) stop();
        else stopRef.current = stop;
      })
      .catch((e: unknown) => {
        setErr(cameraError(e));
        setCam(false);
      });
    return () => {
      cancelled = true;
      stopRef.current?.();
      stopRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cam]);

  return (
    <div className="scan-input">
      {label && <span className="field-label">{label}</span>}
      {cam && <video ref={videoRef} className="scan-video" muted playsInline />}
      <div className="row">
        <input
          className="input scan-text"
          value={text}
          autoFocus={autoFocus}
          inputMode={mode === 'vin' ? 'text' : undefined}
          autoCapitalize="characters"
          autoComplete="off"
          placeholder={vi.scan.manual}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              accept(text, false);
              setText('');
            }
          }}
        />
        <button type="button" className="btn btn-secondary" onClick={() => setCam((c) => !c)}>
          {cam ? vi.scan.stop : vi.scan.camera}
        </button>
      </div>
      {err && (
        <p className="error" role="alert">
          {err}
        </p>
      )}
    </div>
  );
}
