import { Body, Controller, Get, Inject, Post, Put, Query, Req } from '@nestjs/common';
import type { Db } from '@vin/db';
import { bookLockDto, vnDay } from '@vin/shared';
import { Can } from '../../../common/can.decorator.js';
import { parseBody } from '../../../common/parse-body.js';
import { DB } from '../../../db.provider.js';
import { AuthService, type CurrentUser } from '../services/auth.service.js';
import { getBookLock, setBookLock } from '../services/book-lock.service.js';
import { exportHistory, historyMeta, listHistory, parseHistoryQuery } from '../services/history.service.js';

type Req = { user: CurrentUser; branchId: string };

/** W41: Cài đặt: Lịch sử thao tác, Khóa sổ. */
@Controller('settings')
export class SettingsController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(AuthService) private readonly auth: AuthService,
  ) {}

  /** GET /api/v1/settings/history/meta — danh sách nhân viên, chi nhánh, tính năng, thao tác để lọc. */
  @Get('history/meta')
  @Can('audit.view')
  meta(@Req() req: Req) {
    return historyMeta(this.db, this.auth, req.user);
  }

  /** GET /api/v1/settings/history?from=&to=&users=&features=&ops=&branches=&q=&limit= */
  @Get('history')
  @Can('audit.view')
  history(@Req() req: Req, @Query() q: Record<string, unknown>) {
    return listHistory(this.db, this.auth, req.user, parseHistoryQuery(q, vnDay(new Date())));
  }

  /** POST /api/v1/settings/history/export — mọi dòng theo bộ lọc (tối đa 5.000), ghi một dòng "Xuất file". */
  @Post('history/export')
  @Can('audit.view')
  export(@Req() req: Req, @Body() body: unknown) {
    return exportHistory(this.db, this.auth, req.user, parseHistoryQuery((body ?? {}) as Record<string, unknown>, vnDay(new Date())));
  }

  /** GET /api/v1/settings/book-lock — ngày khóa sổ của công ty (ai xem chứng từ cũng xem được, để biết vì sao bị chặn). */
  @Get('book-lock')
  @Can('book_lock.view')
  bookLock(@Req() req: Req) {
    return getBookLock(this.db, req.branchId);
  }

  /** PUT /api/v1/settings/book-lock — đặt / bỏ khóa sổ (chỉ người quản lý công ty, chi nhánh). */
  @Put('book-lock')
  @Can('book_lock.update')
  setLock(@Req() req: Req, @Body() body: unknown) {
    return setBookLock(this.db, req.user, req.branchId, parseBody(bookLockDto, body));
  }
}
