import { Global, Inject, Module, type OnApplicationShutdown } from '@nestjs/common';
import { createDb } from '@vin/db';
import type pg from 'pg';

export const DB = Symbol('DB');
const POOL = Symbol('POOL');

@Global()
@Module({
  providers: [
    { provide: POOL, useFactory: () => createDb() },
    { provide: DB, inject: [POOL], useFactory: (c: ReturnType<typeof createDb>) => c.db },
  ],
  exports: [DB],
})
export class DbModule implements OnApplicationShutdown {
  constructor(@Inject(POOL) private readonly conn: ReturnType<typeof createDb>) {}

  /** W51 vòng 7 (6.9): tắt êm — Nest đã đóng cổng HTTP và chờ yêu cầu đang chạy xong, giờ mới đóng kết nối CSDL. */
  async onApplicationShutdown() {
    const pool = this.conn.pool as pg.Pool & { ending?: boolean };
    if (!pool.ending) await pool.end();
  }
}
