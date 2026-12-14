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
import { askAssistant, type ClaudeClient } from '../services/ai.service.js';

export const CLAUDE = Symbol('CLAUDE');
export const AI_MODEL = Symbol('AI_MODEL');

type Req = { user: CurrentUser; branchId: string; headers: Record<string, string | string[] | undefined> };

/** T15C — Trợ lý: sổ lệnh nội bộ, duyệt bốn mắt; hỏi đáp bằng Claude (dữ liệu khách đã che). */
@Controller('agent')
export class AgentController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(POSTING_ENGINE) private readonly engine: PostingEngine,
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(CLAUDE) private readonly claude: ClaudeClient | null,
    @Inject(AI_MODEL) private readonly model: string,
  ) {}

  /** POST /agent/ask {question, history?} — hỏi trợ lý AI. Lệnh ghi AI đề xuất chỉ vào hàng chờ duyệt. */
  @Post('ask')
  @Can('agent.use')
  ask(@Req() req: Req, @Body() body: unknown) {
    const dto = parseBody(
      z.object({
        question: z.string().trim().min(2, 'Gõ câu hỏi').max(2000),
        history: z.array(z.object({ role: z.enum(['user', 'assistant']), text: z.string().max(4000), sig: z.string().max(100).optional() })).max(20).optional(),
      }),
      body,
    );
    return askAssistant(
      { db: this.db, engine: this.engine, auth: this.auth, claude: this.claude, model: this.model },
      { branchId: req.branchId, userId: req.user.id, actor: req.user.username, question: dto.question, history: dto.history, now: new Date() },
    );
  }

  @Get('kinds')
  @Can('agent.use')
  kinds() {
    return listKinds();
  }

  @Get('commands')
  @Can('agent.use')
  list(@Req() req: Req, @Query('status') status?: string) {
    return listCommands(this.db, req.branchId, status, { userId: req.user.id, can: (perm) => this.auth.can(req.user.id, req.branchId, perm) });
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
    return rejectCommand(this.db, this.auth, { branchId: req.branchId, id, userId: req.user.id, actor: req.user.username, reason: dto.reason, now: new Date() });
  }
}
