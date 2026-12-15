import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { type BeforeApplicationShutdown, Controller, ForbiddenException, Get, Header, Inject, ServiceUnavailableException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Db } from '@vin/db';
import { Public } from '../../../common/can.decorator.js';
import { DB } from '../../../db.provider.js';
import { metricsText, thresholdProblems, thresholdsFromEnv, windowStats } from '../../../common/observability.js';
import { currentRequest } from '../../../common/request-context.js';

/** W51 vòng 4 (tiêu chí 6.6): số phiên bản (ảnh Docker đặt APP_VERSION = thẻ git + mã commit lúc dựng). */
export const APP_VERSION = process.env.APP_VERSION || 'dev';

/** Số migration trong bộ mã đang chạy (packages/db/migrations/meta/_journal.json); null = không tìm thấy (chạy test). */
export function expectedMigrations(): number | null {
  try {
    const entry = createRequire(import.meta.url).resolve('@vin/db');
    const journal = join(dirname(entry), '..', 'migrations', 'meta', '_journal.json');
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- đường dẫn tính từ gói @vin/db, không từ người dùng
    if (!existsSync(journal)) return null;
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- như trên
    return (JSON.parse(readFileSync(journal, 'utf8')) as { entries: unknown[] }).entries.length;
  } catch {
    return null;
  }
}
const isLocal = (ip: string) => /^(::ffff:)?127\.|^::1$/.test(ip);

/** GET /api/v1/health — cho Docker / giám sát máy chủ (T17). Không cần đăng nhập, không trả dữ liệu. */
@Controller('health')
export class HealthController implements BeforeApplicationShutdown {
  /** W51 vòng 7 (6.9): đang tắt thì báo chưa sẵn sàng để cổng vào ngừng chuyển yêu cầu mới. */
  private draining = false;
  private readonly expected = expectedMigrations();
  constructor(@Inject(DB) private readonly db: Db) {}

  beforeApplicationShutdown() {
    this.draining = true;
  }

  /** GET /api/v1/health/live — W51 vòng 7 (6.10): tiến trình còn chạy (không chạm CSDL). Docker dùng để biết có cần khởi động lại. */
  @Public()
  @Get('live')
  live() {
    return { ok: true, version: APP_VERSION };
  }

  /**
   * GET /api/v1/health/ready — W51 vòng 7 (6.10): sẵn sàng nhận khách: CSDL trả lời, đủ migration của bản mã này, không đang tắt.
   * Chưa sẵn sàng → 503 kèm lý do tiếng Việt.
   */
  @Public()
  @Get('ready')
  async ready() {
    if (this.draining) throw new ServiceUnavailableException({ code: 'SHUTTING_DOWN', message: 'Máy chủ đang tắt.' });
    try {
      await this.db.execute(sql`select 1`);
    } catch {
      throw new ServiceUnavailableException({ code: 'DB_DOWN', message: 'Không kết nối được CSDL.' });
    }
    let applied: number | null = null;
    try {
      applied = Number((await this.db.execute<{ n: string }>(sql`select count(*) n from drizzle.__drizzle_migrations`)).rows[0]!.n);
    } catch {
      /* CSDL dựng không qua migrator (test) */
    }
    if (applied !== null && this.expected !== null && applied < this.expected)
      throw new ServiceUnavailableException({ code: 'MIGRATIONS_PENDING', message: `CSDL mới có ${applied}/${this.expected} migration: chạy pnpm db:migrate:prod.` });
    return { ok: true, version: APP_VERSION, migrations: applied, expected: this.expected };
  }

  /** GET /api/v1/health/stats — W51 vòng 7 (6.11): tỉ lệ lỗi 5xx, p95 trong 5 phút và câu báo vượt ngưỡng (theo-doi.sh đọc). Chỉ từ chính máy chủ. */
  @Public()
  @Get('stats')
  stats() {
    if (!isLocal(currentRequest()?.ip ?? '')) throw new ForbiddenException({ code: 'FORBIDDEN', message: 'Chỉ xem chỉ số từ chính máy chủ.' });
    const w = windowStats(5);
    const problems = thresholdProblems(w, thresholdsFromEnv());
    return { ok: problems.length === 0, ...w, problems };
  }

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
    if (!isLocal(currentRequest()?.ip ?? '')) throw new ForbiddenException({ code: 'FORBIDDEN', message: 'Chỉ xem chỉ số từ chính máy chủ.' });
    return metricsText();
  }
}
