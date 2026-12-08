import { vi } from '@vin/shared';
import { Button, Notice } from '../components/ui';
import { useSession } from '../lib/session';

export function BranchPicker() {
  const { branches, selectBranch, logout } = useSession();
  return (
    <div className="card narrow">
      <h1>{vi.branch.pick}</h1>
      {!branches.length && <Notice tone="warn">{vi.branch.none}</Notice>}
      <div className="stack">
        {branches.map((b) => (
          <Button key={b.branchId} kind="secondary" onClick={() => selectBranch(b.branchId)}>
            {b.name} ({b.dealerCode})
          </Button>
        ))}
        <Button kind="ghost" onClick={() => logout()}>
          {vi.auth.logout}
        </Button>
      </div>
    </div>
  );
}
