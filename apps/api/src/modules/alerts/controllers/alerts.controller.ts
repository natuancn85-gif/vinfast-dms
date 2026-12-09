import { Body, Controller, Get, Inject, Param, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common';
import type { Db } from '@vin/db';
import { BRANCH_MEMBER, ALERT_AREAS, ALERT_CATALOG } from '@vin/shared';
import { z } from 'zod';
import { Can } from '../../../common/can.decorator.js';
import { parseBody } from '../../../common/parse-body.js';
import { DB } from '../../../db.provider.js';
import type { CurrentUser } from '../../platform/index.js';
import { alertView, approvalsInbox, assignAlert, board, branchUsers, myWork, noteAlert, resolveAlert, snoozeAlert } from '../services/board.service.js';

type Req = { user: CurrentUser; branchId: string };
const text = z.string().trim().min(3, 'Ghi rõ lý do / nội dung').max(500);

/** T14 — Bảng lệch, Việc của tôi, hộp duyệt. */
@Controller()
export class AlertsController {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** GET /alerts?area=&severity=&code=&status=open|resolved&snoozed=1 — Bảng lệch chi nhánh. */
  @Get('alerts')
  @Can('alert.view')
  list(@Req() req: Req, @Query('area') area?: string, @Query('severity') severity?: string, @Query('code') code?: string, @Query('status') status?: string, @Query('snoozed') snoozed?: string) {
    return board(this.db, req.branchId, { area, severity, code, status: status === 'resolved' ? 'resolved' : 'open', includeSnoozed: snoozed === '1' }, new Date());
  }

  /** GET /alerts/catalog — danh mục mã (tên, nhóm, mức, ai xử lý, việc cần làm). */
  @Get('alerts/catalog')
  @Can('alert.view')
  catalog() {
    return { areas: ALERT_AREAS, codes: ALERT_CATALOG };
  }

  /** GET /alerts/assignees — người ở chi nhánh để giao cảnh báo. */
  @Get('alerts/assignees')
  @Can('alert.resolve')
  assignees(@Req() req: Req) {
    return branchUsers(this.db, req.branchId);
  }

  @Get('alerts/:id')
  @Can('alert.view')
  view(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string) {
    return alertView(this.db, req.branchId, id, new Date());
  }

  @Post('alerts/:id/note')
  @Can('alert.view')
  note(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const dto = parseBody(z.object({ text }), body);
    return noteAlert(this.db, { branchId: req.branchId, id, userId: req.user.id, text: dto.text, now: new Date() });
  }

  @Post('alerts/:id/assign')
  @Can('alert.resolve')
  assign(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const dto = parseBody(z.object({ userId: z.string().uuid(), text: z.string().trim().max(500).optional() }), body);
    return assignAlert(this.db, { branchId: req.branchId, id, userId: req.user.id, assignee: dto.userId, text: dto.text, now: new Date() });
  }

  @Post('alerts/:id/snooze')
  @Can('alert.resolve')
  snooze(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const dto = parseBody(z.object({ days: z.number().int(), text }), body);
    return snoozeAlert(this.db, { branchId: req.branchId, id, userId: req.user.id, days: dto.days, text: dto.text, now: new Date() });
  }

  @Post('alerts/:id/resolve')
  @Can('alert.resolve')
  resolve(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const dto = parseBody(z.object({ text }), body);
    return resolveAlert(this.db, { branchId: req.branchId, id, userId: req.user.id, username: req.user.username, text: dto.text, now: new Date() });
  }

  /** GET /my-work — việc của người đang đăng nhập ở chi nhánh đang chọn (ai đăng nhập cũng xem được việc của mình). */
  @Get('my-work')
  @Can(BRANCH_MEMBER)
  mine(@Req() req: Req) {
    return myWork(this.db, { branchId: req.branchId, userId: req.user.id, now: new Date() });
  }

  /** GET /approvals — mọi việc chờ duyệt ở chi nhánh, kèm mức cần duyệt. */
  @Get('approvals')
  @Can('approve.manager')
  approvals(@Req() req: Req) {
    return approvalsInbox(this.db, req.branchId, new Date());
  }
}
