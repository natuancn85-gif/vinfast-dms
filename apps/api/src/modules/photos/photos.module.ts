import { Module } from '@nestjs/common';
import { PhotosController } from './controllers/photos.controller.js';

/** Ảnh chụp tại cửa hàng (giao xe, bảo hành, xưởng). */
@Module({ controllers: [PhotosController] })
export class PhotosModule {}
