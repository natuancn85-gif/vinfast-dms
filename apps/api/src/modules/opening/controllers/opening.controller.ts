import { BadRequestException, Body, Controller, Get, Inject, Param, ParseUUIDPipe, Post, Query, Req, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Db } from '@vin/db';
import { goLiveDto, openingCancelDto, openingCashDto, openingVehiclesDto } from '@vin/shared';
import { Can } from '../../../common/can.decorator.js';
import { idempotencyKey } from '../../../common/idempotency.js';
import { parseBody } from '../../../common/parse-body.js';
import { DB } from '../../../db.provider.js';
import { POSTING_ENGINE, type PostingEngine } from '../../ledger/index.js';
import type { CurrentUser } from '../../platform/index.js';
import { cancelOpening, discardOpening, goLive, openingStatus, openingView, postOpening, previewCash, previewFile, previewVehicles } from '../services/opening.service.js';

type Req = { user: CurrentUser; branchId: string; headers: Record<string, string | string[] | undefined> };
const MAX = 20 * 1024 * 1024;

/** Dữ liệu đầu kỳ khi rời KiotViet (T07). Chỉ chủ / quản lý (quyền org.manage). */
@Controller('opening')
export class OpeningController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(POSTING_ENGINE) private readonly engine: PostingEngine,
  ) {}

  /** GET /api/v1/opening — phần nào đã nhập, xe DMS chưa có trên PM, ngày bắt đầu dùng. */
  @Get()
  @Can('opening.manage')
  status(@Req() req: Req) {
    return openingStatus(this.db, req.branchId);
  }

  /** POST /api/v1/opening/parts?warehouseId= (file Hàng hóa KiotViet) — xem trước. */
  @Post('parts')
  @Can('opening.manage')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX, files: 1 } }))
  parts(@Req() req: Req, @UploadedFile() file: Express.Multer.File | undefined, @Query('warehouseId', new ParseUUIDPipe({ optional: true })) warehouseId: string | undefined) {
    if (!file) throw new BadRequestException({ code: 'VALIDATION_FAILED', message: 'Chưa chọn file' });
    // W43 (thử nghiệm 09/12): thiếu kho thì báo câu tiếng Việt "Chọn kho nhận tồn" (trước: lỗi kỹ thuật tiếng Anh về UUID).
    return previewFile(this.db, { branchId: req.branchId, kind: 'parts', warehouseId, fileName: Buffer.from(file.originalname, 'latin1').toString('utf8'), buf: new Uint8Array(file.buffer), userId: req.user.id });
  }

  /** POST /api/v1/opening/customers (file Khách hàng KiotViet) — xem trước. */
  @Post('customers')
  @Can('opening.manage')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX, files: 1 } }))
  customers(@Req() req: Req, @UploadedFile() file: Express.Multer.File | undefined) {
    if (!file) throw new BadRequestException({ code: 'VALIDATION_FAILED', message: 'Chưa chọn file' });
    return previewFile(this.db, { branchId: req.branchId, kind: 'customers', fileName: Buffer.from(file.originalname, 'latin1').toString('utf8'), buf: new Uint8Array(file.buffer), userId: req.user.id });
  }

  /** POST /api/v1/opening/vehicles — xe trong file Kho Xe máy điện DMS chưa có trên PM (xem trước). */
  @Post('vehicles')
  @Can('opening.manage')
  vehicles(@Req() req: Req, @Body() body: unknown) {
    const dto = parseBody(openingVehiclesDto, body);
    return previewVehicles(this.db, { branchId: req.branchId, warehouseId: dto.warehouseId, costs: dto.costs, userId: req.user.id });
  }

  @Post('cash')
  @Can('opening.manage')
  cash(@Req() req: Req, @Body() body: unknown) {
    const dto = parseBody(openingCashDto, body);
    return previewCash(this.db, { branchId: req.branchId, cash: dto.cash, bank: dto.bank, userId: req.user.id });
  }

  @Get(':id')
  @Can('opening.manage')
  view(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string) {
    return openingView(this.db, req.branchId, id);
  }

  /** POST /api/v1/opening/:id/post (Idempotency-Key) — ghi chứng từ đầu kỳ. */
  @Post(':id/post')
  @Can('opening.manage')
  post(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string) {
    return postOpening(this.db, this.engine, { id, key: idempotencyKey(req.headers), branchId: req.branchId, userId: req.user.id, actor: req.user.username, now: new Date() });
  }

  @Post(':id/discard')
  @Can('opening.manage')
  discard(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string) {
    return discardOpening(this.db, { id, branchId: req.branchId });
  }

  /** POST /api/v1/opening/:id/cancel (Idempotency-Key) — hủy phần đầu kỳ đã ghi (đảo chứng từ OB) để nhập lại. */
  @Post(':id/cancel')
  @Can('opening.manage')
  cancel(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return cancelOpening(this.db, this.engine, { id, key: idempotencyKey(req.headers), branchId: req.branchId, reason: parseBody(openingCancelDto, body).reason, userId: req.user.id, actor: req.user.username });
  }

  /** POST /api/v1/opening/go-live — ngày bắt đầu dùng PM (bật cảnh báo "chỉ có trên DMS" từ ngày này). */
  @Post('go-live')
  @Can('opening.manage')
  live(@Req() req: Req, @Body() body: unknown) {
    return goLive(this.db, { branchId: req.branchId, date: parseBody(goLiveDto, body).date, actor: req.user.username });
  }
}
