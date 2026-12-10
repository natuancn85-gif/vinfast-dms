/**
 * W26 — 5. Kế toán: tài khoản ngân hàng nhận tiền (nhiều tài khoản, như Sổ quỹ app kiot-dvnn). Mỗi tài khoản: tiền vào,
 * tiền ra, còn lại theo phần mềm. Quản lý công ty thêm / sửa; tài khoản mặc định tự chọn sẵn khi thu chuyển khoản.
 */
import { useState } from 'react';
import { Button, DataTable, ErrorBox, Field, Input, Loading, Notice, Page, Select } from '../components/ui';
import { api } from '../lib/api';
import { fmtMoney } from '../lib/format';
import { useSession } from '../lib/session';
import { useApi } from '../lib/use-api';
import { KvRow, Modal } from '../components/Modal';

interface Acc {
  id: string;
  bankName: string;
  accountNo: string;
  accountName: string;
  branchId: string | null;
  isDefault: boolean;
  active: boolean;
  moneyIn: string;
  moneyOut: string;
  balance: string;
}
const BANKS = ['Vietcombank', 'VietinBank', 'BIDV', 'Agribank', 'Techcombank', 'MB Bank', 'ACB', 'VPBank', 'Sacombank', 'TPBank', 'VIB', 'HDBank', 'SHB', 'OCB', 'SeABank', 'LPBank', 'MSB', 'Nam A Bank'];

function Editor({ acc, onDone }: { acc: Acc | null; onDone: () => void }) {
  const { branches } = useSession();
  const [f, setF] = useState({ bankName: acc?.bankName ?? '', accountNo: acc?.accountNo ?? '', accountName: acc?.accountName ?? '', branchId: acc?.branchId ?? '', isDefault: acc?.isDefault ?? false, active: acc?.active ?? true });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      const body = { ...f, branchId: f.branchId || undefined };
      await api(acc ? `/bank-accounts/${acc.id}` : '/bank-accounts', { method: acc ? 'PUT' : 'POST', body });
      onDone();
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title={acc ? 'Sửa tài khoản ngân hàng' : 'Thêm tài khoản ngân hàng'}
      size="sm"
      note="Tài khoản nhận tiền chuyển khoản. Tài khoản mặc định được chọn sẵn khi thu chuyển khoản."
      onClose={onDone}
      footer={
        <>
          <Button kind="ghost" onClick={onDone}>
            Bỏ qua
          </Button>
          <Button busy={busy} disabled={f.bankName.trim().length < 2 || f.accountNo.trim().length < 4 || f.accountName.trim().length < 2} onClick={() => void save()}>
            Lưu
          </Button>
        </>
      }
    >
      <KvRow req label="Ngân hàng">
        <Input aria-label="Ngân hàng" list="ds-ngan-hang" value={f.bankName} onChange={(e) => setF({ ...f, bankName: e.target.value })} />
        <datalist id="ds-ngan-hang">
          {BANKS.map((b) => (
            <option key={b} value={b} />
          ))}
        </datalist>
      </KvRow>
      <KvRow req label="Số tài khoản">
        <Input aria-label="Số tài khoản" inputMode="numeric" value={f.accountNo} onChange={(e) => setF({ ...f, accountNo: e.target.value.replace(/\s/g, '') })} />
      </KvRow>
      <KvRow req label="Chủ tài khoản">
        <Input aria-label="Chủ tài khoản" value={f.accountName} onChange={(e) => setF({ ...f, accountName: e.target.value.toUpperCase() })} />
      </KvRow>
      <KvRow label="Dùng ở chi nhánh">
        <Select aria-label="Dùng ở chi nhánh" value={f.branchId} onChange={(e) => setF({ ...f, branchId: e.target.value })}>
          <option value="">Mọi chi nhánh</option>
          {branches.map((b) => (
            <option key={b.branchId} value={b.branchId}>
              {b.name}
            </option>
          ))}
        </Select>
      </KvRow>
      <KvRow label="Cài đặt">
        <span className="kv-inline">
          <label className="row">
            <input type="checkbox" checked={f.isDefault} onChange={(e) => setF({ ...f, isDefault: e.target.checked })} /> Mặc định
          </label>
          <label className="row">
            <input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> Đang dùng
          </label>
        </span>
      </KvRow>
      <ErrorBox error={err} />
    </Modal>
  );
}

export function BankAccounts() {
  const { can, branches } = useSession();
  const r = useApi<Acc[]>('/bank-accounts/summary');
  const [edit, setEdit] = useState<Acc | null | 'new'>(null);
  const manage = can('bank_account.update');
  // W44 vòng 1 (Gemini): cộng tiền bằng BigInt (luật: tiền không dùng number).
  const total = (r.data ?? []).filter((a) => a.active).reduce((s, a) => s + BigInt(a.balance || '0'), 0n);
  const branchName = (id: string | null) => (id ? (branches.find((b) => b.branchId === id)?.name ?? 'Chi nhánh khác') : 'Mọi chi nhánh');
  return (
    <Page title="Tài khoản ngân hàng" actions={manage && edit === null ? <Button onClick={() => setEdit('new')}>+ Thêm tài khoản</Button> : undefined}>
      {edit !== null && (
        <Editor
          acc={edit === 'new' ? null : edit}
          onDone={() => {
            setEdit(null);
            r.reload();
          }}
        />
      )}
      <ErrorBox error={r.error} onRetry={r.reload} />
      {r.loading && !r.data && <Loading />}
      {r.data && r.data.length === 0 && <Notice tone="warn">Chưa có tài khoản nào. {manage ? 'Bấm "Thêm tài khoản".' : 'Nhờ quản lý thêm.'} Có tài khoản thì lúc thu chuyển khoản chọn được tiền vào tài khoản nào.</Notice>}
      {r.data && r.data.length > 0 && (
        <>
          <div className="kpis">
            {r.data
              .filter((a) => a.active)
              .map((a) => (
                <div key={a.id} className={`kpi${a.isDefault ? ' kpi-blue' : ''}`}>
                  <span className="kpi-label">
                    {a.bankName} · {a.accountNo}
                    {a.isDefault ? ' · mặc định' : ''}
                  </span>
                  <span className="kpi-num">{fmtMoney(a.balance)}</span>
                  <span className="kpi-sub">{a.accountName}</span>
                </div>
              ))}
            <div className="kpi">
              <span className="kpi-label">Tổng các tài khoản</span>
              <span className="kpi-num">{fmtMoney(total.toString())}</span>
              <span className="kpi-sub">Tiền vào trừ tiền ra ghi trên phần mềm</span>
            </div>
          </div>
          <DataTable
            rows={r.data}
            rowKey={(a) => a.id}
            onRow={manage ? (a) => setEdit(a) : undefined}
            columns={[
              { key: 'b', label: 'Ngân hàng', render: (a) => <strong>{a.bankName}</strong> },
              { key: 'n', label: 'Số tài khoản', render: (a) => <span className="mono">{a.accountNo}</span> },
              { key: 'o', label: 'Chủ tài khoản', render: (a) => a.accountName },
              { key: 'c', label: 'Chi nhánh', render: (a) => branchName(a.branchId) },
              { key: 'i', label: 'Tiền vào', align: 'right', render: (a) => fmtMoney(a.moneyIn) },
              { key: 'x', label: 'Tiền ra', align: 'right', render: (a) => fmtMoney(a.moneyOut) },
              { key: 'r', label: 'Còn lại', align: 'right', render: (a) => <strong>{fmtMoney(a.balance)}</strong> },
              { key: 's', label: '', render: (a) => (a.active ? (a.isDefault ? 'Mặc định' : '') : 'Ngừng dùng') },
            ]}
          />
        </>
      )}
    </Page>
  );
}
