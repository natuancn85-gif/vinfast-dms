import { vi } from '@vin/shared';
import { useState } from 'react';
import { Button, ErrorBox, Field, Input, Notice } from '../components/ui';
import { api } from '../lib/api';
import { navigate } from '../lib/router';
import { useSession } from '../lib/session';

export function ChangePassword({ forced }: { forced?: boolean }) {
  const { passwordChanged } = useSession();
  const [oldPw, setOld] = useState('');
  const [n1, setN1] = useState('');
  const [n2, setN2] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | string | null>(null);
  const [done, setDone] = useState(false);
  return (
    <form
      className="card narrow"
      onSubmit={async (e) => {
        e.preventDefault();
        if (n1 !== n2) return setErr(vi.auth.mismatch);
        setBusy(true);
        setErr(null);
        try {
          const r = await api<{ token?: string }>('/auth/change-password', { body: { oldPassword: oldPw, newPassword: n1 } });
          setDone(true);
          passwordChanged(r?.token);
          // W44 vòng 6 (Gemini): người dùng đã sang màn khác trong lúc chờ thì không kéo về trang đầu.
          if (!forced) setTimeout(() => window.location.hash.startsWith('#/password') && navigate('/'), 800);
        } catch (x) {
          setErr(x as Error);
        } finally {
          setBusy(false);
        }
      }}
    >
      <h1>{vi.auth.changePassword}</h1>
      {forced && <Notice tone="warn">{vi.auth.mustChange}</Notice>}
      <Field label={vi.auth.oldPassword}>
        <Input type="password" value={oldPw} onChange={(e) => setOld(e.target.value)} autoComplete="current-password" required />
      </Field>
      <Field label={vi.auth.newPassword}>
        <Input type="password" value={n1} onChange={(e) => setN1(e.target.value)} autoComplete="new-password" minLength={8} required />
      </Field>
      <Field label={vi.auth.newPassword2}>
        <Input type="password" value={n2} onChange={(e) => setN2(e.target.value)} autoComplete="new-password" minLength={8} required />
      </Field>
      <ErrorBox error={err} />
      {done && <Notice tone="ok">{vi.auth.changed}</Notice>}
      <Button type="submit" busy={busy}>
        {vi.common.save}
      </Button>
    </form>
  );
}
