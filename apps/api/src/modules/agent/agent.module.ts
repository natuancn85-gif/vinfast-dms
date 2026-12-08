import Anthropic from '@anthropic-ai/sdk';
import { Module } from '@nestjs/common';
import { AgentController, AI_MODEL, CLAUDE } from './controllers/agent.controller.js';
import { AI_MODEL_DEFAULT, type ClaudeClient } from './services/ai.service.js';

/**
 * Khóa dịch vụ Claude đọc từ biến môi trường ANTHROPIC_API_KEY (đặt trong deploy/.env, không đưa lên GitHub).
 * Không có khóa: trợ lý AI tắt (POST /agent/ask trả AI_NOT_CONFIGURED), sổ lệnh vẫn chạy.
 */
function claudeClient(): ClaudeClient | null {
  if (!process.env.ANTHROPIC_API_KEY) return null;
  const c = new Anthropic();
  return { create: (p) => c.beta.messages.create(p) };
}

/** T15C Trợ lý: lệnh nội bộ có nhật ký, người duyệt trước khi chạy; hỏi đáp AI. */
@Module({
  controllers: [AgentController],
  providers: [
    { provide: CLAUDE, useFactory: claudeClient },
    { provide: AI_MODEL, useFactory: () => process.env.AGENT_AI_MODEL || AI_MODEL_DEFAULT },
  ],
})
export class AgentModule {}
