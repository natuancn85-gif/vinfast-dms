/**
 * T12B (QT-08 bước 2) — bộ hồ sơ đợt claim: Bảng kê, Đề nghị thanh toán (ĐNTT), 1 file hóa đơn gộp đúng thứ tự bảng kê,
 * 1 file tri ân gộp. Mỗi file ≤ 10MB: TẠM chia thành nhiều phần (`-phan2`...) thay vì nén ảnh (chưa có mẫu file thật để thử nén).
 * Mẫu Bảng kê, ĐNTT: TẠM tự đặt (chưa có mẫu VinFast) — cột lấy tên từ Từ điển trường DMS.
 */
import { createHash } from 'node:crypto';
import ExcelJS from 'exceljs';
import { PDFDocument } from 'pdf-lib';
import { Decimal, dmsLabel, formatDate } from '@vin/shared';
import { DomainError } from '../../../common/domain-error.js';
import { chunkBySize, CLAIM_THRESHOLDS, isBlocking } from './claim-rules.js';
import type { dossierInputs } from './claim-batch.service.js';

type Inputs = Awaited<ReturnType<typeof dossierInputs>>;
export interface DossierFile {
  name: string;
  contentType: string;
  buf: Buffer;
}

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

async function bangKe(v: Inputs, branchName: string): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Bảng kê');
  ws.addRow([`BẢNG KÊ ĐỀ NGHỊ HỖ TRỢ BÁN XE — đợt ${v.batch.batchNo}`]);
  ws.addRow([branchName]);
  ws.addRow([]);
  ws.addRow(['STT', dmsLabel('dmsSoCode'), dmsLabel('vin'), 'Mẫu xe', 'Số hóa đơn', 'Ngày hóa đơn', 'Chính sách', 'Số tiền hỗ trợ']).font = { bold: true };
  let total = new Decimal(0);
  v.included.forEach(({ line }, i) => {
    total = total.plus(line.amount);
    ws.addRow([i + 1, line.dmsSoCode ?? '', line.vin, line.model, line.invoiceNo ?? '', line.invoicedAt ? formatDate(line.invoicedAt) : '', line.policyCode ?? '', Number(line.amount)]);
  });
  ws.addRow(['', '', '', '', '', '', 'Tổng', Number(total.toFixed(0))]).font = { bold: true };
  ws.getColumn(8).numFmt = '#,##0';
  [6, 20, 20, 16, 14, 13, 16, 16].forEach((w, i) => (ws.getColumn(i + 1).width = w));
  return Buffer.from(await wb.xlsx.writeBuffer());
}

async function deNghi(v: Inputs, branchName: string, now: Date): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Đề nghị thanh toán');
  const total = v.included.reduce((s, x) => s.plus(x.line.amount), new Decimal(0));
  ws.addRow(['ĐỀ NGHỊ THANH TOÁN HỖ TRỢ BÁN XE']).font = { bold: true, size: 14 };
  ws.addRow([`Kính gửi: VinFast`]);
  ws.addRow([`Đại lý: ${branchName}`]);
  ws.addRow([`Đợt: ${v.batch.batchNo} — ngày ${formatDate(now)}`]);
  ws.addRow([`Số xe: ${v.included.length}`]);
  ws.addRow([`Tổng số tiền đề nghị: ${total.toFixed(0).replace(/\B(?=(\d{3})+(?!\d))/g, '.')} đồng`]);
  ws.addRow([`Chi tiết theo Bảng kê đính kèm; hóa đơn và chứng từ tri ân xếp đúng thứ tự Bảng kê.`]);
  ws.getColumn(1).width = 90;
  return Buffer.from(await wb.xlsx.writeBuffer());
}

async function mergePdfs(parts: { content: Buffer; fileName: string }[]): Promise<Buffer> {
  const out = await PDFDocument.create();
  for (const p of parts) {
    let src: PDFDocument;
    try {
      src = await PDFDocument.load(p.content, { ignoreEncryption: true });
    } catch {
      throw new DomainError('CLAIM_PDF_UNREADABLE', `Không đọc được file ${p.fileName}. Tải lại file PDF khác.`);
    }
    const pages = await out.copyPages(src, src.getPageIndices());
    pages.forEach((pg) => out.addPage(pg));
  }
  return Buffer.from(await out.save());
}

async function mergedFiles(prefix: string, parts: { content: Buffer; fileName: string }[]): Promise<DossierFile[]> {
  if (!parts.length) return [];
  const groups = chunkBySize(parts, (p) => p.content.length, CLAIM_THRESHOLDS.maxFileBytes);
  const out: DossierFile[] = [];
  for (const [i, g] of groups.entries()) {
    out.push({ name: groups.length > 1 ? `${prefix}-phan${i + 1}.pdf` : `${prefix}.pdf`, contentType: 'application/pdf', buf: await mergePdfs(g) });
  }
  return out;
}

/** Dựng bộ hồ sơ. Thiếu gì thì báo đủ một lần (CLAIM_DOSSIER_INCOMPLETE). */
export async function renderDossier(v: Inputs, branchName: string, now: Date): Promise<DossierFile[]> {
  if (!v.included.length) throw new DomainError('CLAIM_BATCH_EMPTY', 'Đợt không có xe nào được tick.');
  const missing = v.included.filter((x) => x.line.problems.some(isBlocking) || !x.invoice);
  if (missing.length) {
    const list = missing
      .slice(0, 10)
      .map((x) => `${x.line.vin}: ${x.line.problems.filter(isBlocking).join(', ') || 'chưa có file hóa đơn'}`)
      .join('; ');
    throw new DomainError('CLAIM_DOSSIER_INCOMPLETE', `Còn ${missing.length} xe chưa đủ hồ sơ — ${list}. Bỏ tick hoặc bổ sung rồi tạo lại.`);
  }
  const no = v.batch.batchNo;
  return [
    { name: `01-Bang-ke-${no}.xlsx`, contentType: XLSX, buf: await bangKe(v, branchName) },
    { name: `02-De-nghi-thanh-toan-${no}.xlsx`, contentType: XLSX, buf: await deNghi(v, branchName, now) },
    ...(await mergedFiles(`03-Hoa-don-${no}`, v.included.map((x) => ({ content: x.invoice!.content, fileName: x.invoice!.fileName })))),
    ...(await mergedFiles(
      `04-Tri-an-${no}`,
      v.included.filter((x) => x.thanks).map((x) => ({ content: x.thanks!.content, fileName: x.thanks!.fileName })),
    )),
  ];
}

export const dossierSummary = (files: DossierFile[]) => JSON.stringify(files.map((f) => ({ name: f.name, bytes: f.buf.length, sha256: createHash('sha256').update(f.buf).digest('hex') })));
