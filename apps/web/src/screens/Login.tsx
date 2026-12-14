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
      className="card narrow"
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
      <h1>{vi.common.appName}</h1>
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
      <InstallApp />
    </form>
  );
}
