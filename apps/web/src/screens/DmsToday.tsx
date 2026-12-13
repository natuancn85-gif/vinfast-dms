/**
 * Việc DMS hôm nay (T02 / QT-00): thả file vừa bấm Xuất dữ liệu trên DMS. Nhận nhiều file một lần,
 * báo file nào nhận rồi, file nào thiếu cột, dòng nào lỗi. Dưới là các file đã thả gần đây.
 */
import { vi, vnDay } from '@vin/shared';
import { useRef, useState } from 'react';
import { Button, DataTable, ErrorBox, Loading, Notice, Page } from '../components/ui';
import { api, ApiError } from '../lib/api';
import { fmtDateTime } from '../lib/format';
import { useApi } from '../lib/use-api';

interface Summary {
  batchId: string;
  duplicate: boolean;
  dmsScreen: string | null;
  screen: string | null;
  rowCount: number;
  errorRows: { rowNo: number; errors: { field: string; message: string }[] }[];
  unknownColumns: string[];
  linked: number;
  alerts: { code: string; message: string }[];
  notices?: string[];
}
interface Recent {
  items: { id: string; screen: string | null; dmsScreen: string | null; fileName: string; status: string; rowCount: number; errorRowCount: number; createdAt: string }[];
  screens: { code: string; dmsScreen: string; schedule: string[] }[];
}
type Result = { name: string; ok: true; s: Summary } | { name: string; ok: false; error: string };

const SCHEDULE: Record<string, string> = { morning: 'Mỗi sáng', monday: 'Thứ Hai', monthly: 'Đầu tháng', on_arrival: 'Khi hàng về' };

export function DmsToday() {
  const recent = useApi<Recent>('/dms-imports');
  const [results, setResults] = useState<Result[]>([]);
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const send = async (files: FileList | File[]) => {
    setBusy(true);
    setResults([]);
    const out: Result[] = [];
    for (const f of Array.from(files)) {
      const fd = new FormData();
      fd.append('file', f, f.name);
      // W45 (kiểm tra vòng 5, lỗi 6): gửi kèm giờ sửa cuối của file để máy chủ nhận ra file cũ thả sau file mới.
      if (f.lastModified) fd.append('fileModifiedAt', String(f.lastModified));
      try {
        let s: Summary | undefined;
        // W21: file không có Mã đại lý thay cả bản DMS của chi nhánh → hỏi lại. W45: file cũ hơn file đã thả → hỏi lại.
        const asks: Record<string, string> = { DMS_BRANCH_CONFIRM: 'confirmBranch', DMS_FILE_OLDER: 'confirmOlder' };
        for (let turn = 0; s === undefined; turn++) {
          try {
            s = await api<Summary>('/dms-imports', { body: fd });
          } catch (e) {
            const field = e instanceof ApiError && e.code ? asks[e.code] : undefined;
            if (!field || turn >= 2 || fd.has(field) || !window.confirm((e as ApiError).message)) throw e;
            fd.append(field, '1');
          }
        }
        out.push({ name: f.name, ok: true, s });
      } catch (e) {
        out.push({ name: f.name, ok: false, error: e instanceof ApiError ? e.message : String(e) });
      }
      setResults([...out]);
    }
    setBusy(false);
    recent.reload();
  };

  // W20: "hôm nay" theo giờ Việt Nam, không theo múi giờ của máy.
  const todayDone = new Set((recent.data?.items ?? []).filter((i) => vnDay(new Date(i.createdAt)) === vnDay(new Date())).map((i) => i.screen));

  return (
    <Page title={vi.dmsImport.title}>
      <div
        className={`drop${over ? ' drop-over' : ''}`}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          if (e.dataTransfer.files.length) void send(e.dataTransfer.files);
        }}
      >
        <p>{vi.dmsImport.dropHere}</p>
        <Button kind="secondary" busy={busy} onClick={() => inputRef.current?.click()}>
          Chọn file
        </Button>
        <input
          ref={inputRef}
          type="file"
          multiple
          hidden
          accept=".xlsx,.xls"
          onChange={(e) => {
            if (e.target.files?.length) void send(e.target.files);
            e.target.value = '';
          }}
        />
      </div>

      {results.map((r) => (
        <div key={r.name} className={`box ${r.ok ? (r.s.duplicate ? 'box-info' : r.s.errorRows.length || r.s.unknownColumns.length ? 'box-warn' : 'box-ok') : 'box-error'}`}>
          <strong>{r.name}</strong>
          {r.ok ? (
            <span>
              {' '}
              — {r.s.duplicate ? vi.dmsImport.duplicate : `${vi.dmsImport.imported}: ${r.s.dmsScreen ?? r.s.screen}, ${r.s.rowCount} ${vi.dmsImport.rows}`}
              {r.s.linked > 0 && `, tự gắn mã DMS cho ${r.s.linked} chứng từ`}
              {r.s.errorRows.length > 0 && (
                <span className="error"> · {r.s.errorRows.length} dòng lỗi (dòng {r.s.errorRows.slice(0, 5).map((x) => x.rowNo).join(', ')}…)</span>
              )}
              {r.s.alerts.length > 0 && <span> · {r.s.alerts.length} cảnh báo mới trên Bảng lệch</span>}
              {/* W23: cột lạ (VinFast đổi mẫu) và từng dòng lỗi kèm lý do, không chỉ 5 số dòng. */}
              {(r.s.notices ?? []).map((n) => (
                <div key={n} className="error small">{n}</div>
              ))}
              {r.s.unknownColumns.length > 0 && <div className="error small">Cột lạ, PM chưa đọc (VinFast có thể đã đổi mẫu file): {r.s.unknownColumns.join(', ')}</div>}
              {r.s.errorRows.length > 0 && (
                <details>
                  <summary className="small">Xem {r.s.errorRows.length} dòng lỗi</summary>
                  <ul className="small">
                    {r.s.errorRows.map((x) => (
                      <li key={x.rowNo}>
                        Dòng {x.rowNo}: {x.errors.map((e) => `${e.field}: ${e.message}`).join('; ')}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </span>
          ) : (
            <span> — {r.error}</span>
          )}
        </div>
      ))}

      <h2>Hôm nay cần thả</h2>
      {recent.loading && !recent.data ? (
        <Loading />
      ) : (
        <ul className="checklist">
          {(recent.data?.screens ?? [])
            .filter((s) => s.schedule.includes('morning'))
            .map((s) => (
              <li key={s.code} className={todayDone.has(s.code) ? 'done' : undefined}>
                {todayDone.has(s.code) ? '✓ ' : '○ '}
                {s.dmsScreen}
              </li>
            ))}
        </ul>
      )}
      <p className="muted small">
        Lịch khác:{' '}
        {(recent.data?.screens ?? [])
          .filter((s) => !s.schedule.includes('morning'))
          .map((s) => `${s.dmsScreen} (${s.schedule.map((x) => SCHEDULE[x] ?? x).join(', ')})`)
          .join(' · ')}
      </p>

      <h2>File đã thả gần đây</h2>
      <ErrorBox error={recent.error} onRetry={recent.reload} />
      {recent.data && (
        <DataTable
          rows={recent.data.items}
          rowKey={(r) => r.id}
          columns={[
            { key: 't', label: 'Lúc', render: (r) => fmtDateTime(r.createdAt) },
            { key: 's', label: 'Màn hình DMS', render: (r) => r.dmsScreen ?? '—' },
            { key: 'f', label: 'Tên file', render: (r) => r.fileName },
            { key: 'n', label: 'Số dòng', align: 'right', render: (r) => r.rowCount },
            { key: 'e', label: 'Dòng lỗi', align: 'right', render: (r) => (r.errorRowCount ? <span className="error">{r.errorRowCount}</span> : 0) },
          ]}
        />
      )}
      {!recent.data && !recent.loading && !recent.error && <Notice>{vi.common.empty}</Notice>}
    </Page>
  );
}
