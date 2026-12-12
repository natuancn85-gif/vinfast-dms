import { BRANCH_MEMBER } from '@vin/shared';
import { Controller, Get, Inject, Param, ParseUUIDPipe, Post, Req, Res, StreamableFile, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Db } from '@vin/db';
import { Can } from '../../../common/can.decorator.js';
import { DomainError } from '../../../common/domain-error.js';
import { DB } from '../../../db.provider.js';
import type { CurrentUser } from '../../platform/index.js';
import { MAX_PHOTO_BYTES, readPhoto, savePhoto } from '../services/photo.service.js';

type Req = { user: CurrentUser; branchId: string };
type Res = { setHeader: (k: string, v: string) => void };

/** Ảnh chụp tại cửa hàng: tải lên → `photo:<id>` để gắn vào giao xe, bảo hành, xưởng. */
@Controller('photos')
export class PhotosController {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** POST /api/v1/photos (multipart, ô `file`) */
  @Post()
  @Can(BRANCH_MEMBER)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_PHOTO_BYTES + 1, files: 1 } }))
  upload(@Req() req: Req, @UploadedFile() file: Express.Multer.File | undefined) {
    if (!file) throw new DomainError('PHOTO_EMPTY', 'Chưa có ảnh.');
    return savePhoto(this.db, { branchId: req.branchId, userId: req.user.id, bytes: new Uint8Array(file.buffer) });
  }

  /** GET /api/v1/photos/:id — chỉ ảnh của chi nhánh đang chọn. */
  @Get(':id')
  @Can(BRANCH_MEMBER)
  async get(@Req() req: Req, @Param('id', ParseUUIDPipe) id: string, @Res({ passthrough: true }) res: Res) {
    const p = await readPhoto(this.db, req.branchId, id);
    res.setHeader('Content-Type', p.mime);
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return new StreamableFile(p.content);
  }
}
