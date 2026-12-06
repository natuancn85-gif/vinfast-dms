/** Ô dán bảng chép từ màn hình DMS không có nút xuất (05 mục 4, T02). Đọc theo tên cột, báo cột thiếu. */
import { parsePasteTable, vi } from '@vin/shared';
import { useState } from 'react';

export interface PasteResult<K extends string> {
  text: string;
  rows: { rowNo: number; cells: Partial<Record<K, string>> }[];
  missing: K[];
}

export function PasteTable<K extends string>({
  want,
  required,
  onParsed,
  placeholder,
  hint,
}: {
  want: Record<K, string[]>;
  required: NoInfer<K>[];
  onParsed: (r: PasteResult<K> | null) => void;
  placeholder?: string;
  /** Câu hướng dẫn thay câu mặc định (dán từ DMS). */
  hint?: string;
}) {
  const [text, setText] = useState('');
  const [info, setInfo] = useState<{ ok: boolean; msg: string } | null>(null);

  const read = (t: string) => {
    setText(t);
    if (!t.trim()) {
      setInfo(null);
      onParsed(null);
      return;
    }
    const r = parsePasteTable<K>(t, want, required);
    if (!r) {
      setInfo({ ok: false, msg: vi.paste.notTable });
      onParsed(null);
      return;
    }
    const miss = r.missing.length ? ` · ${vi.paste.missing}: ${r.missing.map((k) => want[k][0]).join(', ')}` : '';
    setInfo({ ok: true, msg: `${r.rows.length} ${vi.paste.rows}${miss}` });
    onParsed({ text: t, rows: r.rows, missing: r.missing });
  };

  return (
    <div className="paste-table">
      <p className="muted">{hint ?? vi.paste.hint}</p>
      <textarea className="input mono" rows={8} value={text} placeholder={placeholder} onChange={(e) => read(e.target.value)} aria-label="Dán bảng" />
      {info && <p className={info.ok ? 'ok' : 'error'}>{info.msg}</p>}
    </div>
  );
}
