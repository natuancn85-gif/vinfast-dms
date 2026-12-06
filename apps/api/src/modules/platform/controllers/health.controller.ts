import { Controller, Get, Inject, ServiceUnavailableException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Db } from '@vin/db';
import { Public } from '../../../common/can.decorator.js';
import { DB } from '../../../db.provider.js';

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
    return { ok: true, migrations, time: new Date().toISOString() };
  }
}
