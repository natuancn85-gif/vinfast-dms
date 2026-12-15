import { BadRequestException, Body, Controller, Get, Inject, Param, Post, Query, Req, Res, StreamableFile, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Db } from '@vin/db';
import { einvoiceExportDto, hasPermission, vnDay, vnToUtc } from '@vin/shared';
import { parseBody } from '../../../common/parse-body.js';
import { exportEinvoices, importEinvoiceNumbers, pendingEinvoices } from '../services/einvoice.service.js';
import { vatListing, vatListingXlsx } from '../services/vat-listing.service.js';
import { selfCheck } from '../services/self-check.service.js';
import { monthClose, monthCloseXlsx } from '../services/month-close.service.js';
import { AuthService, type CurrentUser } from '../../platform/index.js';
import { dashboard } from '../services/dashboard.service.js';
import { Can } from '../../../common/can.decorator.js';
import { DomainError } from '../../../common/domain-error.js';
import { DB } from '../../../db.provider.js';
import { dailyReport } from '../services/daily.service.js';
import { morningBrief } from '../services/morning.service.js';
import { invoiceSellers, listInvoices, type InvoiceQuery } from '../services/invoices.service.js';
import { PRINT_KINDS, printInvoice, type PrintKind } from '../services/print.service.js';

@Controller('reports')
export class ReportsController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(AuthService) private readonly auth: AuthService,
  ) {}

  /** GET /api/v1/reports/daily?day=YYYY-MM-DD — báo cuối ngày để so với KiotViet khi chạy song song. */
  @Get('daily')
  @Can('report.daily')
  daily(@Req() req: { branchId: string }, @Query('day') day?: string) {
    if (day && !/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new DomainError('VALIDATION_FAILED', 'Ngày dạng năm-tháng-ngày.');
    return dailyReport(this.db, req.branchId, day ?? vnDay(new Date()));
  }

  /** GET /api/v1/reports/morning — báo sáng (T14): hôm qua, cảnh báo, việc chờ duyệt, công nợ VinFast; `text` để chép gửi. */
  /** GET /api/v1/reports/dashboard?from=&to=&all=1 — W26: Tổng quan (all=1: mọi chi nhánh người dùng được xem tiền). */
  @Get('dashboard')
  @Can('dashboard.view')
  async dash(@Req() req: { branchId: string; user: CurrentUser }, @Query('from') from?: string, @Query('to') to?: string, @Query('all') all?: string) {
    const day = vnDay(new Date());
    const f = from && /^\d{4}-\d{2}-\d{2}$/.test(from) ? from : `${day.slice(0, 8)}01`;
    const t = to && /^\d{4}-\d{2}-\d{2}$/.test(to) ? to : day;
    if (f > t) throw new DomainError('VALIDATION_FAILED', 'Từ ngày phải trước đến ngày.');
    // Kiểm tra 13/12 (vòng 11, lỗi 4): kỳ xem tối đa 366 ngày (trước: gõ từ năm 0001 đến 9999 là máy chủ tính từng ngày của gần 10.000 năm).
    if (!(Date.parse(t) - Date.parse(f) <= 366 * 86_400_000)) throw new DomainError('VALIDATION_FAILED', 'Kỳ xem tối đa 1 năm. Chọn khoảng ngày ngắn hơn.');
    const ids = all === '1' ? (await this.auth.branchesOf(req.user.id)).filter((b) => hasPermission(b.permissions, 'dashboard.view')).map((b) => b.branchId) : [req.branchId];
    // Kiểm tra 13/12 (vòng 6, lỗi 10): xem nhiều chi nhánh thì xét cờ ở từng chi nhánh; có nơi tắt cờ → chỉ dòng của chính mình.
    const scopes = await Promise.all(ids.map((b) => this.auth.dataScope(req.user.id, b)));
    const sellerOnly = scopes.every((s) => s.othersTrans) ? undefined : req.user.id;
    return dashboard(this.db, { branchIds: ids, from: f, to: t, sellerOnly });
  }

  /** GET /api/v1/reports/invoices — W27: mọi hóa đơn (xe, bán đồ, sửa chữa) của chi nhánh, tìm theo mọi thông tin trên hóa đơn. */
  @Get('invoices')
  @Can('invoice.view')
  async invoices(@Req() req: { branchId: string; user: CurrentUser }, @Query() q: Record<string, string | undefined>) {
    const day = (s?: string) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : undefined);
    const uuid = (s?: string) => (s && /^[0-9a-f-]{36}$/i.test(s) ? s : undefined);
    const pick = <T extends string>(s: string | undefined, ok: readonly T[]) => (ok.includes(s as T) ? (s as T) : undefined);
    const many = <T extends string>(s: string | undefined, ok: readonly T[]) => (s ?? '').split(',').filter((x): x is T => ok.includes(x as T));
    // W29: lọc nhiều chi nhánh như KiotViet: chỉ những chi nhánh tài khoản này được xem hóa đơn.
    let branchIds: string[] | undefined;
    if (q.branches) {
      const mine = (await this.auth.branchesOf(req.user.id)).filter((b) => hasPermission(b.permissions, 'invoice.view')).map((b) => b.branchId);
      branchIds = q.branches.split(',').filter((b) => mine.includes(b));
      if (!branchIds.length) throw new DomainError('FORBIDDEN', 'Không có quyền xem hóa đơn của chi nhánh này.', 403);
    }
    const p: InvoiceQuery = {
      branchId: req.branchId,
      branchIds,
      kinds: many(q.kinds, ['vehicle', 'goods', 'workshop'] as const),
      groups: many(q.groups, ['done', 'open', 'cancelled'] as const),
      returned: pick(q.returned, ['yes', 'no'] as const),
      methods: many(q.methods, ['cash', 'bank', 'debt'] as const),
      // W41: tắt cờ "xem giao dịch nhân viên khác" → chỉ hóa đơn mình tạo.
      // Kiểm tra 13/12 (vòng 11, lỗi 3): lọc nhiều chi nhánh thì xét cờ ở từng chi nhánh (như Tổng quan, vòng 6).
      creatorId: (await Promise.all((branchIds ?? [req.branchId]).map((b) => this.auth.dataScope(req.user.id, b)))).every((x) => x.othersTrans) ? uuid(q.creatorId) : req.user.id,
      q: q.q?.slice(0, 100),
      from: day(q.from),
      to: day(q.to),
      kind: pick(q.kind, ['vehicle', 'goods', 'workshop'] as const),
      status: q.status?.slice(0, 20) || undefined,
      method: pick(q.method, ['cash', 'bank', 'debt'] as const),
      bankAccountId: uuid(q.bankAccountId),
      sellerId: uuid(q.sellerId),
      no: q.no?.slice(0, 60),
      customer: q.customer?.slice(0, 100),
      product: q.product?.slice(0, 100),
      vehicle: q.vehicle?.slice(0, 40),
      bankRef: q.bankRef?.slice(0, 60),
      limit: q.limit ? Number(q.limit) || 200 : 200,
      phoneOk: await this.auth.can(req.user.id, req.branchId, 'customer.phone'),
    };
    return listInvoices(this.db, p);
  }

  /** GET /api/v1/reports/invoices/:kind/:id/print — W51: số liệu bản in hóa đơn (58 mm, 80 mm, A5, A4), lấy từ chứng từ đã lưu. */
  @Get('invoices/:kind/:id/print')
  @Can('invoice.view')
  async print(@Req() req: { branchId: string; user: CurrentUser }, @Param('kind') kind: string, @Param('id') id: string) {
    if (!PRINT_KINDS.includes(kind as PrintKind) || !/^[0-9a-f-]{36}$/i.test(id)) throw new DomainError('INVOICE_NOT_FOUND', 'Không tìm thấy hóa đơn.', 404);
    const mineOnly = (await this.auth.dataScope(req.user.id, req.branchId)).othersTrans ? undefined : req.user.id;
    const phoneOk = await this.auth.can(req.user.id, req.branchId, 'customer.phone');
    return printInvoice(this.db, { branchId: req.branchId, kind: kind as PrintKind, id, mineOnly, phoneOk });
  }

  /** GET /api/v1/reports/einvoice/pending?from=&to=&all=1 — W51: đơn chưa có số hóa đơn điện tử (mặc định 7 ngày gần nhất). */
  @Get('einvoice/pending')
  @Can('invoice.update_extra')
  einvoicePending(@Req() req: { branchId: string }, @Query('from') from?: string, @Query('to') to?: string, @Query('all') all?: string) {
    const day = (s: string | undefined, fallback: Date) => {
      if (!s) return fallback;
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
      if (!m) throw new DomainError('VALIDATION_FAILED', 'Ngày dạng năm-tháng-ngày.');
      return vnToUtc(+m[1]!, +m[2]!, +m[3]!);
    };
    const [y, mo, d] = vnDay(new Date()).split('-').map(Number) as [number, number, number];
    const end = day(to, vnToUtc(y, mo, d));
    return pendingEinvoices(this.db, { branchId: req.branchId, from: day(from, new Date(end.getTime() - 6 * 86400_000)), to: new Date(end.getTime() + 86400_000), all: all === '1' });
  }

  /** POST /api/v1/reports/einvoice/export — W51: file Excel cho phần mềm hóa đơn điện tử (mẫu chung mọi nhà cung cấp). */
  @Post('einvoice/export')
  @Can('invoice.update_extra')
  async einvoiceExport(@Req() req: { branchId: string; user: CurrentUser }, @Res({ passthrough: true }) res: { setHeader: (k: string, v: string) => void }, @Body() body: unknown) {
    const { items } = parseBody(einvoiceExportDto, body);
    const buf = await exportEinvoices(this.db, { branchId: req.branchId, items, actor: req.user.username });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="hoa-don-dien-tu-${vnDay(new Date())}.xlsx"`);
    return new StreamableFile(buf);
  }

  /** POST /api/v1/reports/einvoice/import (file) — W51: file phần mềm HĐĐT trả về (Mã tham chiếu + Số hóa đơn) → ghi số cho từng đơn. */
  @Post('einvoice/import')
  @Can('invoice.update_extra')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024, files: 1 } }))
  async einvoiceImport(@Req() req: { branchId: string; user: CurrentUser }, @UploadedFile() file: Express.Multer.File | undefined) {
    if (!file) throw new BadRequestException({ code: 'VALIDATION_FAILED', message: 'Chưa chọn file' });
    const canManage = await this.auth.can(req.user.id, req.branchId, 'invoice.cancel');
    return importEinvoiceNumbers(this.db, { branchId: req.branchId, buf: new Uint8Array(file.buffer), canManage, actor: req.user.username });
  }

  /** GET /api/v1/reports/vat-listing?from=&to=&format=xlsx — W51 vòng 4: bảng kê hóa đơn bán ra theo thuế suất (khai thuế). */
  @Get('vat-listing')
  @Can('report.daily')
  async vatListing(@Req() req: { branchId: string }, @Res({ passthrough: true }) res: { setHeader: (k: string, v: string) => void }, @Query('from') from?: string, @Query('to') to?: string, @Query('format') format?: string) {
    const d = (s: string | undefined) => {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s ?? '');
      if (!m) throw new DomainError('VALIDATION_FAILED', 'Chọn từ ngày, đến ngày (năm-tháng-ngày).');
      return vnToUtc(+m[1]!, +m[2]!, +m[3]!);
    };
    const start = d(from);
    const end = new Date(d(to).getTime() + 86400_000);
    if (end <= start || end.getTime() - start.getTime() > 400 * 86400_000) throw new DomainError('VALIDATION_FAILED', 'Khoảng ngày từ 1 ngày đến 1 năm.');
    if (format !== 'xlsx') return vatListing(this.db, { branchId: req.branchId, from: start, to: end });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="bang-ke-ban-ra-${from}-${to}.xlsx"`);
    return new StreamableFile(await vatListingXlsx(this.db, { branchId: req.branchId, from: start, to: end, label: `${from} đến ${to}` }));
  }

  /** GET /api/v1/reports/month-close?month=YYYY-MM&format=xlsx — W51 vòng 7: đối chiếu cuối tháng (tồn kho, công nợ, quỹ, sổ cân, số khung). */
  @Get('month-close')
  @Can('report.daily')
  async monthClose(@Req() req: { branchId: string }, @Res({ passthrough: true }) res: { setHeader: (k: string, v: string) => void }, @Query('month') month = '', @Query('format') format?: string) {
    if (format !== 'xlsx') return monthClose(this.db, { branchId: req.branchId, month });
    const buf = await monthCloseXlsx(this.db, { branchId: req.branchId, month });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="doi-chieu-${month}.xlsx"`);
    return new StreamableFile(buf);
  }

  /** POST /api/v1/reports/self-check — W51 vòng 4: chạy tự đối soát sổ ngay (máy chủ cũng tự chạy mỗi 6 giờ). */
  @Post('self-check')
  @Can('report.daily')
  runSelfCheck(@Req() req: { branchId: string }) {
    return selfCheck(this.db, req.branchId);
  }

  @Get('invoices/sellers')
  @Can('invoice.view')
  sellers(@Req() req: { branchId: string }) {
    return invoiceSellers(this.db, req.branchId);
  }

  @Get('morning')
  @Can('report.morning')
  morning(@Req() req: { branchId: string }) {
    return morningBrief(this.db, req.branchId, new Date());
  }
}
