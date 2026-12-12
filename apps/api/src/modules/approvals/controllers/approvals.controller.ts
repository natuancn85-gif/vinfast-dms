import { Body, Controller, Get, Inject, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common';
import { z } from 'zod';
import type { Db } from '@vin/db';
import { BRANCH_MEMBER, hasPermission } from '@vin/shared';
import { Can } from '../../../common/can.decorator.js';
import { idempotencyKey } from '../../../common/idempotency.js';
import { parseBody } from '../../../common/parse-body.js';
import { DB } from '../../../db.provider.js';
import { AuthService, type CurrentUser } from '../../platform/index.js';
import { APPROVAL_REQUEST_KINDS, approvalHistory, createApprovalRequest, decideApprovalRequest, getApprovalRequest, type ApprovalRequestKind } from '../services/approval.service.js';

type Req = { user: CurrentUser; branchId: string; headers: Record<string, string | string[] | undefined> };
const requestDto = z.object({
  kind: z.enum(Object.keys(APPROVAL_REQUEST_KINDS) as [ApprovalRequestKind, ...ApprovalRequestKind[]]),
  amount: z.string().regex(/^\d{1,15}$/).nullable().optional(),
  summary: z.string().trim().min(1).max(500),
});
const decisionDto = z.object({ approve: z.boolean(), note: z.string().trim().max(300).optional() });

/** Xin duyệt (W9). */
@Controller('approvals/requests')
export class ApprovalsController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(AuthService) private readonly auth: AuthService,
  ) {}

  private async can(req: Req, perm: string) {
    const b = (await this.auth.branchesOf(req.user.id)).find((x) => x.branchId === req.branchId);
    return !!b && hasPermission(b.permissions, perm);
  }

  /** POST /api/v1/approvals/requests (Idempotency-Key) — nhân viên xin duyệt (thông tin lấy từ lỗi 403 `approval`). */
  @Post()
  @Can(BRANCH_MEMBER)
  create(@Req() req: Req, @Body() body: unknown) {
    const dto = parseBody(requestDto, body);
    return createApprovalRequest(this.db, { id: idempotencyKey(req.headers), branchId: req.branchId, userId: req.user.id, actor: req.user.username, kind: dto.kind, amount: dto.amount ?? undefined, summary: dto.summary });
  }

  /** GET /api/v1/approvals/requests — lịch sử duyệt, cả quản lý tự duyệt (để chủ xem lại). */
  @Get()
  @Can('approve.manager')
  history(@Req() req: Req) {
    return approvalHistory(this.db, req.branchId);
  }

  /** GET /api/v1/approvals/requests/:id — người xin xem đã được duyệt chưa. */
  @Get(':id')
  @Can(BRANCH_MEMBER)
  async get(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string) {
    return getApprovalRequest(this.db, req.branchId, id, req.user.id, await this.can(req, 'approve.manager'));
  }

  /** POST /api/v1/approvals/requests/:id/decision — quản lý duyệt / không duyệt (không tự duyệt). */
  @Post(':id/decision')
  @Can('approve.manager')
  decide(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const dto = parseBody(decisionDto, body);
    return decideApprovalRequest(this.db, { branchId: req.branchId, id, userId: req.user.id, actor: req.user.username, approve: dto.approve, note: dto.note, now: new Date() });
  }
}
