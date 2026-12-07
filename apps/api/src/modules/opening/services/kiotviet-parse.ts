/**
 * Đọc file xuất từ KiotViet (Hàng hóa → Xuất file; Khách hàng → Xuất file). BẢN TẠM: tên cột theo mẫu KiotViet phổ biến,
 * chưa so với file thật của anh (`verified: false`) — cột lạ bỏ qua, thiếu cột bắt buộc thì báo.
 */
import ExcelJS from 'exceljs';
import { assertXlsxSafe, headerKey, money, NormalizeError, phone, text, code, type Cell } from '@vin/dms';
import { Decimal } from '@vin/shared';

export const KIOTVIET_VERIFIED = false;

type Col = { key: string; aliases: string[]; required?: boolean };
const PARTS: Col[] = [
  { key: 'productCode', aliases: ['Mã hàng', 'Mã hàng hóa', 'Mã SP'], required: true },
  { key: 'name', aliases: ['Tên hàng', 'Tên hàng hóa'], required: true },
  { key: 'group', aliases: ['Nhóm hàng', 'Nhóm hàng(3 Cấp)', 'Nhóm hàng (3 cấp)'] },
  { key: 'barcode', aliases: ['Mã vạch'] },
  { key: 'retailPrice', aliases: ['Giá bán'] },
  { key: 'cost', aliases: ['Giá vốn'], required: true },
  { key: 'qty', aliases: ['Tồn kho', 'Tồn'], required: true },
];
const CUSTOMERS: Col[] = [
  { key: 'code', aliases: ['Mã khách hàng', 'Mã KH'] },
  { key: 'name', aliases: ['Tên khách hàng', 'Tên KH'], required: true },
  { key: 'phone', aliases: ['Điện thoại', 'Số điện thoại'] },
  { key: 'address', aliases: ['Địa chỉ'] },
  { key: 'taxCode', aliases: ['Mã số thuế'] },
  { key: 'debt', aliases: ['Nợ cần thu hiện tại', 'Nợ hiện tại', 'Tổng nợ'] },
];

export interface PartRow {
  rowNo: number;
  productCode: string;
  name: string;
  kind: 'part' | 'accessory' | 'external';
  barcode: string | null;
  retailPrice: string | null;
  cost: string;
  qty: string;
}
export interface CustomerRow {
  rowNo: number;
  code: string | null;
  name: string;
  phone: string | null;
  address: string | null;
  taxCode: string | null;
  debt: string;
}
export interface ParseResult<T> {
  rows: T[];
  errors: { rowNo: number; message: string }[];
  missing: string[];
  unknownColumns: string[];
  /** W19: SĐT sai dạng (khách vẫn nhập, không có SĐT) — báo ở bản xem trước. */
  badPhones?: { rowNo: number; name: string; phone: string }[];
}

export class KiotVietFileError extends Error {}

async function sheetRows(buf: Uint8Array): Promise<Cell[][]> {
  try {
    assertXlsxSafe(buf);
  } catch (e) {
    throw new KiotVietFileError((e as Error).message);
  }
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(Buffer.from(buf) as unknown as ArrayBuffer);
  } catch {
    throw new KiotVietFileError('Không đọc được file Excel (.xlsx).');
  }
  const ws = wb.worksheets[0];
  if (!ws) throw new KiotVietFileError('File không có trang tính.');
  const out: Cell[][] = [];
  ws.eachRow({ includeEmpty: true }, (row, n) => {
    const vals = (row.values as unknown[]).slice(1).map((v) => (v && typeof v === 'object' && !(v instanceof Date) ? ((v as { result?: Cell; text?: string }).result ?? (v as { text?: string }).text ?? null) : (v as Cell)));
    out[n - 1] = vals;
  });
  return out.map((r) => r ?? []);
}

function mapHeader(rows: Cell[][], cols: Col[]) {
  const want = new Map<string, string>();
  for (const c of cols) for (const a of [c.key, ...c.aliases]) want.set(headerKey(a), c.key);
  for (let i = 0; i < Math.min(rows.length, 10); i++) {
    const hits = rows[i]!.map((h) => want.get(headerKey(h)) ?? null);
    if (hits.filter(Boolean).length >= 2) {
      const idx = new Map<string, number>();
      hits.forEach((k, j) => k && !idx.has(k) && idx.set(k, j));
      const unknown = rows[i]!.filter((h, j) => !hits[j] && text(h)).map((h) => text(h)!);
      return { headerRow: i, idx, missing: cols.filter((c) => c.required && !idx.has(c.key)).map((c) => c.aliases[0]!), unknown };
    }
  }
  throw new KiotVietFileError('Không thấy dòng tiêu đề (Mã hàng, Tên hàng...). Có đúng file xuất từ KiotViet không?');
}

const kindOf = (group: string | null): PartRow['kind'] => {
  const g = (group ?? '').toLowerCase();
  if (/phụ kiện|phu kien/.test(g)) return 'accessory';
  if (/ngoài|ngoai|khác|khac/.test(g)) return 'external';
  return 'part';
};

function qtyOf(v: Cell): Decimal {
  if (v === null || v === undefined || v === '') return new Decimal(0);
  // W19: "1.5" là 1,5 (không phải 15). Chấm là dấu nghìn chỉ khi có dấu phẩy thập phân hoặc đúng nhóm 3 số ("1.500", "12.000.000").
  const s = typeof v === 'number' ? '' : String(v).trim().replace(/\s/g, '');
  const vn = s.includes(',') || /^-?\d{1,3}(\.\d{3})+$/.test(s);
  const n = typeof v === 'number' ? new Decimal(v) : new Decimal(vn ? s.replace(/\./g, '').replace(',', '.') : s);
  return n.toDecimalPlaces(3);
}

export async function parseParts(buf: Uint8Array): Promise<ParseResult<PartRow>> {
  const all = await sheetRows(buf);
  const h = mapHeader(all, PARTS);
  const res: ParseResult<PartRow> = { rows: [], errors: [], missing: h.missing, unknownColumns: h.unknown };
  if (h.missing.length) return res;
  const get = (r: Cell[], k: string) => (h.idx.has(k) ? r[h.idx.get(k)!] : null);
  const seen = new Set<string>();
  for (let i = h.headerRow + 1; i < all.length; i++) {
    const r = all[i]!;
    if (r.every((c) => c === null || c === undefined || c === '')) continue;
    const rowNo = i + 1;
    try {
      const productCode = code(get(r, 'productCode'), 'Mã hàng');
      if (!productCode) throw new NormalizeError('Mã hàng', null, 'thiếu Mã hàng');
      if (seen.has(productCode)) throw new NormalizeError('Mã hàng', productCode, `Mã ${productCode} lặp lại`);
      seen.add(productCode);
      const q = qtyOf(get(r, 'qty'));
      const cost = money(get(r, 'cost'), 'Giá vốn') ?? new Decimal(0);
      if (q.isNeg()) throw new NormalizeError('Tồn kho', q.toString(), `Mã ${productCode}: tồn âm ${q.toString()} — kiểm lại trên KiotViet trước khi chuyển`);
      if (cost.isNeg()) throw new NormalizeError('Giá vốn', cost.toString(), `Mã ${productCode}: giá vốn âm`);
      const price = money(get(r, 'retailPrice'), 'Giá bán');
      res.rows.push({
        rowNo,
        productCode,
        name: text(get(r, 'name')) ?? productCode,
        kind: kindOf(text(get(r, 'group'))),
        barcode: text(get(r, 'barcode')),
        retailPrice: price && price.gt(0) ? price.toFixed(0) : null,
        cost: cost.toFixed(0),
        qty: q.toString(),
      });
    } catch (e) {
      if (e instanceof NormalizeError) res.errors.push({ rowNo, message: e.message });
      else throw e;
    }
  }
  return res;
}

export async function parseCustomers(buf: Uint8Array): Promise<ParseResult<CustomerRow>> {
  const all = await sheetRows(buf);
  const h = mapHeader(all, CUSTOMERS);
  const res: ParseResult<CustomerRow> = { rows: [], errors: [], missing: h.missing, unknownColumns: h.unknown };
  if (h.missing.length) return res;
  const get = (r: Cell[], k: string) => (h.idx.has(k) ? r[h.idx.get(k)!] : null);
  const phones = new Set<string>();
  for (let i = h.headerRow + 1; i < all.length; i++) {
    const r = all[i]!;
    if (r.every((c) => c === null || c === undefined || c === '')) continue;
    const rowNo = i + 1;
    try {
      const name = text(get(r, 'name'));
      if (!name) throw new NormalizeError('Tên khách hàng', null, 'thiếu Tên khách hàng');
      let p = phone(get(r, 'phone'));
      // W19: nhận cả máy bàn 11 số (02…); số sai dạng: vẫn nhập khách (không SĐT) nhưng báo ở bản xem trước để sửa trên KiotViet.
      if (p && !/^0\d{9}$|^02\d{9}$/.test(p)) {
        res.badPhones = [...(res.badPhones ?? []), { rowNo, name, phone: p }];
        p = null;
      }
      if (p && phones.has(p)) throw new NormalizeError('Điện thoại', p, `SĐT ${p} lặp lại trong file`);
      if (p) phones.add(p);
      const debt = money(get(r, 'debt'), 'Nợ') ?? new Decimal(0);
      res.rows.push({ rowNo, code: text(get(r, 'code')), name, phone: p, address: text(get(r, 'address')), taxCode: text(get(r, 'taxCode')), debt: debt.toFixed(0) });
    } catch (e) {
      if (e instanceof NormalizeError) res.errors.push({ rowNo, message: e.message });
      else throw e;
    }
  }
  return res;
}
