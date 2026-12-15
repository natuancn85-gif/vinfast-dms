/**
 * W51 (tiêu chí 1.2, 1.5): bật xác thực 2 bước (quét mã QR bằng app Authenticator) và ghi nhớ máy này + đặt PIN.
 * Chủ, quản lý, kế toán chưa bật 2 bước thì màn bật 2 bước hiện ngay sau đăng nhập (máy chủ chặn mọi việc khác).
 */
import { useEffect, useRef, useState } from 'react';
import { Button, ErrorBox, Field, Input, Notice } from '../components/ui';
import { api } from '../lib/api';
import { saveDevice } from '../lib/devices';
import { useSession } from '../lib/session';

export function TotpSetup({ forced }: { forced?: boolean }) {
  const { totpDone, logout } = useSession();
  const [setup, setSetup] = useState<{ secret: string; otpauth: string } | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const [done, setDone] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = box.current;
    if (!el || !setup) return;
    let live = true;
    void import('@zxing/browser').then(({ BrowserQRCodeSvgWriter }) => {
      if (!live) return;
      const svg = new BrowserQRCodeSvgWriter().write(setup.otpauth, 220, 220);
      el.replaceChildren(svg);
    });
    return () => {
      live = false;
    };
  }, [setup]);
  const start = async () => {
    setBusy(true);
    setErr(null);
    try {
      setSetup(await api<{ secret: string; otpauth: string }>('/auth/totp/setup', { method: 'POST' }));
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };
  const enable = async () => {
    setBusy(true);
    setErr(null);
    try {
      await api('/auth/totp/enable', { body: { code } });
      setDone(true);
      totpDone();
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="card narrow stack">
      <h1>Bật xác thực 2 bước</h1>
      {forced && <Notice tone="warn">Tài khoản chủ, quản lý, kế toán cần bật xác thực 2 bước trước khi làm việc. Mỗi lần đăng nhập bằng mật khẩu sẽ hỏi thêm mã 6 số trên điện thoại.</Notice>}
      {done ? (
        <Notice tone="ok">Đã bật xác thực 2 bước.</Notice>
      ) : !setup ? (
        <>
          <p>1. Cài app Google Authenticator hoặc Microsoft Authenticator trên điện thoại.</p>
          <p>2. Bấm "Tạo mã", dùng app quét mã QR hiện ra.</p>
          <Button busy={busy} onClick={() => void start()}>
            Tạo mã
          </Button>
        </>
      ) : (
        <>
          <div ref={box} className="totp-qr" role="img" aria-label="Mã QR để app Authenticator quét" />
          <p className="small muted">
            Không quét được thì gõ khóa này vào app: <span className="mono">{setup.secret.replace(/(.{4})/g, '$1 ').trim()}</span>
          </p>
          <Field label="3. Nhập mã 6 số app đang hiện">
            <Input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
          </Field>
          <Button busy={busy} disabled={code.length !== 6} onClick={() => void enable()}>
            Bật xác thực 2 bước
          </Button>
        </>
      )}
      <ErrorBox error={err} />
      {forced && !done && (
        <Button kind="ghost" onClick={() => logout()}>
          Đăng xuất
        </Button>
      )}
    </section>
  );
}

/** Ghi nhớ máy này, đặt PIN 4–6 số (sau khi đăng nhập bằng mật khẩu). */
export function PinSetup({ onDone }: { onDone: () => void }) {
  const { user } = useSession();
  const [pin, setPin] = useState('');
  const [pin2, setPin2] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const save = async () => {
    if (pin !== pin2) return setErr(new Error('Hai lần gõ PIN không giống nhau.'));
    setBusy(true);
    setErr(null);
    try {
      const r = await api<{ deviceId: string; deviceSecret: string }>('/auth/devices', { body: { pin } });
      saveDevice({ ...r, username: user!.username });
      onDone();
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="card narrow stack">
      <h1>Đặt PIN cho máy này</h1>
      <p className="muted">Lần sau trên máy này chỉ cần chọn tên và gõ PIN. Sai PIN 5 lần thì máy phải đăng nhập lại bằng mật khẩu. Không đặt PIN trên máy dùng chung với người ngoài.</p>
      <Field label="PIN (4 đến 6 số)">
        <Input type="password" inputMode="numeric" autoComplete="off" maxLength={6} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} />
      </Field>
      <Field label="Gõ lại PIN">
        <Input type="password" inputMode="numeric" autoComplete="off" maxLength={6} value={pin2} onChange={(e) => setPin2(e.target.value.replace(/\D/g, ''))} />
      </Field>
      <ErrorBox error={err} />
      <Button busy={busy} disabled={pin.length < 4} onClick={() => void save()}>
        Lưu PIN
      </Button>
      <Button kind="ghost" onClick={onDone}>
        Để sau
      </Button>
    </section>
  );
}
