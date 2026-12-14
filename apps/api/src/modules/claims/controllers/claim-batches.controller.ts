import { BadRequestException, Body, Controller, Get, Inject, Param, ParseUUIDPipe, Post, Put, Query, Req, Res, StreamableFile, UploadedFiles, UseInterceptors } from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { eq } from 'drizzle-orm';
import { branches, type Db } from '@vin/db';
import { claimBatchCreateDto, claimBatchLinesDto, claimBatchReopenDto, claimBatchSentDto, claimPolicyDto } from '@vin/shared';
import { z } from 'zod';
import { Can } from '../../../common/can.decorator.js';
import { DomainError } from '../../../common/domain-error.js';
import { idempotencyKey } from '../../../common/idempotency.js';
import { MaxBodyInterceptor } from '../../../common/max-body.interceptor.js';
import { parseBody } from '../../../common/parse-body.js';
import { DB } from '../../../db.provider.js';
import { POSTING_ENGINE, type PostingEngine } from '../../ledger/index.js';
import type { CurrentUser } from '../../platform/index.js';
import {
  batchView,
  bookGsm,
  cancelBatch,
  createClaimBatch,
  dossierInputs,
  eligibleSales,
  linkClaimFile,
  listClaimBatches,
  listClaimPolicies,
  listGsm,
  markBatchSent,
  markBuilt,
  reopenBatch,
  setBatchLines,
  setClaimPolicy,
  uploadClaimFiles,
} from '../services/claim-batch.service.js';
import { dossierSummary, renderDossier } from '../services/dossier.js';
import { vnDay } from '@vin/shared';

type Req = { user: CurrentUser; branchId: string; headers: Record<string, string | string[] | undefined> };
type Res = { setHeader: (k: string, v: string) => void };
const MAX = 20 * 1024 * 1024;
/** Tổng một lần gửi file claim: 150 MB (hóa đơn PDF vài trăm KB mỗi file, 200 file vẫn dư). */
const MAX_UPLOAD_TOTAL = 150 * 1024 * 1024;
const fileName = (f: Express.Multer.File) => Buffer.from(f.originalname, 'latin1').toString('utf8');

/** T12B — claim VinFast: chính sách, đợt claim DC tuần, bộ hồ sơ, GSM. Quyền `claims.manage` (kế toán, quản lý). */
@Controller()
export class ClaimBatchesController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(POSTING_ENGINE) private readonly engine: PostingEngine,
  ) {}

  private async branchName(id: string) {
    const [b] = await this.db.select({ name: branches.name, code: branches.dmsDealerCode }).from(branches).where(eq(branches.id, id));
    return `${b!.name} (Mã đại lý ${b!.code})`;
  }

  // ---- chính sách
  @Get('claim-policies')
  @Can('claim.view', 'vehicle_sale.view')
  policies(@Req() req: Req) {
    return listClaimPolicies(this.db, req.branchId);
  }

  @Put('claim-policies')
  @Can('claim.policy')
  setPolicy(@Req() req: Req, @Body() body: unknown) {
    return setClaimPolicy(this.db, { branchId: req.branchId, userId: req.user.id, actor: req.user.username, dto: parseBody(claimPolicyDto, body) });
  }

  // ---- đợt claim
  /** GET /claim-batches/eligible?upTo= — xe sẽ được tick sẵn nếu mở đợt bây giờ. */
  @Get('claim-batches/eligible')
  @Can('claim.view')
  async eligible(@Req() req: Req, @Query('upTo') upTo?: string) {
    const day = upTo && /^\d{4}-\d{2}-\d{2}$/.test(upTo) ? upTo : vnDay(new Date());
    return (await eligibleSales(this.db, req.branchId, day)).map(({ sale, co }) => ({ vehicleSaleId: sale.id, vin: sale.vin, model: sale.model, dmsSoCode: sale.dmsSoCode, dmsInvoicedAt: sale.dmsInvoicedAt, dmsClaimStatus: co?.claimStatus ?? null }));
  }

  @Get('claim-batches')
  @Can('claim.view')
  list(@Req() req: Req) {
    return listClaimBatches(this.db, req.branchId);
  }

  /** POST /claim-batches (Idempotency-Key) — mở đợt claim tuần, tick sẵn xe đủ điều kiện. */
  @Post('claim-batches')
  @Can('claim.create')
  create(@Req() req: Req, @Body() body: unknown) {
    return createClaimBatch(this.db, { key: idempotencyKey(req.headers), branchId: req.branchId, userId: req.user.id, actor: req.user.username, dto: parseBody(claimBatchCreateDto, body ?? {}), now: new Date() });
  }

  @Get('claim-batches/:id')
  @Can('claim.view')
  view(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string) {
    return batchView(this.db, req.branchId, id);
  }

  @Post('claim-batches/:id/lines')
  @Can('claim.create')
  lines(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return setBatchLines(this.db, { branchId: req.branchId, batchId: id, actor: req.user.username, lines: parseBody(claimBatchLinesDto, body).lines });
  }

  /** POST /claim-batches/:id/dossier — tạo bộ hồ sơ; trả danh sách file để tải. */
  @Post('claim-batches/:id/dossier')
  @Can('claim.create')
  async build(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string) {
    const now = new Date();
    const files = await renderDossier(await dossierInputs(this.db, req.branchId, id), await this.branchName(req.branchId), now);
    const summary = dossierSummary(files);
    await markBuilt(this.db, { branchId: req.branchId, batchId: id, dossier: summary, actor: req.user.username, now });
    return { files: JSON.parse(summary) as { name: string; bytes: number }[] };
  }

  /** GET /claim-batches/:id/dossier/:name — tải một file của bộ hồ sơ (dựng lại từ dữ liệu hiện tại). */
  @Get('claim-batches/:id/dossier/:name')
  @Can('claim.view')
  async file(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Param('name') name: string, @Res({ passthrough: true }) res: Res) {
    const v = await dossierInputs(this.db, req.branchId, id);
    if (v.batch.status === 'draft' || v.batch.status === 'cancelled') throw new DomainError('CLAIM_BATCH_NOT_BUILT', 'Đợt chưa tạo bộ hồ sơ.');
    const f = (await renderDossier(v, await this.branchName(req.branchId), v.batch.builtAt ?? new Date())).find((x) => x.name === name);
    if (!f) throw new DomainError('CLAIM_FILE_NOT_FOUND', 'Không có file này trong bộ hồ sơ.', 404);
    res.setHeader('Content-Type', f.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${f.name}"`);
    return new StreamableFile(f.buf);
  }

  /** POST /claim-batches/:id/sent (Idempotency-Key) — người làm đã Gửi đến VF trên DMS: ghi VinFast nợ (CL). */
  @Post('claim-batches/:id/sent')
  @Can('claim.send')
  sent(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const dto = parseBody(claimBatchSentDto, body ?? {});
    return markBatchSent(this.db, this.engine, { key: idempotencyKey(req.headers), branchId: req.branchId, batchId: id, userId: req.user.id, actor: req.user.username, dmsDcNo: dto.dmsDcNo, now: new Date() });
  }

  @Post('claim-batches/:id/reopen')
  @Can('claim.cancel')
  reopen(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const dto = parseBody(claimBatchReopenDto, body);
    return reopenBatch(this.db, this.engine, { key: idempotencyKey(req.headers), branchId: req.branchId, batchId: id, userId: req.user.id, actor: req.user.username, reason: dto.reason, now: new Date() });
  }

  @Post('claim-batches/:id/cancel')
  @Can('claim.cancel')
  cancel(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const dto = parseBody(claimBatchReopenDto, body);
    return cancelBatch(this.db, this.engine, { key: idempotencyKey(req.headers), branchId: req.branchId, batchId: id, userId: req.user.id, actor: req.user.username, reason: dto.reason, now: new Date() });
  }

  // ---- file hóa đơn, tri ân
  /** POST /claim-files?kind=invoice|thanks (nhiều file PDF, trường `files`) — tự gắn theo số hóa đơn / số khung trong tên file. */
  @Post('claim-files')
  @Can('claim.create')
  // Kiểm tra 13/12 (vòng 5, lỗi 8): file nằm trong bộ nhớ → chặn tổng dung lượng một lần gửi trước khi đọc (trước: tới 200 × 20 MB).
  @UseInterceptors(new MaxBodyInterceptor(MAX_UPLOAD_TOTAL), FilesInterceptor('files', 200, { limits: { fileSize: MAX } }))
  upload(@Req() req: Req, @UploadedFiles() files: Express.Multer.File[] | undefined, @Query('kind') kind: string) {
    if (kind !== 'invoice' && kind !== 'thanks') throw new BadRequestException({ code: 'VALIDATION_FAILED', message: 'kind phải là invoice hoặc thanks' });
    if (!files?.length) throw new BadRequestException({ code: 'VALIDATION_FAILED', message: 'Chưa chọn file' });
    return uploadClaimFiles(this.db, { branchId: req.branchId, userId: req.user.id, actor: req.user.username, kind, files: files.map((f) => ({ name: fileName(f), buf: new Uint8Array(f.buffer) })) });
  }

  @Post('claim-files/:id/link')
  @Can('claim.create')
  link(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const dto = parseBody(z.object({ batchId: z.string().uuid(), vehicleSaleId: z.string().uuid() }), body);
    return linkClaimFile(this.db, { branchId: req.branchId, fileId: id, batchId: dto.batchId, vehicleSaleId: dto.vehicleSaleId, actor: req.user.username });
  }

  // ---- GSM
  @Get('gsm-claims')
  @Can('claim.view')
  gsm(@Req() req: Req) {
    return listGsm(this.db, req.branchId);
  }

  /** POST /gsm-claims/:no/book (Idempotency-Key) — GSM VinFast đã duyệt: ghi VinFast nợ (GS). */
  @Post('gsm-claims/:no/book')
  @Can('claim.create')
  book(@Req() req: Req, @Param('no') no: string) {
    return bookGsm(this.db, this.engine, { key: idempotencyKey(req.headers), branchId: req.branchId, dmsGsmNo: no, userId: req.user.id, actor: req.user.username });
  }
}
