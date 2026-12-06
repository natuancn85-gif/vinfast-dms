import { Module } from '@nestjs/common';
import { AgentController } from './controllers/agent.controller.js';

/** T15C Trợ lý: lệnh nội bộ có nhật ký, người duyệt trước khi chạy. */
@Module({ controllers: [AgentController] })
export class AgentModule {}
