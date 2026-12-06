import { Module } from '@nestjs/common';
import { OpeningController } from './controllers/opening.controller.js';

/** T07 Dữ liệu đầu kỳ (rời KiotViet). */
@Module({ controllers: [OpeningController] })
export class OpeningModule {}
