import { Controller, ForbiddenException, Get, Header, Inject, ServiceUnavailableException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Db } from '@vin/db';
import { Public } from '../../../common/can.decorator.js';
import { DB } from '../../../db.provider.js';
import { metricsText } from '../../../common/observability.js';
import { currentRequest } from '../../../common/request-context.js';

/** W51 vòng 4 (tiêu chí 6.6): số phiên bản (ảnh Docker đặt APP_VERSION = thẻ git + mã commit lúc dựng). */
export const APP_VERSION = process.env.APP_VERSION || 'dev';

/** GET /api/v1/health — cho Docker / giám sát máy chủ (T17). Không cần đăng nhập, không trả dữ liệu. */
@Controller('health')
export class HealthController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Public()
  @Get()
  async health() {
    try {
      await this.db.execute(sql`select 1`);
    } catch {
      throw new ServiceUnavailableException({ code: 'DB_DOWN', message: 'Không kết nối được CSDL.' });
    }
    let migrations: number | null = null;
    try {
      migrations = Number((await this.db.execute<{ n: string }>(sql`select count(*) n from drizzle.__drizzle_migrations`)).rows[0]!.n);
    } catch {
      /* CSDL dựng không qua migrator (test) */
    }
    return { ok: true, version: APP_VERSION, migrations, time: new Date().toISOString() };
  }

  /** GET /api/v1/health/metrics — W51 vòng 4 (tiêu chí 6.5): chỉ số Prometheus; chỉ gọi được từ chính máy chủ (curl, giám sát). */
  @Public()
  @Get('metrics')
  @Header('Content-Type', 'text/plain; version=0.0.4')
  metrics() {
    const ip = currentRequest()?.ip ?? '';
    if (!/^(::ffff:)?127\.|^::1$/.test(ip)) throw new ForbiddenException({ code: 'FORBIDDEN', message: 'Chỉ xem chỉ số từ chính máy chủ.' });
    return metricsText();
  }
}
