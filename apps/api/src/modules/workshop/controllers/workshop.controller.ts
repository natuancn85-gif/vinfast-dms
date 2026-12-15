import { Body, Controller, Get, Inject, Param, ParseUUIDPipe, Post, Put, Query, Req } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '@vin/db';
import { createHash } from 'node:crypto';
import { createRoDto, Decimal, hasPermission, roCloseDto, roIssueDto, roLinesDto, roQuickDto, serviceTemplateDto } from '@vin/shared';
import { branchWarehouse } from '../../inventory/index.js';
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

  /** Tắt cờ "xem giao dịch người khác" → id của mình. Thợ, thủ kho phụ tùng cần thấy lệnh để làm việc: không lọc. */
  private async mineOnly(req: Req) {
    return (await this.auth.dataScope(req.user.id, req.branchId)).othersTrans || (await this.auth.canAny(req.user.id, req.branchId, ['ro.tech', 'ro.parts'])) ? undefined : req.user.id;
  }

  /** Kiểm tra 13/12 (vòng 6, lỗi 7): xem một lệnh theo mã cũng theo cờ phạm vi như danh sách. */
  private async assertRoVisible(req: Req, id: string) {
    const me = await this.mineOnly(req);
    if (!me) return;
    const r = await this.db.execute(sql`select 1 from repair_orders o where o.id = ${id} and (o.advisor_id = ${me} or exists (select 1 from ro_tech_logs g where g.ro_id = o.id and g.user_id = ${me}))`);
    if (!r.rows.length) throw new DomainError('RO_NOT_FOUND', 'Không tìm thấy lệnh sửa chữa.', 404);
  }

  private async canApprove(req: Req) {
    const b = (await this.auth.branchesOf(req.user.id)).find((x) => x.branchId === req.branchId);
    return !!b && hasPermission(b.permissions, 'approve.manager');
  }

  /** GET /api/v1/workshop/reception?q=<số khung hoặc biển số> — khách cũ, lịch sử sửa (PM, DMS). */
  @Get('reception')
  @Can('ro.create')
  reception(@Req() req: Req, @Query('q') q = '') {
    if (q.trim().length < 4) throw new DomainError('VALIDATION_FAILED', 'Quét số khung hoặc gõ biển số.');
    return reception(this.db, req.branchId, q);
  }

  /** GET /api/v1/workshop/tech/jobs — KTV: lệnh đang làm. */
  @Get('tech/jobs')
  @Can('ro.tech')
  techJobs(@Req() req: Req) {
    return activeJobs(this.db, req.branchId, req.user.id);
  }

  /** GET /api/v1/workshop/parts/jobs — thủ kho: lệnh đang làm cần xuất / nhận trả phụ tùng. */
  @Get('parts/jobs')
  @Can('ro.parts')
  partsJobs(@Req() req: Req) {
    return activeJobs(this.db, req.branchId, req.user.id);
  }

  @Get('templates')
  @Can('ro.view')
  templates(@Req() req: Req) {
    return listTemplates(this.db, req.branchId);
  }

  @Post('templates')
  @Can('service_catalog.update')
  template(@Req() req: Req, @Body() body: unknown) {
    return createTemplate(this.db, req.branchId, parseBody(serviceTemplateDto, body), req.user.username);
  }

  /** POST /api/v1/workshop/repair-orders (Idempotency-Key) — lập lệnh (gói mẫu + dòng), giá tự ra. */
  @Post('repair-orders')
  @Can('ro.create')
  async create(@Req() req: Req, @Body() body: unknown) {
    const dto = parseBody(createRoDto, body);
    return createRo(this.db, { id: idempotencyKey(req.headers), branchId: req.branchId, userId: req.user.id, actor: req.user.username, canApprove: await this.canApprove(req), dto, now: new Date() });
  }

  /**
   * POST /api/v1/workshop/quick (Idempotency-Key) — W29: màn "Sửa chữa, bảo hành" gộp như Bán hàng (anh dặn bỏ các bước
   * Tiếp nhận / Lệnh / Thợ / Xuất xưởng riêng). Một lần bấm: lập lệnh (Sửa chữa: khách trả; Bảo hành: VinFast trả), cho làm,
   * xuất phụ tùng từ Kho phụ tùng, và nếu "Xong, thu tiền" thì đóng lệnh, thu tiền. Mỗi bước có khóa riêng suy từ khóa chính,
   * bấm lại không ghi trùng. Bước nào lỗi: trả mã lệnh (`roId`) để mở lệnh làm tiếp.
   */
  @Post('quick')
  @Can('ro.create')
  async quick(@Req() req: Req, @Body() body: unknown) {
    const dto = parseBody(roQuickDto, body);
    const key = idempotencyKey(req.headers);
    const sub = (s: string) => {
      const h = createHash('sha256').update(`${key}:${s}`).digest('hex');
      return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
    };
    const can = async (perm: string) => {
      const b = (await this.auth.branchesOf(req.user.id)).find((x) => x.branchId === req.branchId);
      return !!b && hasPermission(b.permissions, perm as never);
    };
    const canApprove = await this.canApprove(req);
    // Mỗi dòng mang "ai trả" riêng (màn chọn sẵn theo Sửa chữa / Bảo hành, người bán sửa được từng dòng).
    const lines = dto.lines;
    const base = { branchId: req.branchId, userId: req.user.id, actor: req.user.username };
    const { ro } = await createRo(this.db, {
      id: key,
      ...base,
      canApprove,
      dto: { vin: dto.vin, plateNo: dto.plateNo, customerId: dto.customerId, odometer: dto.odometer, serviceType: dto.serviceType ?? (dto.kind === 'warranty' ? 'Bảo hành' : 'Sửa chữa'), note: dto.note, lines, approvalId: dto.approvalId },
      now: new Date(),
    });
    const step = async (name: string, f: () => Promise<unknown>) => {
      try {
        await f();
      } catch (e) {
        if (e instanceof DomainError) throw new DomainError(e.code, `Đã lập lệnh ${ro.roNo}, nhưng ${name}: ${e.message}`, e.status, { ...(e.extra ?? {}), roId: ro.id });
        throw e;
      }
    };
    if (ro.status === 'draft' || ro.status === 'quoted') await step('chưa chuyển sang đang làm được', () => releaseRo(this.db, { roId: ro.id, branchId: req.branchId, actor: req.user.username, now: new Date() }));
    const view = await roView(this.db, req.branchId, ro.id);
    const need = view.lines
      .filter((l) => l.lineType === 'part')
      .map((l) => ({ productCode: l.productCode, qty: new Decimal(l.qty).minus(l.qtyIssued ?? '0').plus(l.qtyReturned ?? '0') }))
      .filter((l) => l.qty.gt(0));
    if (need.length && view.status === 'in_progress') {
      if (!(await can('ro.parts'))) throw new DomainError('FORBIDDEN', `Đã lập lệnh ${ro.roNo}. Tài khoản này không xuất phụ tùng được: nhờ thủ kho xuất.`, 403, { roId: ro.id });
      const wh = await branchWarehouse(this.db, req.branchId, 'main');
      await step('chưa xuất được phụ tùng', () => issueParts(this.db, this.engine, { key: sub('issue'), roId: ro.id, ...base, canApprove, warehouseId: wh, lines: need.map((l) => ({ productCode: l.productCode, qty: l.qty.toString() })), now: new Date() }));
    }
    if (dto.finish) {
      if (!(await can('ro.close'))) throw new DomainError('FORBIDDEN', `Đã lập lệnh ${ro.roNo}. Tài khoản này không thu tiền được: nhờ thu ngân đóng lệnh.`, 403, { roId: ro.id });
      const now = await roView(this.db, req.branchId, ro.id);
      if (now.status === 'in_progress') await step('chưa chuyển sang xong được', () => finishRo(this.db, { roId: ro.id, branchId: req.branchId, actor: req.user.username, now: new Date() }));
      // W40 (Gemini vòng 3): có phụ tùng bảo hành thì phải quét xác cũ vào kho xác trước khi đóng lệnh — dừng ở "xong", báo bước còn lại,
      // không trả lỗi (lệnh, xuất phụ tùng đã lưu).
      if (now.lines.some((l) => l.lineType === 'part' && l.payType === 'warranty'))
        return { ...(await roView(this.db, req.branchId, ro.id)), next: `Lệnh ${ro.roNo} đã xong. Quét phụ tùng bảo hành cũ vào kho xác rồi thu tiền đóng lệnh ở màn lệnh.` };
      // QA 14/12 vòng 3 (lỗi 1): lệnh đã đóng bằng chính lần bấm này (bấm lại sau rớt mạng) → vẫn gọi đóng lệnh để so số tiền / cách trả.
      if (now.status !== 'closed' || now.closeDocId === sub('close')) await step('chưa thu tiền đóng lệnh được', () => closeRo(this.db, this.engine, { key: sub('close'), roId: ro.id, ...base, canApprove, approvalId: dto.approvalId, payments: dto.payments, now: new Date() }));
    }
    return roView(this.db, req.branchId, ro.id);
  }

  @Get('repair-orders')
  @Can('ro.view')
  async list(@Req() req: Req, @Query('status') status?: string, @Query('vin') vin?: string, @Query('all') all?: string) {
    const mineOnly = await this.mineOnly(req);
    return listRos(this.db, req.branchId, { status: status && STATUSES.has(status) ? status : undefined, vin, all: all === '1', mineOnly });
  }

  @Get('repair-orders/:id')
  @Can('ro.view')
  async view(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string) {
    await this.assertRoVisible(req, id);
    return roView(this.db, req.branchId, id);
  }

  @Put('repair-orders/:id/lines')
  @Can('ro.update')
  async lines(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const dto = parseBody(roLinesDto, body);
    return setRoLines(this.db, { roId: id, branchId: req.branchId, userId: req.user.id, actor: req.user.username, canApprove: await this.canApprove(req), approvalId: dto.approvalId, lines: dto.lines, baseVersion: dto.baseVersion, now: new Date() });
  }

  /** Báo giá (in/gửi khách). */
  @Post('repair-orders/:id/quote')
  @Can('ro.update')
  quote(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string) {
    return quoteRo(this.db, { roId: id, branchId: req.branchId, actor: req.user.username, now: new Date() });
  }

  /** Khách đồng ý → làm; mở bảng chép lần ngồi 1. */
  @Post('repair-orders/:id/release')
  @Can('ro.update')
  release(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string) {
    return releaseRo(this.db, { roId: id, branchId: req.branchId, actor: req.user.username, now: new Date() });
  }

  /** POST /api/v1/workshop/repair-orders/:id/issue (Idempotency-Key) — thủ kho xuất phụ tùng theo lệnh. */
  @Post('repair-orders/:id/issue')
  @Can('ro.parts')
  async issue(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const dto = parseBody(roIssueDto, body);
    return issueParts(this.db, this.engine, { key: idempotencyKey(req.headers), roId: id, branchId: req.branchId, userId: req.user.id, actor: req.user.username, canApprove: await this.canApprove(req), ...dto, now: new Date() });
  }

  /** POST /api/v1/workshop/repair-orders/:id/return (Idempotency-Key) — trả phụ tùng thừa. */
  @Post('repair-orders/:id/return')
  @Can('ro.parts')
  ret(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const dto = parseBody(roIssueDto, body);
    return returnParts(this.db, this.engine, { key: idempotencyKey(req.headers), roId: id, branchId: req.branchId, userId: req.user.id, ...dto });
  }

  @Post('repair-orders/:id/tech')
  @Can('ro.tech')
  tech(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const dto = parseBody(techDto, body);
    return techLog(this.db, { roId: id, branchId: req.branchId, userId: req.user.id, action: dto.action, photos: dto.photos, now: new Date() });
  }

  @Post('repair-orders/:id/done')
  @Can('ro.update')
  done(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string) {
    return finishRo(this.db, { roId: id, branchId: req.branchId, actor: req.user.username, now: new Date() });
  }

  /** POST /api/v1/workshop/repair-orders/:id/close (Idempotency-Key) — thu tiền vào ca, đóng lệnh. */
  @Post('repair-orders/:id/close')
  @Can('ro.close')
  async close(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const dto = parseBody(roCloseDto, body);
    return closeRo(this.db, this.engine, { key: idempotencyKey(req.headers), roId: id, branchId: req.branchId, userId: req.user.id, actor: req.user.username, canApprove: await this.canApprove(req), approvalId: dto.approvalId, payments: dto.payments, now: new Date() });
  }

  /** POST /api/v1/workshop/repair-orders/:id/reopen (Idempotency-Key) — mở lại lệnh đã đóng (W10): đảo chứng từ DV, tiền đã thu giữ làm tiền cọc. */
  @Post('repair-orders/:id/reopen')
  @Can('ro.reopen')
  reopen(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return reopenRo(this.db, this.engine, { key: idempotencyKey(req.headers), roId: id, branchId: req.branchId, userId: req.user.id, actor: req.user.username, reason: parseBody(reasonDto, body).reason, now: new Date() });
  }

  @Post('repair-orders/:id/cancel')
  @Can('ro.cancel')
  cancel(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return cancelRo(this.db, { roId: id, branchId: req.branchId, actor: req.user.username, reason: parseBody(cancelDto, body).reason, now: new Date() });
  }

  /** GET /api/v1/workshop/repair-orders/:id/dms-copy?stage=open|return — bảng chép sang DMS (2 lần ngồi). */
  @Get('repair-orders/:id/dms-copy')
  @Can('ro.view')
  async copy(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Query('stage') stage = 'open') {
    if (stage !== 'open' && stage !== 'return') throw new DomainError('VALIDATION_FAILED', 'stage là open hoặc return.');
    await this.assertRoVisible(req, id);
    return roDmsCopy(this.db, req.branchId, id, stage);
  }
}
