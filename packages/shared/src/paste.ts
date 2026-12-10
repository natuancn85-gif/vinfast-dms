/**
 * Bảng dán (05: `PasteTable`): người dùng bôi đen bảng trên DMS, chép, dán vào PM. Trình duyệt chép bảng HTML thành
 * các dòng cách nhau bằng xuống dòng, ô cách nhau bằng Tab. Dòng tiêu đề nhận theo tên cột (không theo vị trí).
 */
export interface PasteTable {
  headers: string[];
  rows: { rowNo: number; cells: Record<string, string> }[];
}

const clean = (s: string) => s.replace(/ /g, ' ').replace(/\s+/g, ' ').trim();
const key = (s: string) => clean(s).normalize('NFC').toLowerCase();

/**
 * `want`: khóa → các tên cột chấp nhận. Dòng tiêu đề là dòng đầu tiên có đủ các cột `required`.
 * Trả về ô theo khóa; dòng trống bỏ qua. Không tìm được tiêu đề → null.
 */
export function parsePasteTable<K extends string>(text: string, want: Record<K, string[]>, required: NoInfer<K>[]): { rows: { rowNo: number; cells: Partial<Record<K, string>> }[]; missing: K[] } | null {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const aliases = Object.entries(want).map(([k, names]) => [k as K, (names as string[]).map(key)] as const);
  for (let h = 0; h < Math.min(lines.length, 30); h++) {
    const cols = lines[h]!.split('\t').map(key);
    const pos = new Map<K, number>();
    for (const [k, names] of aliases) {
      const i = cols.findIndex((c) => names.includes(c));
      if (i >= 0) pos.set(k, i);
    }
    if (!required.every((k) => pos.has(k))) continue;
    const rows: { rowNo: number; cells: Partial<Record<K, string>> }[] = [];
    for (let r = h + 1; r < lines.length; r++) {
      const cells = lines[r]!.split('\t');
      if (!cells.some((c) => clean(c))) continue;
      const out: Partial<Record<K, string>> = {};
      for (const [k, i] of pos) {
        const v = clean(cells[i] ?? '');
        if (v) out[k] = v;
      }
      rows.push({ rowNo: r + 1, cells: out });
    }
    return { rows, missing: aliases.map(([k]) => k).filter((k) => !pos.has(k)) };
  }
  return null;
}

/** Số tiền kiểu Việt Nam "1.234.567" / "1,234,567" / "-1.000" / "(1.000)" → chuỗi số nguyên đồng; không đọc được → null. */
export function parseVnMoney(s: string | undefined): string | null {
  if (!s) return null;
  // W44 vòng 1 (Gemini): bỏ ký hiệu tiền chỉ ở ĐẦU / CUỐI ("1.000đ", "VND 1.000"); "1000đ500" là ô hỏng → không đọc, không ghép thành 1000500.
  let t = s.replace(/\s/g, '').replace(/^(?:₫|đ|VND)+|(?:₫|đ|VND)+$/gi, '');
  let neg = false;
  if (/^\(.*\)$/.test(t)) {
    neg = true;
    t = t.slice(1, -1);
  }
  if (t.startsWith('-')) {
    neg = !neg;
    t = t.slice(1);
  }
  // Có cả '.' và ',': dấu sau cùng là thập phân, phần lẻ phải toàn 0 ("1.500.000,00"); không coi ",000" là nhóm nghìn (W10b).
  if (t.includes('.') && t.includes(',')) {
    const dec = t.lastIndexOf('.') > t.lastIndexOf(',') ? '.' : ',';
    const i = t.lastIndexOf(dec);
    if (!/^0+$/.test(t.slice(i + 1))) return null;
    t = t.slice(0, i);
    if (t.includes(dec)) return null;
  }
  if (!/^\d{1,3}(\.\d{3})*$|^\d{1,3}(,\d{3})*$|^\d+$/.test(t)) return null;
  const n = t.replace(/[.,]/g, '').replace(/^0+(?=\d)/, '');
  return neg && n !== '0' ? '-' + n : n;
}
