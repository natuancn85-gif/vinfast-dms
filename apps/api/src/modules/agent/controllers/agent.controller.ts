import { Body, Controller, Get, Inject, Param, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common';
import type { Db } from '@vin/db';
import { z } from 'zod';
import { Can } from '../../../common/can.decorator.js';
import { idempotencyKey } from '../../../common/idempotency.js';
import { parseBody } from '../../../common/parse-body.js';
import { DB } from '../../../db.provider.js';
import { POSTING_ENGINE, type PostingEngine } from '../../ledger/index.js';
import { AuthService, type CurrentUser } from '../../platform/index.js';
import { approveCommand, listCommands, listKinds, rejectCommand, submitCommand } from '../services/agent.service.js';

type Req = { user: CurrentUser; branchId: string; headers: Record<string, string | string[] | undefined> };

/** T15C — Trợ lý: sổ lệnh nội bộ, duyệt bốn mắt. Chưa nối AI (nguồn `ai` để sẵn cho sau). */
@Controller('agent')
export class AgentController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(POSTING_ENGINE) private readonly engine: PostingEngine,
    @Inject(AuthService) private readonly auth: AuthService,
  ) {}

  @Get('kinds')
  @Can('agent.use')
  kinds() {
    return listKinds();
  }

  @Get('commands')
  @Can('agent.use')
  list(@Req() req: Req, @Query('status') status?: string) {
    return listCommands(this.db, req.branchId, status);
  }

  /** POST /agent/commands (Idempotency-Key) {kind, params, prompt?} — lệnh đọc chạy ngay; lệnh ghi chờ người khác duyệt. */
  @Post('commands')
  @Can('agent.use')
  submit(@Req() req: Req, @Body() body: unknown) {
    const dto = parseBody(z.object({ kind: z.string().min(1).max(60), params: z.record(z.string(), z.unknown()).default({}), prompt: z.string().max(1000).optional() }), body);
    return submitCommand(this.db, this.engine, this.auth, { key: idempotencyKey(req.headers), branchId: req.branchId, userId: req.user.id, actor: req.user.username, kind: dto.kind, params: dto.params, source: 'user', prompt: dto.prompt, now: new Date() });
  }

  @Post('commands/:id/approve')
  @Can('agent.use')
  approve(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string) {
    return approveCommand(this.db, this.engine, this.auth, { branchId: req.branchId, id, userId: req.user.id, actor: req.user.username, now: new Date() });
  }

  @Post('commands/:id/reject')
  @Can('agent.use')
  reject(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const dto = parseBody(z.object({ reason: z.string().trim().min(3).max(300) }), body);
    return rejectCommand(this.db, { branchId: req.branchId, id, userId: req.user.id, actor: req.user.username, reason: dto.reason, now: new Date() });
  }
}
