import ExcelJS from 'exceljs';
import { code, dateTime, headerKey, isBlank, money, NormalizeError, phone, qty, status, text, vin, type Cell } from './normalize.js';
import { SCREENS, type FieldSpec, type ScreenDef } from './screens.js';
import { assertXlsxSafe, XlsxUnsafeError } from './xlsx-guard.js';

/** Chữ đầu của dòng tổng cuối bảng. */
// W44 vòng 6 (Gemini): cả ô phải là nhãn tổng (có thể kèm số): "Cộng tác viên A", "Tổng kho 1" là dòng thật, không bỏ.
const TOTAL_ROW = /^(t[oổ]ng( c[oộ]ng| s[oố])?|c[oộ]ng)\s*:?\s*[\d.,\s]*(xe|d[oò]ng|m[uụ]c)?\s*$/iu;

export type Grid = Cell[][];

export interface RowError {
  field: string;
  message: string;
}

export interface ParsedRow {
  /** Số dòng trong file Excel (bắt đầu từ 1), để người dùng tìm lại. */
  rowNo: number;
  data: Record<string, unknown>;
  /** Dữ liệu gốc theo tên cột trong file, lưu lại để tra khi có lệch. */
  raw: Record<string, Cell>;
  errors: RowError[];
}

export interface ParseResult {
  screen: ScreenDef;
  headerRowNo: number;
  /** Mã đại lý đọc được (từ cột hoặc tên file). */
  dealerCode: string | null;
  rows: ParsedRow[];
  /** Cột bắt buộc không thấy trong file. */
  missingRequired: string[];
  /** Cột có trong file mà phần mềm chưa dùng (để biết VinFast thêm cột). */
  unknownColumns: string[];
}

export class DetectError extends Error {
  constructor(
    message: string,
    readonly candidates: { code: string; score: number }[] = [],
  ) {
    super(message);
    this.name = 'DetectError';
  }
}

const HEADER_SCAN_ROWS = 20;

interface HeaderMatch {
  screen: ScreenDef;
  headerRowIdx: number;
  score: number;
}

function signatureScore(screen: ScreenDef, keys: Set<string>): number {
  const hit = screen.signature.filter((k) => {
    const spec = screen.fields.find((f) => f.key === k);
    return (spec?.headers ?? []).some((h) => keys.has(headerKey(h)));
  }).length;
  return hit / screen.signature.length;
}

/** Tìm dòng tiêu đề và màn hình DMS khớp nhất. File DMS có thể có vài dòng tiêu đề, bộ lọc ở trên. */
export function detect(grid: Grid, only?: string): HeaderMatch {
  const screens = only ? SCREENS.filter((s) => s.code === only) : SCREENS;
  let best: HeaderMatch | null = null;
  const all: { code: string; score: number }[] = [];
  for (let r = 0; r < Math.min(grid.length, HEADER_SCAN_ROWS); r++) {
    const keys = new Set((grid[r] ?? []).map(headerKey).filter(Boolean));
    if (keys.size < 2) continue;
    for (const s of screens) {
      const score = signatureScore(s, keys);
      // Hòa điểm: ưu tiên màn hình có chữ ký dài hơn (đặc trưng hơn).
      if (!best || score > best.score || (score === best.score && s.signature.length > best.screen.signature.length)) {
        best = { screen: s, headerRowIdx: r, score };
      }
      const prev = all.find((a) => a.code === s.code);
      if (!prev) all.push({ code: s.code, score });
      else prev.score = Math.max(prev.score, score);
    }
  }
  if (!best || best.score < 1) {
    all.sort((a, b) => b.score - a.score);
    throw new DetectError(
      'Không nhận ra file này là màn hình DMS nào. Hãy kiểm tra đã bấm Xuất dữ liệu đúng màn hình.',
      all.slice(0, 3),
    );
  }
  return best;
}

function convert(spec: FieldSpec, v: Cell): unknown {
  switch (spec.kind) {
    case 'text':
      return text(v);
    case 'status':
      return status(v);
    case 'code':
      return code(v, spec.headers[0]);
    case 'vin':
      return vin(v, spec.headers[0]);
    case 'phone':
      return phone(v);
    case 'money':
      return money(v, spec.headers[0]);
    case 'qty':
      return qty(v, spec.headers[0]);
    case 'date':
      return dateTime(v, spec.headers[0]);
  }
}

const DEALER_IN_NAME = /(?:^|[^A-Z0-9])(N\d{5})(?!\d)/i;

export function parseGrid(grid: Grid, opts: { fileName?: string; screen?: string } = {}): ParseResult {
  const { screen, headerRowIdx } = detect(grid, opts.screen);
  const headerRow = grid[headerRowIdx] ?? [];
  const colByKey = new Map<string, number>();
  headerRow.forEach((h, i) => {
    const k = headerKey(h);
    if (k && !colByKey.has(k)) colByKey.set(k, i);
  });

  const fieldCol = new Map<string, number>();
  const used = new Set<number>();
  for (const f of screen.fields) {
    for (const h of f.headers) {
      const c = colByKey.get(headerKey(h));
      if (c !== undefined && !used.has(c)) {
        fieldCol.set(f.key, c);
        used.add(c);
        break;
      }
    }
  }
  const missingRequired = screen.fields.filter((f) => f.required && !fieldCol.has(f.key)).map((f) => f.headers[0]!);
  const unknownColumns = headerRow
    .map((h, i) => (!used.has(i) && !isBlank(h) ? String(h).trim() : null))
    .filter((x): x is string => x !== null && headerKey(x) !== 'stt');

  const rows: ParsedRow[] = [];
  for (let r = headerRowIdx + 1; r < grid.length; r++) {
    const line = grid[r] ?? [];
    if (line.every(isBlank)) continue;
    const data: Record<string, unknown> = {};
    const raw: Record<string, Cell> = {};
    const errors: RowError[] = [];
    headerRow.forEach((h, i) => {
      if (!isBlank(h) && !isBlank(line[i])) raw[String(h).trim()] = line[i];
    });
    for (const f of screen.fields) {
      const c = fieldCol.get(f.key);
      const v = c === undefined ? undefined : line[c];
      try {
        data[f.key] = convert(f, v);
      } catch (e) {
        if (e instanceof NormalizeError) {
          errors.push({ field: f.headers[0]!, message: e.message });
          data[f.key] = null;
        } else throw e;
      }
      if (f.required && data[f.key] == null && !errors.some((x) => x.field === f.headers[0])) {
        errors.push({ field: f.headers[0]!, message: `Thiếu ${f.headers[0]}` });
      }
    }
    // Dòng tổng cuối bảng thì bỏ: "Tổng cộng", "Tổng: 15", "Tổng số", "Cộng"… (W10b). Chỉ bỏ khi dòng thiếu cột bắt buộc,
    // để một dòng thật có tên bắt đầu bằng "Tổng…" vẫn được đọc.
    const firstText = line.find((x) => !isBlank(x));
    if (typeof firstText === 'string' && TOTAL_ROW.test(firstText.trim()) && (errors.length > 0 || /^t[oổ]ng( c[oộ]ng)?$/i.test(firstText.trim()))) continue;
    rows.push({ rowNo: r + 1, data, raw, errors });
  }

  const dealerFromCol = rows.map((x) => x.data.dealerCode).find((x): x is string => typeof x === 'string');
  const dealerFromName = opts.fileName?.match(DEALER_IN_NAME)?.[1]?.toUpperCase() ?? null;

  return {
    screen,
    headerRowNo: headerRowIdx + 1,
    dealerCode: dealerFromCol ?? dealerFromName,
    rows,
    missingRequired,
    unknownColumns,
  };
}

/** Đọc sheet đầu tiên có dữ liệu của file .xlsx thành bảng ô. */
export async function readXlsx(buf: ArrayBuffer | Uint8Array): Promise<Grid> {
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  assertXlsxSafe(u8);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(u8 as unknown as ArrayBuffer);
  const ws = wb.worksheets.find((w) => w.actualRowCount > 0);
  if (!ws) return [];
  const grid: Grid = [];
  ws.eachRow({ includeEmpty: true }, (row, rowNo) => {
    const line: Cell[] = [];
    row.eachCell({ includeEmpty: true }, (cell, colNo) => {
      line[colNo - 1] = cellValue(cell.value);
    });
    grid[rowNo - 1] = line;
  });
  for (let i = 0; i < grid.length; i++) grid[i] ??= [];
  return grid;
}

function cellValue(v: ExcelJS.CellValue): Cell {
  if (v === null || v === undefined) return null;
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' || v instanceof Date) return v;
  if (typeof v === 'object') {
    if ('richText' in v) return v.richText.map((t) => t.text).join('');
    if ('result' in v) return cellValue(v.result as ExcelJS.CellValue);
    if ('text' in v) return String(v.text);
    if ('error' in v) return null;
  }
  return String(v);
}

/** Đọc file DMS (.xlsx hoặc .csv) và nhận diện màn hình. */
export async function parseDmsFile(fileName: string, buf: Uint8Array, opts: { screen?: string } = {}): Promise<ParseResult> {
  const grid = /\.csv$/i.test(fileName) ? parseCsv(decodeCsv(buf)) : await readXlsx(buf);
  return parseGrid(grid, { fileName, screen: opts.screen });
}

/** W44 vòng 2 (Gemini): CSV phải là UTF-8; mã khác (Windows-1258, TCVN3) thì báo, không để tiếng Việt hỏng âm thầm thành "�". */
function decodeCsv(buf: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    throw new XlsxUnsafeError('File CSV không phải mã UTF-8: mở bằng Excel, lưu lại kiểu "CSV UTF-8" rồi thả lại.');
  }
}

/** CSV đơn giản (có ngoặc kép). Dùng cho file dán bảng hoặc xuất CSV. */
export function parseCsv(s: string): Grid {
  const out: Grid = [];
  let row: Cell[] = [];
  let cur = '';
  let q = false;
  // W44 vòng 1 (Gemini): dòng đầu có thể là dòng tiêu đề báo cáo không có dấu tách → dò trên vài dòng đầu có chữ.
  const head = s.split('\n').filter((x) => x.trim()).slice(0, 5);
  // W44 vòng 4 (Gemini): Excel máy Windows vùng Việt Nam lưu CSV ngăn bằng dấu chấm phẩy.
  const count = (c: string) => head.reduce((n, x) => n + x.split(c).length - 1, 0);
  const sep = head.some((x) => x.includes('\t')) ? '\t' : count(';') > count(',') ? ';' : ',';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!;
    if (q) {
      if (ch === '"' && s[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') q = false;
      else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === sep) {
      row.push(cur);
      cur = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++;
      row.push(cur);
      out.push(row);
      row = [];
      cur = '';
    } else cur += ch;
  }
  if (cur !== '' || row.length) {
    row.push(cur);
    out.push(row);
  }
  return out;
}
