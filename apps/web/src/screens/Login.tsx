/**
 * Đăng nhập. W51 (tiêu chí 1.2, 1.5): máy đã ghi nhớ thì chọn tên + gõ PIN 4–6 số; lần đầu dùng mật khẩu đầy đủ
 * (tick "Ghi nhớ máy này" để đặt PIN); tài khoản có xác thực 2 bước thì hỏi thêm mã 6 số trên app Authenticator.
 */
import { vi } from '@vin/shared';
import { useState } from 'react';
import { InstallApp } from '../components/InstallApp';
import { Button, ErrorBox, Field, Input } from '../components/ui';
import { listDevices, type RememberedDevice } from '../lib/devices';
import { useSession } from '../lib/session';

/** Số phiên bản do ảnh Docker đặt lúc dựng (VITE_APP_VERSION). */
export const APP_VERSION: string = (import.meta.env.VITE_APP_VERSION as string | undefined) || 'dev';

/** W51 (tiêu chí 1.15): trang mở bằng http thường (không phải máy mình) thì cảnh báo trước khi gõ mật khẩu. */
export function plainHttp(loc: Pick<Location, 'protocol' | 'hostname'> = window.location) {
  return loc.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(loc.hostname);
}

export function Login() {
  const { login, loginTotp, pinLogin } = useSession();
  const [devices, setDevices] = useState<RememberedDevice[]>(listDevices);
  const [mode, setMode] = useState<'pin' | 'password' | 'totp'>(() => (listDevices().length ? 'pin' : 'password'));
  const [dev, setDev] = useState<RememberedDevice | null>(() => listDevices().at(-1) ?? null);
  const [u, setU] = useState('');
  const [p, setP] = useState('');
  const [pin, setPin] = useState('');
  const [code, setCode] = useState('');
  const [ticket, setTicket] = useState('');
  const [remember, setRemember] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);

  const run = async (f: () => Promise<void>) => {
    setBusy(true);
    setErr(null);
    try {
      await f();
    } catch (x) {
      setErr(x as Error);
      // Máy bị bỏ ghi nhớ (sai PIN 5 lần): quay về mật khẩu.
      const left = listDevices();
      setDevices(left);
      if (mode === 'pin' && !left.some((d) => d.deviceId === dev?.deviceId)) {
        setDev(left.at(-1) ?? null);
        if (!left.length) setMode('password');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="card narrow login"
      onSubmit={(e) => {
        e.preventDefault();
        if (mode === 'pin' && dev) void run(() => pinLogin(dev, pin).finally(() => setPin('')));
        else if (mode === 'totp') void run(() => loginTotp(ticket, code));
        else
          void run(async () => {
            const r = await login(u, p, remember);
            if (r?.ticket) {
              setTicket(r.ticket);
              setMode('totp');
            }
          });
      }}
    >
      {/* W48 (cẩm nang): một việc, một nút; câu giải tỏa lo lắng ngay dưới nút. */}
      <span className="w-logo-mark login-mark" aria-hidden>
        V
      </span>
      <h1>{vi.common.appName}</h1>
      {plainHttp() && (
        <p className="error" role="alert">
          Kết nối chưa mã hóa (http): người cùng mạng có thể đọc được mật khẩu. Báo người kỹ thuật bật HTTPS (docs/huong-dan/van-hanh.md mục 6).
        </p>
      )}
      {mode === 'pin' && dev && (
        <>
          <p className="muted">Đăng nhập nhanh bằng PIN trên máy này.</p>
          {devices.length > 1 && (
            <Field label="Người đăng nhập">
              <select aria-label="Người đăng nhập" value={dev.deviceId} onChange={(e) => setDev(devices.find((d) => d.deviceId === e.target.value) ?? null)}>
                {devices.map((d) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.username}
                  </option>
                ))}
              </select>
            </Field>
          )}
          {devices.length === 1 && <p>{dev.username}</p>}
          <Field label="PIN">
            <Input type="password" inputMode="numeric" autoComplete="off" autoFocus maxLength={6} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} required />
          </Field>
          <ErrorBox error={err} />
          <Button type="submit" busy={busy} disabled={pin.length < 4}>
            {vi.auth.submit}
          </Button>
          <Button kind="ghost" onClick={() => (setMode('password'), setErr(null))}>
            Đăng nhập bằng mật khẩu
          </Button>
        </>
      )}
      {mode === 'password' && (
        <>
          <p className="muted">Đăng nhập để bán xe, xem kho và sổ quỹ.</p>
          <Field label={vi.auth.username}>
            <Input value={u} onChange={(e) => setU(e.target.value)} autoComplete="username" autoCapitalize="none" required />
          </Field>
          <Field label={vi.auth.password}>
            <Input type="password" value={p} onChange={(e) => setP(e.target.value)} autoComplete="current-password" required />
          </Field>
          <label className="row small">
            <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} /> Ghi nhớ máy này (lần sau chỉ gõ PIN)
          </label>
          <ErrorBox error={err} />
          <Button type="submit" busy={busy}>
            {vi.auth.submit}
          </Button>
          {devices.length > 0 && (
            <Button kind="ghost" onClick={() => (setMode('pin'), setErr(null))}>
              Đăng nhập bằng PIN
            </Button>
          )}
          <p className="small muted">Quên mật khẩu thì nhờ chủ cửa hàng đặt lại, không mất dữ liệu.</p>
        </>
      )}
      {mode === 'totp' && (
        <>
          <p className="muted">Mở app Authenticator trên điện thoại, nhập mã 6 số đang hiện cho VinDMS.</p>
          <Field label="Mã 6 số">
            <Input inputMode="numeric" autoComplete="one-time-code" autoFocus maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} required />
          </Field>
          <ErrorBox error={err} />
          <Button type="submit" busy={busy} disabled={code.length !== 6}>
            Xác nhận
          </Button>
          <Button kind="ghost" onClick={() => (setMode('password'), setCode(''), setErr(null))}>
            Quay lại
          </Button>
          <p className="small muted">Mất điện thoại thì nhờ chủ cửa hàng đặt lại mật khẩu: xác thực 2 bước được bật lại từ đầu.</p>
        </>
      )}
      <InstallApp />
      {/* W51 vòng 4 (tiêu chí 6.6): số phiên bản đang chạy (báo người kỹ thuật khi gặp lỗi). */}
      <p className="small muted">Phiên bản {APP_VERSION}</p>
    </form>
  );
}
