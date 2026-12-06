/**
 * Chặn file .xlsx "bom nén" trước khi đưa cho ExcelJS (theo luật bảo mật đã áp dụng ở kiot-dvnn, CR-046).
 * Không tin kích thước ghi trong mục lục ZIP: giải nén thật từng mục với trần dung lượng.
 */
import { inflateRawSync } from 'node:zlib';

export const XLSX_MAX_UNZIPPED = 200 * 1024 * 1024;
export const XLSX_MAX_ENTRIES = 5_000;

export class XlsxUnsafeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'XlsxUnsafeError';
  }
}

const EOCD = 0x06054b50;
const CEN = 0x02014b50;
const LOC = 0x04034b50;

export function assertXlsxSafe(input: Uint8Array): void {
  const buf = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  const bad = () => new XlsxUnsafeError('File không đúng định dạng Excel (.xlsx)');
  const tooBig = () => new XlsxUnsafeError('File Excel quá lớn khi giải nén — chia nhỏ rồi thả lại');
  if (buf.length < 22) throw bad();

  let eocd = -1;
  for (let i = buf.length - 22; i >= 0 && i >= buf.length - 22 - 0xffff; i--) {
    if (buf.readUInt32LE(i) === EOCD) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw bad();
  const entries = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  if (entries === 0xffff || p === 0xffffffff || entries > XLSX_MAX_ENTRIES) throw tooBig();

  const items: { method: number; csize: number; size: number; local: number }[] = [];
  let total = 0;
  for (let n = 0; n < entries; n++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== CEN) throw bad();
    const it = { method: buf.readUInt16LE(p + 10), csize: buf.readUInt32LE(p + 20), size: buf.readUInt32LE(p + 24), local: buf.readUInt32LE(p + 42) };
    if (it.size === 0xffffffff || it.csize === 0xffffffff || it.local === 0xffffffff) throw tooBig();
    total += it.size;
    if (total > XLSX_MAX_UNZIPPED) throw tooBig();
    items.push(it);
    p += 46 + buf.readUInt16LE(p + 28) + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
  }

  for (const it of items) {
    if (it.local + 30 > buf.length || buf.readUInt32LE(it.local) !== LOC) throw bad();
    const start = it.local + 30 + buf.readUInt16LE(it.local + 26) + buf.readUInt16LE(it.local + 28);
    if (start + it.csize > buf.length) throw bad();
    let real: number;
    if (it.method === 0) real = it.csize;
    else if (it.method === 8) {
      try {
        real = inflateRawSync(buf.subarray(start, start + it.csize), { maxOutputLength: it.size + 1 }).length;
      } catch (e) {
        if ((e as { code?: string }).code === 'ERR_BUFFER_TOO_LARGE') throw tooBig();
        throw bad();
      }
    } else throw bad();
    if (real !== it.size) throw bad();
  }
}
