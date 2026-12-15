import { BadRequestException, Controller, Get, Inject, Post, Req, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { DmsImportError, DmsImportService } from '../services/dms-import.service.js';
import { Can } from '../../../common/can.decorator.js';

/** Giới hạn một file DMS (file xuất DMS thường dưới vài MB). */
const MAX_FILE_BYTES = 20 * 1024 * 1024;

@Controller('dms-imports')
export class DmsGatewayController {
  constructor(@Inject(DmsImportService) private readonly imports: DmsImportService) {}

  /** GET /api/v1/dms-imports — 50 file DMS thả gần nhất của chi nhánh (màn hình "Việc DMS hôm nay"). */
  @Get()
  @Can('dms.view')
  recent(@Req() req: { branchId: string }) {
    return this.imports.recent(req.branchId);
  }

  /** Thả file DMS (bấm Xuất dữ liệu trên DMS rồi kéo vào đây). POST /api/v1/dms-imports */
  @Post()
  @Can('dms.import')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_FILE_BYTES, files: 1 } }))
  async import(@UploadedFile() file: Express.Multer.File | undefined, @Req() req: { user: { id: string }; branchId: string; body?: { confirmBranch?: string; confirmOlder?: string; fileModifiedAt?: string } }) {
    if (!file) throw new BadRequestException({ code: 'VALIDATION_FAILED', message: 'Chưa chọn file' });
    try {
      // Tên file từ trình duyệt có thể bị mã hóa latin1.
      const name = Buffer.from(file.originalname, 'latin1').toString('utf8');
      // W45: giờ sửa cuối của file (ms) do trình duyệt gửi; số lạ hoặc ở tương lai thì bỏ qua (không so được).
      const ms = Number(req.body?.fileModifiedAt);
      const fileModifiedAt = Number.isFinite(ms) && ms > 946_684_800_000 && ms < Date.now() + 86_400_000 ? new Date(ms) : undefined;
      const r = await this.imports.importFile(name, new Uint8Array(file.buffer), { uploadedBy: req.user.id, branchId: req.branchId, confirmBranch: req.body?.confirmBranch === '1', fileModifiedAt, confirmOlder: req.body?.confirmOlder === '1' });
      return r;
    } catch (e) {
      if (e instanceof DmsImportError) throw new BadRequestException({ code: e.code, message: e.message });
      throw e;
    }
  }
}
