import { Module } from '@nestjs/common';
import { AlertsController } from './controllers/alerts.controller.js';

/** Trung tâm cảnh báo (T01) + Bảng lệch, Việc của tôi, hộp duyệt (T14). */
@Module({ controllers: [AlertsController] })
export class AlertsModule {}
