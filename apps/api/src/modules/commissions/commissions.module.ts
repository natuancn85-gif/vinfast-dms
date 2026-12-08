import { Module } from '@nestjs/common';
import { CommissionsController } from './controllers/commissions.controller.js';

/** W34: nhân viên như KiotViet: bảng hoa hồng, áp bảng cho nhân viên, doanh số và hoa hồng theo người bán. */
@Module({ controllers: [CommissionsController] })
export class CommissionsModule {}
