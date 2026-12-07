/**
 * T13 (QT-12) — luật thuần đối soát công nợ VinFast. Không đọc DB.
 *
 * Chiều số: theo VinFast (bảng "Đối soát công nợ phải thu" của VinFast): Nợ − Có, dương = đại lý nợ VinFast.
 * Sổ PM: số tiền dòng sổ dương = Nợ, âm = Có ⇒ cùng chiều VinFast là −(tổng dòng sổ trên ap_vf, ar_vf_*).
 *
 * TỰ ĐẶT (chờ file T13, 04 và bảng dán thật): tên cột bảng đối soát, ngưỡng ngày, cách chia nhóm (Xe máy điện / Phụ tùng / Khác).
 */
import { Decimal, parsePasteTable, parseVnMoney } from '@vin/shared';

export const RECON_THRESHOLDS = {
  /** Đã dán bảng mà chưa trả lời trên DMS quá số ngày này → RECON_DUE. */
  answerDays: 3,
};
export const RECON_ALERTS = ['RECON_DUE', 'RECON_RECHECK', 'RECON_VF_ONLY'] as const;

export const RECON_COLUMNS = {
  ref: ['Số chứng từ', 'Mã chứng từ', 'Số CT', 'Số tham chiếu', 'Mã tham chiếu'],
  date: ['Ngày chứng từ', 'Ngày CT', 'Ngày'],
  description: ['Diễn giải', 'Nội dung', 'Mô tả'],
  debit: ['Phát sinh nợ', 'Nợ', 'Số tiền nợ', 'PS Nợ'],
  credit: ['Phát sinh có', 'Có', 'Số tiền có', 'PS Có'],
  amount: ['Số tiền', 'Giá trị'],
};

export interface VfLine {
  rowNo: number;
  ref: string;
  date: string | null;
  description: string | null;
  net: Decimal;
}

export class ReconPasteError extends Error {
  constructor(
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

/** Đọc bảng dán. Cần cột Số chứng từ và (Nợ + Có) hoặc Số tiền. Dòng tổng / không số chứng từ bỏ qua. */
export function parseReconPaste(text: string): { lines: VfLine[]; errors: { rowNo: number; message: string }[] } {
  const t = parsePasteTable(text, RECON_COLUMNS, ['ref']);
  if (!t) throw new ReconPasteError('RECON_PASTE_NO_HEADER', 'Không thấy dòng tiêu đề có cột "Số chứng từ". Bôi đen cả dòng tiêu đề khi chép.');
  const hasDC = !t.missing.includes('debit') || !t.missing.includes('credit');
  if (!hasDC && t.missing.includes('amount')) throw new ReconPasteError('RECON_PASTE_NO_AMOUNT', 'Bảng dán thiếu cột Phát sinh nợ / Phát sinh có (hoặc Số tiền).');
  const lines: VfLine[] = [];
  const errors: { rowNo: number; message: string }[] = [];
  for (const r of t.rows) {
    const ref = r.cells.ref;
    if (!ref || /^(tổng|cộng|tổng cộng)/i.test(ref)) continue;
    let net: string | null;
    if (hasDC) {
      const d = r.cells.debit ? parseVnMoney(r.cells.debit) : '0';
      const c = r.cells.credit ? parseVnMoney(r.cells.credit) : '0';
      net = d === null || c === null ? null : new Decimal(d).minus(c).toFixed(0);
    } else net = parseVnMoney(r.cells.amount);
    if (net === null) {
      errors.push({ rowNo: r.rowNo, message: `Dòng ${r.rowNo} (${ref}): số tiền không đọc được.` });
      continue;
    }
    lines.push({ rowNo: r.rowNo, ref, date: r.cells.date ?? null, description: r.cells.description ?? null, net: new Decimal(net) });
  }
  if (!lines.length && !errors.length) throw new ReconPasteError('RECON_PASTE_EMPTY', 'Bảng dán không có dòng nào.');
  return { lines, errors };
}

/** Một khoản trên sổ PM: khóa (Mã DMS hoặc số chứng từ PM), các mã con (DO gộp "DO1,DO2"), số cùng chiều VinFast. */
export interface PmItem {
  key: string;
  refs: string[];
  net: Decimal;
  inPeriod: boolean;
  group: 'vehicle' | 'parts' | 'other';
  docNos: string[];
}

export interface ReconLine {
  rowNo: number;
  ref: string;
  vfDate: string | null;
  description: string | null;
  vfNet: Decimal | null;
  pmNet: Decimal | null;
  result: 'match' | 'diff' | 'vf_only' | 'pm_only';
  reason: string | null;
}

const fmt = (d: Decimal) => d.toFixed(0).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
const norm = (s: string) => s.trim().toUpperCase();

/**
 * So từng dòng VinFast với sổ PM theo mã. Nhiều dòng VinFast cùng một khoản PM (DO gộp) thì so tổng.
 * Khoản PM phát sinh trong kỳ, cùng nhóm, VinFast không có → `pm_only` (để trả lời "VinFast chưa ghi").
 */
export function reconcile(vf: VfLine[], pm: PmItem[], group: PmItem['group']): { lines: ReconLine[]; agreeAll: boolean; vfTotal: Decimal; pmTotal: Decimal } {
  const byRef = new Map<string, PmItem>();
  // W21: chỉ khớp khoản cùng nhóm đang đối chiếu (một lần chuyển khoản có thể có phần xe và phần phụ tùng).
  for (const it of pm) if (it.group === group || it.group === 'other') for (const r of [it.key, ...it.refs]) if (it.group === group || !byRef.has(norm(r))) byRef.set(norm(r), it);
  const anyRef = new Map<string, PmItem>();
  for (const it of pm) for (const r of [it.key, ...it.refs]) if (!anyRef.has(norm(r))) anyRef.set(norm(r), it);
  const groups = new Map<PmItem, { item: PmItem; rows: VfLine[] }>();
  const lines: ReconLine[] = [];
  for (const v of vf) {
    const it = byRef.get(norm(v.ref)) ?? anyRef.get(norm(v.ref));
    if (!it) {
      lines.push({ rowNo: v.rowNo, ref: v.ref, vfDate: v.date, description: v.description, vfNet: v.net, pmNet: null, result: 'vf_only', reason: 'Sổ đại lý không có chứng từ này' });
      continue;
    }
    const g = groups.get(it) ?? { item: it, rows: [] };
    g.rows.push(v);
    groups.set(it, g);
  }
  for (const { item, rows } of groups.values()) {
    const sum = rows.reduce((s, r) => s.plus(r.net), new Decimal(0));
    const ok = sum.eq(item.net);
    rows.forEach((r, i) =>
      lines.push({
        rowNo: r.rowNo,
        ref: r.ref,
        vfDate: r.date,
        description: r.description,
        vfNet: r.net,
        pmNet: i === 0 ? item.net : null,
        result: ok ? 'match' : 'diff',
        reason: ok ? null : `Theo sổ đại lý ${fmt(item.net)}${rows.length > 1 ? ` (gộp ${rows.length} dòng VinFast)` : ''}, VinFast ${fmt(sum)}, lệch ${fmt(sum.minus(item.net))} (chứng từ PM ${item.docNos.join(', ')})`,
      }),
    );
  }
  const seen = new Set(groups.keys());
  for (const it of pm) {
    if (seen.has(it) || !it.inPeriod || it.group !== group || it.net.isZero()) continue;
    lines.push({ rowNo: 0, ref: it.key, vfDate: null, description: null, vfNet: null, pmNet: it.net, result: 'pm_only', reason: `Đại lý đã ghi ${fmt(it.net)} (chứng từ PM ${it.docNos.join(', ')}), VinFast chưa có` });
  }
  lines.sort((a, b) => (a.rowNo || 1e9) - (b.rowNo || 1e9) || a.ref.localeCompare(b.ref));
  const vfTotal = vf.reduce((s, r) => s.plus(r.net), new Decimal(0));
  const pmTotal = lines.reduce((s, l) => s.plus(l.pmNet ?? 0), new Decimal(0));
  return { lines, agreeAll: lines.every((l) => l.result === 'match'), vfTotal, pmTotal };
}

/** Câu trả lời soạn sẵn để dán vào DMS (Đồng ý / Không đồng ý + số theo sổ + lý do). */
export function draftAnswer(r: { lines: ReconLine[]; agreeAll: boolean; vfTotal: Decimal; pmTotal: Decimal }): string {
  if (r.agreeAll) return `Đồng ý. Số theo sổ đại lý: ${fmt(r.pmTotal)}.`;
  const bad = r.lines.filter((l) => l.result !== 'match');
  const rows = bad.slice(0, 30).map((l) => `- ${l.ref}: ${l.reason}`);
  if (bad.length > 30) rows.push(`- ... và ${bad.length - 30} dòng khác`);
  return [`Không đồng ý. Số theo sổ đại lý: ${fmt(r.pmTotal)}; VinFast: ${fmt(r.vfTotal)}.`, ...rows].join('\n');
}
