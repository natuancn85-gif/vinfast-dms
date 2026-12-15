/** W51 vòng 5 (tiêu chí 4.11): chi tiết đơn xe (giao xe, chữ ký, đổi trả góp), tách từ VehicleSales.tsx. */
import { useEffect, useRef, useState } from 'react';
import { CopySheet } from '../components/CopySheet';
import { DocLinks, uploadDoc } from '../components/Docs';
import { PhotoInput } from '../components/Photos';
import { AskApproval } from '../components/AskApproval';
import { missingRef, PaymentsInput, sumMoney, type PayRow } from '../components/Payments';
import { ScanInput } from '../components/ScanInput';
import { Button, DataTable, ErrorBox, Loading, Notice, Page, Textarea } from '../components/ui';
import { api, ApiError } from '../lib/api';
import { fmtDate, fmtDateTime, fmtMoney } from '../lib/format';
import { Link } from '../lib/router';
import { PrintLink } from './PrintInvoice';
import { useSession } from '../lib/session';
import { useApi } from '../lib/use-api';
import { HANDOVER_CHECKLIST, InstallmentBox, installmentBody, MONEY_KEYS, SALE_STATUS, VinPick, type DmsCopy, type InstallmentDraft, type VehicleSale } from './VehicleSales';

export function SignaturePad({ onChange }: { onChange: (dataUrl: string) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  // W20: chạm một chấm không tính là chữ ký: cần nét ký đủ dài.
  const moves = useRef(0);
  useEffect(() => {
    const c = ref.current;
    const g = c?.getContext('2d');
    if (!c || !g) return;
    g.lineWidth = 2;
    g.lineCap = 'round';
  }, []);
  const pos = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const b = e.currentTarget.getBoundingClientRect();
    return [((e.clientX - b.left) * e.currentTarget.width) / b.width, ((e.clientY - b.top) * e.currentTarget.height) / b.height] as const;
  };
  return (
    <div className="stack">
      <canvas
        ref={ref}
        className="signature"
        width={480}
        height={160}
        aria-label="Ô ký tên"
        onPointerDown={(e) => {
          drawing.current = true;
          e.currentTarget.setPointerCapture?.(e.pointerId);
          const g = e.currentTarget.getContext('2d');
          const [x, y] = pos(e);
          g?.beginPath();
          g?.moveTo(x, y);
        }}
        onPointerMove={(e) => {
          if (!drawing.current) return;
          const g = e.currentTarget.getContext('2d');
          const [x, y] = pos(e);
          g?.lineTo(x, y);
          g?.stroke();
          moves.current++;
        }}
        onPointerUp={(e) => {
          drawing.current = false;
          onChange(moves.current >= 15 ? e.currentTarget.toDataURL('image/png') : '');
        }}
      />
      <Button
        kind="ghost"
        onClick={() => {
          const c = ref.current;
          c?.getContext('2d')?.clearRect(0, 0, c.width, c.height);
          moves.current = 0;
          onChange('');
        }}
      >
        Ký lại
      </Button>
    </div>
  );
}

function Deliver({ sale, onDone }: { sale: VehicleSale; onDone: () => void }) {
  const [checked, setChecked] = useState<string[]>([]);
  const [sign, setSign] = useState('');
  const [photos, setPhotos] = useState<string[]>([]);
  const [key] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const all = checked.length === HANDOVER_CHECKLIST.length;
  const go = async (approvalId?: string) => {
    setBusy(true);
    setErr(null);
    try {
      await api(`/vehicle-sales/${sale.id}/deliver`, { body: { checklist: checked, photos, signature: sign, approvalId }, idempotencyKey: key });
      onDone();
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="card stack">
      <h2>Giao xe</h2>
      {sale.due !== '0' && <Notice tone="warn">Khách còn {fmtMoney(sale.due)}: thu đủ trước, hoặc quản lý giao nợ.</Notice>}
      {HANDOVER_CHECKLIST.map((c) => (
        <label key={c} className="row">
          <input type="checkbox" checked={checked.includes(c)} onChange={(e) => setChecked((xs) => (e.target.checked ? [...xs, c] : xs.filter((x) => x !== c)))} /> {c}
        </label>
      ))}
      <PhotoInput value={photos} onChange={setPhotos} max={6} label="Ảnh giao xe" />
      {/* Không bọc trong <label>: bấm vào ô ký sẽ bị chuyển thành bấm nút "Ký lại". */}
      <div className="field">
        <span className="field-label">Khách ký nhận xe</span>
        <SignaturePad onChange={setSign} />
      </div>
      <ErrorBox error={err} />
      <AskApproval error={err} onApproved={(id) => void go(id)} />
      <Button busy={busy} disabled={!all || !sign} onClick={() => go()}>
        Xác nhận đã giao xe
      </Button>
    </div>
  );
}

/** W47: đổi trả thẳng ↔ trả góp, đơn vị, số tiền trên đơn chưa giao (VD ngân hàng duyệt vay khác dự kiến). */
function ChangeInstallment({ sale, busy, run }: { sale: VehicleSale; busy: boolean; run: (label: string, f: () => Promise<unknown>) => Promise<boolean> }) {
  const init = (): InstallmentDraft => ({ on: sale.paymentMode === 'installment', financeCompanyId: sale.financeCompanyId ?? '', amount: sale.paymentMode === 'installment' ? (sale.financeAmount ?? '') : '', contractNo: sale.financeContractNo ?? '' });
  const [d, setD] = useState<InstallmentDraft>(init);
  const [editing, setEditing] = useState(false);
  const rest = BigInt(sale.total) - BigInt(sale.paid);
  if (!editing)
    return (
      <div className="card row">
        <span>{sale.paymentMode === 'installment' ? `Đơn trả góp qua ${sale.financeCompanyName ?? ''}.` : 'Đơn trả thẳng.'}</span>
        <Button kind="secondary" onClick={() => (setD(init()), setEditing(true))}>
          Đổi cách trả
        </Button>
      </div>
    );
  return (
    <div className="card stack">
      <h2>Đổi cách trả</h2>
      <InstallmentBox value={d} onChange={setD} rest={rest > 0n ? rest : 0n} />
      <div className="row">
        <Button kind="secondary" onClick={() => setEditing(false)}>
          Bỏ qua
        </Button>
        <Button
          busy={busy}
          disabled={d.on && (!d.financeCompanyId || !d.amount || BigInt(d.amount) <= 0n)}
          onClick={async () => {
            if (await run('Đã đổi cách trả.', () => api(`/vehicle-sales/${sale.id}/installment`, { body: { installment: installmentBody(d) ?? null } }))) setEditing(false);
          }}
        >
          Lưu
        </Button>
      </div>
    </div>
  );
}

// eslint-disable-next-line complexity -- nợ kỹ thuật W51 (docs/no-ky-thuat.md)
export function VehicleSaleDetail({ id }: { id: string }) {
  const { can } = useSession();
  const r = useApi<VehicleSale>(`/vehicle-sales/${id}`);
  const copy = useApi<DmsCopy>(`/vehicle-sales/${id}/dms-copy`);
  const [pays, setPays] = useState<PayRow[]>([]);
  const [payKey, setPayKey] = useState(() => crypto.randomUUID());
  const [reason, setReason] = useState('');
  const [refund, setRefund] = useState(true);
  const [cancelKey] = useState(() => crypto.randomUUID());
  const [returnKey] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const s = r.data;
  const reload = () => {
    r.reload();
    copy.reload();
  };
  const run = async (label: string | ((r: unknown) => string), f: () => Promise<unknown>) => {
    setBusy(true);
    setErr(null);
    setOk(null);
    try {
      const r = await f();
      setOk(typeof label === 'function' ? label(r) : label);
      reload();
      return true;
    } catch (e) {
      setErr(e as Error);
      return false;
    } finally {
      setBusy(false);
    }
  };

  if (!s) return <Page title="Đơn bán xe">{r.error ? <ErrorBox error={r.error} onRetry={r.reload} /> : <Loading />}</Page>;
  const open = s.status === 'ordered' || s.status === 'vin_matched';
  return (
    <Page title={`Đơn xe: ${s.customerName}`} actions={<><PrintLink kind="vehicle" id={s.id} /> <Link to="/sales/vehicles">← Danh sách</Link></>}>
      {ok && <Notice tone="ok">{ok}</Notice>}
      <ErrorBox error={err} />
      <div className="card stack">
        <div className="kv">
          <span>Trạng thái</span>
          <strong>{s.pendingApproval ? 'Chờ quản lý duyệt ưu đãi' : SALE_STATUS[s.status]}</strong>
          <span>Xe</span>
          <span>
            {s.productCode} · {s.model}
            {s.color ? ` · ${s.color}` : ''} · {s.batteryService}
          </span>
          <span>Số khung</span>
          <span className="mono">{s.vin ?? '—'}</span>
          {s.vin && (
            <>
              <span>Số máy</span>
              <span className="mono">{s.engineNo ?? '—'}</span>
            </>
          )}
          <span>Giá gốc VinFast</span>
          <span>{fmtMoney((BigInt(s.listPrice) + BigInt(s.batteryPrice)).toString())}</span>
          {s.vfDiscount && s.vfDiscount !== '0' && (
            <>
              <span>Giảm chương trình VinFast</span>
              <span>−{fmtMoney(s.vfDiscount)}</span>
            </>
          )}
          {s.discount !== '0' && (
            <>
              <span>Cửa hàng giảm</span>
              <span>−{fmtMoney(s.discount)}</span>
            </>
          )}
          <span>Thành tiền</span>
          <strong>{fmtMoney(s.total)}</strong>
          <span>Đã thu</span>
          <span>{fmtMoney(s.paid)}</span>
          {s.paymentMode === 'installment' && (
            <>
              <span>Trả góp</span>
              <span>
                {s.financeCompanyName} trả <strong>{fmtMoney(s.financeAmount ?? '0')}</strong>
                {s.financeContractNo ? ` · HĐ ${s.financeContractNo}` : ''}
                {s.status === 'delivered' ? ` · đã về ${fmtMoney(s.financeCollected ?? '0')}` : ' · ghi công nợ khi giao xe'}
              </span>
            </>
          )}
          <span>{s.paymentMode === 'installment' ? 'Khách còn phải trả' : 'Còn thu'}</span>
          <strong>{fmtMoney(s.due)}</strong>
          {s.dueDate && (
            <>
              <span>Hẹn</span>
              <span>{fmtDate(s.dueDate)}</span>
            </>
          )}
          <span>DMS</span>
          <span>{s.dmsSoCode ? `${s.dmsSoCode} · ${s.dmsStatus ?? ''}` : 'Chưa thấy trên file DMS'}</span>
          {s.deliveredAt && (
            <>
              <span>Đã giao</span>
              <span>{fmtDateTime(s.deliveredAt)}</span>
            </>
          )}
          {s.cancelReason && (
            <>
              <span>Lý do hủy</span>
              <span>{s.cancelReason}</span>
            </>
          )}
        </div>
        {!!s.extras?.length && (
          <DataTable
            rows={s.extras}
            rowKey={(x) => `${x.kind}-${x.productCode}`}
            columns={[
              { key: 'k', label: '', render: (x) => (x.kind === 'gift' ? 'Quà tặng' : 'Bán kèm') },
              { key: 'c', label: 'Hàng', render: (x) => `${x.productCode} · ${x.name}` },
              { key: 'q', label: 'SL', align: 'right', render: (x) => x.qty },
              { key: 'a', label: 'Thành tiền', align: 'right', render: (x) => fmtMoney(x.amount) },
            ]}
          />
        )}
        {!!s.attachments?.length && (
          <>
            <strong className="small">Tài liệu chương trình</strong>
            <DocLinks docs={s.attachments} />
          </>
        )}
        {s.status !== 'cancelled' && (
          <label className="small">
            Thêm tài liệu:{' '}
            <input
              type="file"
              aria-label="Thêm tài liệu"
              accept="image/*,application/pdf"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) await run('Đã thêm tài liệu.', async () => api(`/vehicle-sales/${s.id}/attachments`, { body: { ref: await uploadDoc(f), name: f.name.slice(0, 120) } }));
              }}
            />
          </label>
        )}
        {s.pendingApproval && can('approve.manager') && (
          <Button busy={busy} onClick={() => run('Đã duyệt ưu đãi.', () => api(`/vehicle-sales/${s.id}/approve`, { method: 'POST' }))}>
            Duyệt ưu đãi {fmtMoney(s.discount)}
          </Button>
        )}
      </div>

      {open && copy.data && (
        <div className="card stack">
          {copy.data.addressNeedsCheck && <Notice tone="warn">Địa chỉ chưa tách chắc được phường/xã, tỉnh: soát lại khi nhập DMS.</Notice>}
          {copy.data.steps.map((st) => (
            <CopySheet key={st.title} title={st.title} items={st.fields.map((f) => ({ field: f.key, value: f.value, display: MONEY_KEYS.has(f.key) ? fmtMoney(f.value) : undefined }))} />
          ))}
        </div>
      )}
      <ErrorBox error={copy.error} />

      {open && can('vehicle_sale.collect') && s.due !== '0' && (
        <div className="card stack">
          <h2>Thu thêm</h2>
          <PaymentsInput value={pays} onChange={setPays} customerId={s.customerId} due={s.due} />
          <Button
            busy={busy}
            disabled={sumMoney(pays.map((p) => p.amount)) === '0' || missingRef(pays)}
            onClick={async () => {
              if (await run('Đã thu tiền vào ca.', () => api(`/vehicle-sales/${s.id}/payments`, { body: { payments: pays }, idempotencyKey: payKey }))) {
                setPays([]);
                setPayKey(crypto.randomUUID());
              }
            }}
          >
            Thu tiền
          </Button>
        </div>
      )}

      {open && can('vehicle_sale.update') && <ChangeInstallment sale={s} busy={busy} run={run} />}

      {s.status === 'ordered' && can('vehicle_sale.update') && (
        <div className="card stack">
          <h2>Ghép số khung</h2>
          <VinPick sale={s} onPick={(vin) => void run(`Đã ghép xe ${vin}.`, () => api(`/vehicle-sales/${s.id}/vin`, { body: { vin } }))} />
          <ScanInput mode="vin" continuous={false} label="Hoặc quét số khung" onScan={(vin) => run(`Đã ghép xe ${vin}.`, () => api(`/vehicle-sales/${s.id}/vin`, { body: { vin } }))} />
        </div>
      )}

      {s.status === 'vin_matched' && !s.pendingApproval && <Deliver sale={s} onDone={() => (setOk('Đã giao xe, xuất kho.'), reload())} />}

      {open && can('vehicle_sale.cancel') && (
        <details className="card">
          <summary className="danger">Hủy đơn</summary>
          <div className="stack">
            <Textarea placeholder="Lý do hủy" value={reason} onChange={(e) => setReason(e.target.value)} />
            <label className="row">
              <input type="checkbox" checked={refund} onChange={(e) => setRefund(e.target.checked)} /> Trả lại tiền đã thu cho khách (tới {fmtMoney(s.paid)}; phần trả bằng tiền cọc cũ / trả nợ giữ ở tiền cọc của khách)
            </label>
            <Button kind="danger" busy={busy} disabled={!reason.trim()} onClick={() =>
                // W43 (Gemini G3): báo đúng số đã hoàn và số còn giữ ở tiền cọc của khách (tiền cọc cũ / trả nợ trước khi nhận lại xe).
                run((r) => {
                  const x = r as { refunded?: string; keptAsDeposit?: string } | null;
                  if (!refund || !x) return 'Đã hủy đơn.';
                  const kept = x.keptAsDeposit && x.keptAsDeposit !== '0' ? ` Còn ${fmtMoney(x.keptAsDeposit)} giữ ở tiền cọc của khách: trả khách bằng phiếu chi "Trả lại tiền cọc" ở Sổ quỹ.` : '';
                  return `Đã hủy đơn, đã hoàn ${fmtMoney(x.refunded ?? '0')}.${kept}`;
                }, async () => {
                  try {
                    return await api(`/vehicle-sales/${s.id}/cancel`, { body: { reason, refund }, idempotencyKey: cancelKey });
                  } catch (e) {
                    // W22: hoàn qua chuyển khoản → ghi mã giao dịch chuyển trả khách.
                    if (!(e instanceof ApiError && e.code === 'REFUND_BANK_REF_REQUIRED')) throw e;
                    const refundBankRef = window.prompt(`${e.message}\nMã giao dịch chuyển trả:`);
                    if (!refundBankRef?.trim()) throw e;
                    return api(`/vehicle-sales/${s.id}/cancel`, { body: { reason, refund, refundBankRef }, idempotencyKey: cancelKey });
                  }
                })
              }>
              Hủy đơn
            </Button>
          </div>
        </details>
      )}

      {s.status === 'delivered' && can('vehicle_sale.cancel') && (
        <details className="card">
          <summary>Nhận lại xe đã giao</summary>
          <div className="stack">
            <Notice tone="warn">Xe về lại kho, doanh thu đảo, tiền khách đã trả giữ ở tiền cọc của khách. Đơn về "đã ghép xe": giao lại, đổi xe hoặc hủy đơn. Trên DMS và phần mềm hóa đơn làm thủ tục trả xe riêng.</Notice>
            <Textarea placeholder="Lý do nhận lại xe" value={reason} onChange={(e) => setReason(e.target.value)} />
            <Button kind="danger" busy={busy} disabled={reason.trim().length < 3} onClick={() => run('Đã nhận lại xe vào kho.', () => api(`/vehicle-sales/${s.id}/return-delivery`, { body: { reason }, idempotencyKey: returnKey }))}>
              Nhận lại xe
            </Button>
          </div>
        </details>
      )}
    </Page>
  );
}
