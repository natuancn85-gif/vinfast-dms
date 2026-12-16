import { Global, Inject, Module, type MiddlewareConsumer, type NestModule, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import { APP_FILTER, APP_INTERCEPTOR, APP_GUARD } from '@nestjs/core';
import type { Db } from '@vin/db';
import { ErrorFilter } from '../../common/domain-error.js';
import { requestContextMiddleware } from '../../common/request-context.js';
import { rateLimitMiddleware } from '../../common/rate-limit.js';
import { observabilityMiddleware } from '../../common/observability.js';
import { IdempotencyLockInterceptor } from '../../common/idempotency-lock.interceptor.js';
import { DB } from '../../db.provider.js';
import { AuthController } from './controllers/auth.controller.js';
import { BranchesController } from './controllers/branches.controller.js';
import { HealthController } from './controllers/health.controller.js';
import { SettingsController } from './controllers/settings.controller.js';
import { StaffController } from './controllers/staff.controller.js';
import { AUTH_SECRET, AuthGuard } from './services/auth.guard.js';
import { AuthService } from './services/auth.service.js';
import { FieldMaskInterceptor } from './services/field-mask.interceptor.js';
import { authSecret } from './services/token.js';
import { housekeeping } from './services/housekeeping.js';

/** Nền tảng: đăng nhập, phân quyền theo chi nhánh, lỗi `{ code, message }`. */
@Global()
@Module({
  controllers: [AuthController, HealthController, StaffController, SettingsController, BranchesController],
  providers: [
    { provide: AUTH_SECRET, useFactory: authSecret },
    { provide: AuthService, inject: [DB, AUTH_SECRET], useFactory: (db: Db, s: string) => new AuthService(db, s) },
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_FILTER, useClass: ErrorFilter },
    { provide: APP_INTERCEPTOR, useClass: IdempotencyLockInterceptor },
    // W42: che SĐT khách / giá vốn / giá nhập ở MỌI câu trả lời khi vai trò không tick.
    { provide: APP_INTERCEPTOR, useClass: FieldMaskInterceptor },
  ],
  exports: [AuthService],
})
export class PlatformModule implements NestModule, OnApplicationBootstrap, OnApplicationShutdown {
  private timer: NodeJS.Timeout | null = null;
  constructor(@Inject(DB) private readonly db: Db) {}

  /** W51 vòng 4 (tiêu chí 3.12): dọn phiên hết hạn, thiết bị lâu không dùng mỗi HOUSEKEEPING_HOURS giờ (mặc định 24; 0 = tắt). */
  onApplicationBootstrap() {
    const hours = Number(process.env.HOUSEKEEPING_HOURS ?? 24);
    if (!(hours > 0)) return;
    const run = () => housekeeping(this.db).catch((e) => console.error('Dọn dữ liệu tạm lỗi', e));
    setTimeout(run, 120_000).unref();
    this.timer = setInterval(run, hours * 3600_000);
    this.timer.unref();
  }

  onApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
  }

  /** W41: mở ngữ cảnh yêu cầu (IP, trình duyệt; người dùng, chi nhánh do AuthGuard điền) cho Lịch sử thao tác. */
  configure(consumer: MiddlewareConsumer) {
    // W51 vòng 4: giới hạn tần suất + header bảo mật cho mọi đường dẫn (tiêu chí 1.19, 1.27).
    consumer.apply(rateLimitMiddleware, requestContextMiddleware, observabilityMiddleware).forRoutes('*');
  }
}
