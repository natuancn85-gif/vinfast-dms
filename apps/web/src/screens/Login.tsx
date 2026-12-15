import { vi } from '@vin/shared';
import { useState } from 'react';
import { InstallApp } from '../components/InstallApp';
import { Button, ErrorBox, Field, Input } from '../components/ui';
import { useSession } from '../lib/session';

export function Login() {
  const { login } = useSession();
  const [u, setU] = useState('');
  const [p, setP] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  return (
    <form
      className="card narrow login"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setErr(null);
        try {
          await login(u, p);
        } catch (x) {
          setErr(x as Error);
        } finally {
          setBusy(false);
        }
      }}
    >
      {/* W48 (cẩm nang): một việc, một nút; câu giải tỏa lo lắng ngay dưới nút. */}
      <span className="w-logo-mark login-mark" aria-hidden>
        V
      </span>
      <h1>{vi.common.appName}</h1>
      <p className="muted">Đăng nhập để bán xe, xem kho và sổ quỹ.</p>
      <Field label={vi.auth.username}>
        <Input value={u} onChange={(e) => setU(e.target.value)} autoComplete="username" autoCapitalize="none" required />
      </Field>
      <Field label={vi.auth.password}>
        <Input type="password" value={p} onChange={(e) => setP(e.target.value)} autoComplete="current-password" required />
      </Field>
      <ErrorBox error={err} />
      <Button type="submit" busy={busy}>
        {vi.auth.submit}
      </Button>
      <p className="small muted">Quên mật khẩu thì nhờ chủ cửa hàng đặt lại, không mất dữ liệu.</p>
      <InstallApp />
    </form>
  );
}
