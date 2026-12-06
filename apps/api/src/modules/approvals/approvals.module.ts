import { Module } from '@nestjs/common';
import { ApprovalsController } from './controllers/approvals.controller.js';

/** Xin duyệt (W9): quản lý duyệt việc vượt ngưỡng từ máy của mình. */
@Module({ controllers: [ApprovalsController] })
export class ApprovalsModule {}
