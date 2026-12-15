import { Global, Module, type MiddlewareConsumer, type NestModule } from '@nestjs/common';
import { APP_FILTER, APP_INTERCEPTOR, APP_GUARD } from '@nestjs/core';
import type { Db } from '@vin/db';
import { ErrorFilter } from '../../common/domain-error.js';
import { requestContextMiddleware } from '../../common/request-context.js';
import { rateLimitMiddleware } from '../../common/rate-limit.js';
import { IdempotencyLockInterceptor } from '../../common/idempotency-lock.interceptor.js';
import { DB } from '../../db.provider.js';
import { AuthController } from './controllers/auth.controller.js';
import { HealthController } from './controllers/health.controller.js';
import { SettingsController } from './controllers/settings.controller.js';
import { StaffController } from './controllers/staff.controller.js';
import { AUTH_SECRET, AuthGuard } from './services/auth.guard.js';
import { AuthService } from './services/auth.service.js';
import { FieldMaskInterceptor } from './services/field-mask.interceptor.js';
import { authSecret } from './services/token.js';

/** Nền tảng: đăng nhập, phân quyền theo chi nhánh, lỗi `{ code, message }`. */
@Global()
@Module({
  controllers: [AuthController, HealthController, StaffController, SettingsController],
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
export class PlatformModule implements NestModule {
  /** W41: mở ngữ cảnh yêu cầu (IP, trình duyệt; người dùng, chi nhánh do AuthGuard điền) cho Lịch sử thao tác. */
  configure(consumer: MiddlewareConsumer) {
    // W51 vòng 4: giới hạn tần suất + header bảo mật cho mọi đường dẫn (tiêu chí 1.19, 1.27).
    consumer.apply(rateLimitMiddleware, requestContextMiddleware).forRoutes('*');
  }
}
