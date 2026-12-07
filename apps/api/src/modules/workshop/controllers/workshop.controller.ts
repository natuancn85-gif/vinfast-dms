import { Body, Controller, Get, Inject, Param, ParseUUIDPipe, Post, Put, Query, Req } from '@nestjs/common';
import { z } from 'zod';
import type { Db } from '@vin/db';
import { createRoDto, hasPermission, roCloseDto, roIssueDto, roLinesDto, serviceTemplateDto } from '@vin/shared';
import { Can } from '../../../common/can.decorator.js';
import { DomainError } from '../../../common/domain-error.js';
import { idempotencyKey } from '../../../common/idempotency.js';
import { parseBody } from '../../../common/parse-body.js';
import { DB } from '../../../db.provider.js';
import { POSTING_ENGINE, type PostingEngine } from '../../ledger/index.js';
import { AuthService, type CurrentUser } from '../../platform/index.js';
import {
  cancelRo,
  reopenRo,
  closeRo,
  createRo,
  createTemplate,
  finishRo,
  issueParts,
  activeJobs,
  listRos,
  listTemplates,
  quoteRo,
  reception,
  releaseRo,
  returnParts,
  roDmsCopy,
  roView,
  setRoLines,
  techLog,
} from '../services/repair-order.service.js';

type Req = { user: CurrentUser; branchId: string; headers: Record<string, string | string[] | undefined> };
const techDto = z.object({ action: z.enum(['start', 'stop']), photos: z.array(z.string().trim().min(1).max(500)).max(20).default([]) });
const cancelDto = z.object({ reason: z.string().trim().min(1).max(300) });
const reasonDto = z.object({ reason: z.string().trim().min(3).max(300) });
const STATUSES = new Set(['draft', 'quoted', 'in_progress', 'done', 'closed', 'cancelled']);

/** Xưởng W1 (T10 / QT-06). */
@Controller('workshop')
export class WorkshopController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(POSTING_ENGINE) private readonly engine: PostingEngine,
    @Inject(AuthService) private readonly auth: AuthService,
  ) {}

  private async canApprove(req: Req) {
    const b = (await this.auth.branchesOf(req.user.id)).find((x) => x.branchId === req.branchId);
    return !!b && hasPermission(b.permissions, 'approve.manager');
  }

  /** GET /api/v1/workshop/reception?q=<số khung hoặc biển số> — khách cũ, lịch sử sửa (PM, DMS). */
  @Get('reception')
  @Can('workshop.ro.manage')
  reception(@Req() req: Req, @Query('q') q = '') {
    if (q.trim().length < 4) throw new DomainError('VALIDATION_FAILED', 'Quét số khung hoặc gõ biển số.');
    return reception(this.db, req.branchId, q);
  }

  /** GET /api/v1/workshop/tech/jobs — KTV: lệnh đang làm. */
  @Get('tech/jobs')
  @Can('workshop.tech')
  techJobs(@Req() req: Req) {
    return activeJobs(this.db, req.branchId, req.user.id);
  }

  /** GET /api/v1/workshop/parts/jobs — thủ kho: lệnh đang làm cần xuất / nhận trả phụ tùng. */
  @Get('parts/jobs')
  @Can('workshop.parts.issue')
  partsJobs(@Req() req: Req) {
    return activeJobs(this.db, req.branchId, req.user.id);
  }

  @Get('templates')
  @Can('workshop.ro.manage')
  templates(@Req() req: Req) {
    return listTemplates(this.db, req.branchId);
  }

  @Post('templates')
  @Can('catalog.manage')
  template(@Req() req: Req, @Body() body: unknown) {
    return createTemplate(this.db, req.branchId, parseBody(serviceTemplateDto, body), req.user.username);
  }

  /** POST /api/v1/workshop/repair-orders (Idempotency-Key) — lập lệnh (gói mẫu + dòng), giá tự ra. */
  @Post('repair-orders')
  @Can('workshop.ro.manage')
  async create(@Req() req: Req, @Body() body: unknown) {
    const dto = parseBody(createRoDto, body);
    return createRo(this.db, { id: idempotencyKey(req.headers), branchId: req.branchId, userId: req.user.id, actor: req.user.username, canApprove: await this.canApprove(req), dto, now: new Date() });
  }

  @Get('repair-orders')
  @Can('workshop.ro.manage')
  list(@Req() req: Req, @Query('status') status?: string, @Query('vin') vin?: string) {
    return listRos(this.db, req.branchId, { status: status && STATUSES.has(status) ? status : undefined, vin });
  }

  @Get('repair-orders/:id')
  @Can('docs.view')
  view(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string) {
    return roView(this.db, req.branchId, id);
  }

  @Put('repair-orders/:id/lines')
  @Can('workshop.ro.manage')
  async lines(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const dto = parseBody(roLinesDto, body);
    return setRoLines(this.db, { roId: id, branchId: req.branchId, userId: req.user.id, actor: req.user.username, canApprove: await this.canApprove(req), approvalId: dto.approvalId, lines: dto.lines, baseVersion: dto.baseVersion, now: new Date() });
  }

  /** Báo giá (in/gửi khách). */
  @Post('repair-orders/:id/quote')
  @Can('workshop.ro.manage')
  quote(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string) {
    return quoteRo(this.db, { roId: id, branchId: req.branchId, actor: req.user.username, now: new Date() });
  }

  /** Khách đồng ý → làm; mở bảng chép lần ngồi 1. */
  @Post('repair-orders/:id/release')
  @Can('workshop.ro.manage')
  release(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string) {
    return releaseRo(this.db, { roId: id, branchId: req.branchId, actor: req.user.username, now: new Date() });
  }

  /** POST /api/v1/workshop/repair-orders/:id/issue (Idempotency-Key) — thủ kho xuất phụ tùng theo lệnh. */
  @Post('repair-orders/:id/issue')
  @Can('workshop.parts.issue')
  async issue(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const dto = parseBody(roIssueDto, body);
    return issueParts(this.db, this.engine, { key: idempotencyKey(req.headers), roId: id, branchId: req.branchId, userId: req.user.id, actor: req.user.username, canApprove: await this.canApprove(req), ...dto, now: new Date() });
  }

  /** POST /api/v1/workshop/repair-orders/:id/return (Idempotency-Key) — trả phụ tùng thừa. */
  @Post('repair-orders/:id/return')
  @Can('workshop.parts.issue')
  ret(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const dto = parseBody(roIssueDto, body);
    return returnParts(this.db, this.engine, { key: idempotencyKey(req.headers), roId: id, branchId: req.branchId, userId: req.user.id, ...dto });
  }

  @Post('repair-orders/:id/tech')
  @Can('workshop.tech')
  tech(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const dto = parseBody(techDto, body);
    return techLog(this.db, { roId: id, branchId: req.branchId, userId: req.user.id, action: dto.action, photos: dto.photos, now: new Date() });
  }

  @Post('repair-orders/:id/done')
  @Can('workshop.ro.manage')
  done(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string) {
    return finishRo(this.db, { roId: id, branchId: req.branchId, actor: req.user.username, now: new Date() });
  }

  /** POST /api/v1/workshop/repair-orders/:id/close (Idempotency-Key) — thu tiền vào ca, đóng lệnh. */
  @Post('repair-orders/:id/close')
  @Can('cash.collect')
  async close(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const dto = parseBody(roCloseDto, body);
    return closeRo(this.db, this.engine, { key: idempotencyKey(req.headers), roId: id, branchId: req.branchId, userId: req.user.id, actor: req.user.username, canApprove: await this.canApprove(req), approvalId: dto.approvalId, payments: dto.payments, now: new Date() });
  }

  /** POST /api/v1/workshop/repair-orders/:id/reopen (Idempotency-Key) — mở lại lệnh đã đóng (W10): đảo chứng từ DV, tiền đã thu giữ làm tiền cọc. */
  @Post('repair-orders/:id/reopen')
  @Can('docs.cancel')
  reopen(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return reopenRo(this.db, this.engine, { key: idempotencyKey(req.headers), roId: id, branchId: req.branchId, userId: req.user.id, actor: req.user.username, reason: parseBody(reasonDto, body).reason, now: new Date() });
  }

  @Post('repair-orders/:id/cancel')
  @Can('workshop.ro.manage')
  cancel(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return cancelRo(this.db, { roId: id, branchId: req.branchId, actor: req.user.username, reason: parseBody(cancelDto, body).reason, now: new Date() });
  }

  /** GET /api/v1/workshop/repair-orders/:id/dms-copy?stage=open|return — bảng chép sang DMS (2 lần ngồi). */
  @Get('repair-orders/:id/dms-copy')
  @Can('workshop.ro.manage')
  copy(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Query('stage') stage = 'open') {
    if (stage !== 'open' && stage !== 'return') throw new DomainError('VALIDATION_FAILED', 'stage là open hoặc return.');
    return roDmsCopy(this.db, req.branchId, id, stage);
  }
}
