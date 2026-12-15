/**
 * W51 (tiêu chí 2.11): Hóa đơn điện tử qua file, dùng với phần mềm HĐĐT nào cũng được (VNPT, Viettel, MISA…).
 * 1. Chọn đơn chưa có số hóa đơn → tải file Excel → nhập vào phần mềm HĐĐT, phát hành.
 * 2. Phần mềm HĐĐT xuất danh sách đã phát hành (có "Mã tham chiếu" và "Số hóa đơn") → thả file vào đây → PM ghi số cho từng đơn.
 * Bán xe xuất hóa đơn trên DMS VinFast, số về PM theo file DMS, không làm ở đây.
 */
import { Download, Upload } from 'lucide-react';
import { useState } from 'react';
import { Button, DataTable, ErrorBox, Field, Input, Loading, Notice, Page } from '../components/ui';
import { api, ApiError, download } from '../lib/api';
import { useSession } from '../lib/session';
import { fmtDateTime, fmtMoney } from '../lib/format';
import { useApi } from '../lib/use-api';
import { vnDay } from '@vin/shared';

interface Pending {
  kind: 'goods' | 'workshop' | 'return';
  /** Phiếu trả hàng: số hóa đơn gốc cần lập hóa đơn điều chỉnh (W51 vòng 4). */
  original?: string;
  id: string;
  no: string;
  at: string;
  customer: string | null;
  taxCode: string | null;
  total: string;
  requested: boolean;
}
interface ImportRow {
  ref: string;
  invoiceNo: string;
  status: 'linked' | 'same' | 'not_found' | 'error';
  message?: string;
}
const STATUS: Record<ImportRow['status'], string> = { linked: 'Đã ghi số', same: 'Đã có số này', not_found: 'Không thấy đơn', error: 'Lỗi' };

export function Einvoice() {
  const today = vnDay(new Date());
  const [from, setFrom] = useState(vnDay(new Date(Date.now() - 6 * 86400_000)));
  const [to, setTo] = useState(today);
  const [all, setAll] = useState(false);
  const list = useApi<Pending[]>('/reports/einvoice/pending', { from, to, all: all ? '1' : undefined });
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<ApiError | null>(null);
  const [result, setResult] = useState<{ rows: ImportRow[]; linked: number } | null>(null);
  const rows = list.data ?? [];
  const { can } = useSession();
  const key = (r: Pending) => `${r.kind}:${r.id}`;
  const toggle = (k: string) => setPicked((s) => (s.has(k) ? new Set([...s].filter((x) => x !== k)) : new Set([...s, k])));
  const chosen = rows.filter((r) => picked.has(key(r)));

  const exportFile = async () => {
    setBusy(true);
    setErr(null);
    try {
      const b = await api<Blob>('/reports/einvoice/export', { method: 'POST', blob: true, body: { items: chosen.map((r) => ({ kind: r.kind, id: r.id })) } });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(b);
      a.download = `hoa-don-dien-tu-${today}.xlsx`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
    } catch (e) {
      setErr(e as ApiError);
    } finally {
      setBusy(false);
    }
  };

  const importFile = async (f: File | undefined) => {
    if (!f) return;
    setBusy(true);
    setErr(null);
    setResult(null);
    try {
      const fd = new FormData();
      fd.append('file', f);
      const r = await api<{ rows: ImportRow[]; linked: number }>('/reports/einvoice/import', { method: 'POST', body: fd });
      setResult(r);
      setPicked(new Set());
      list.reload();
    } catch (e) {
      setErr(e as ApiError);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Page title="Hóa đơn điện tử">
      <Notice>
        Bước 1: chọn đơn, bấm <b>Tải file</b>, nhập file vào phần mềm hóa đơn điện tử rồi phát hành. Bước 2: xuất danh sách hóa đơn đã phát hành (có cột “Mã tham chiếu” và “Số hóa đơn”), bấm <b>Nhập số hóa đơn</b>.
      </Notice>
      {err && <ErrorBox error={err} />}
      <div className="row">
        <Field label="Từ ngày">
          <Input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
        </Field>
        <Field label="Đến ngày">
          <Input type="date" value={to} min={from} max={today} onChange={(e) => setTo(e.target.value)} />
        </Field>
        <label className="radio-list">
          <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> Cả đơn khách không lấy hóa đơn
        </label>
      </div>
      {list.loading ? (
        <Loading />
      ) : list.error ? (
        <ErrorBox error={list.error} />
      ) : (
        <DataTable
          rows={rows}
          rowKey={key}
          onRow={(r) => toggle(key(r))}
          columns={[
            { key: 'p', label: 'Chọn', render: (r) => <input type="checkbox" aria-label={`Chọn ${r.no}`} checked={picked.has(key(r))} onChange={() => toggle(key(r))} onClick={(e) => e.stopPropagation()} /> },
            { key: 'no', label: 'Mã', render: (r) => r.no },
            { key: 'k', label: 'Loại', render: (r) => (r.kind === 'goods' ? 'Bán đồ' : r.kind === 'workshop' ? 'Sửa chữa' : `Điều chỉnh giảm HĐ ${r.original ?? ''}`) },
            { key: 'at', label: 'Giờ', render: (r) => fmtDateTime(r.at) },
            { key: 'c', label: 'Khách', render: (r) => (r.customer ?? 'Khách lẻ') + (r.taxCode ? ` (MST ${r.taxCode})` : '') },
            { key: 't', label: 'Tổng tiền', align: 'right', render: (r) => fmtMoney(r.total) },
          ]}
        />
      )}
      <div className="row">
        <Button disabled={!chosen.length} busy={busy} onClick={() => void exportFile()}>
          <Download size={18} strokeWidth={1.75} aria-hidden /> Tải file ({chosen.length} đơn)
        </Button>
        <Button kind="ghost" onClick={() => setPicked(new Set(rows.map(key)))} disabled={!rows.length}>
          Chọn hết
        </Button>
        {can('report.daily') && (
          <Button kind="ghost" onClick={() => void download('/reports/vat-listing', `bang-ke-ban-ra-${from}-${to}.xlsx`, { from, to, format: 'xlsx' }).catch((e) => setErr(e as ApiError))}>
            Bảng kê bán ra theo thuế suất
          </Button>
        )}
        {can('report.daily') && (
          <Button kind="ghost" onClick={() => void download('/reports/month-close', `doi-chieu-${from.slice(0, 7)}.xlsx`, { month: from.slice(0, 7), format: 'xlsx' }).catch((e) => setErr(e as ApiError))}>
            Đối chiếu cuối tháng
          </Button>
        )}
        <label className="btn btn-secondary">
          <Upload size={18} strokeWidth={1.75} aria-hidden /> Nhập số hóa đơn
          <input type="file" accept=".xlsx" hidden aria-label="File hóa đơn đã phát hành" onChange={(e) => void importFile(e.target.files?.[0])} />
        </label>
      </div>
      {result && (
        <>
          <Notice tone={result.linked ? 'ok' : 'warn'}>Đã ghi số hóa đơn cho {result.linked} đơn.</Notice>
          <DataTable
            rows={result.rows}
            rowKey={(r) => r.ref}
            columns={[
              { key: 'r', label: 'Mã tham chiếu', render: (r) => r.ref },
              { key: 'n', label: 'Số hóa đơn', render: (r) => r.invoiceNo },
              { key: 's', label: 'Kết quả', render: (r) => <span className={r.status === 'linked' || r.status === 'same' ? undefined : 'error'}>{STATUS[r.status]}</span> },
              { key: 'm', label: 'Ghi chú', render: (r) => r.message ?? '' },
            ]}
          />
        </>
      )}
    </Page>
  );
}
