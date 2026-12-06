import { Module } from '@nestjs/common';
import { ReportsController } from './controllers/reports.controller.js';

/** Báo cáo (T17: báo cuối ngày khi chạy song song với KiotViet). */
@Module({ controllers: [ReportsController] })
export class ReportsModule {}
